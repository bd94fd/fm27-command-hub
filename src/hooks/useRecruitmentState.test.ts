import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { createComponentTestHarness, render } from '../test/domTestHarness.ts';
import {
  addPlayersToShortlistWithFeedback,
  deleteCaseWithUndo,
  deleteShortlistWithUndo,
  removePlayerFromShortlistWithUndo,
  removePlayersFromShortlistWithUndo,
  setTargetsTrackedBulkWithUndo,
  undoShortlistRemoval,
  useRecruitmentState,
} from './useRecruitmentState.ts';
import { initTelemetry, resetTelemetryStateForTests } from '../utils/telemetry.ts';
import { resetUsageSignalStateForTests } from '../utils/usageSignals.ts';
import type { RecruitmentCase, ShortlistRecord } from '../types/fm27.ts';
import { loadTrackedScoutTargets, saveTrackedScoutTargets } from '../services/fmStorage.ts';
import {
  __resetFeedbackBusForTests,
  dismissUndoFeedback,
  subscribeFeedback,
  type FeedbackMessage,
} from '../utils/feedbackBus.ts';
import type { RecruitmentTarget } from '../types/fmSave.ts';

function makeTarget(name: string, uid: number): RecruitmentTarget {
  return {
    uid,
    name,
    age: 22,
    club: 'KVV Zelzate',
    nationality: 'Belgium',
    primaryPosition: 'CM',
    isFreeAgent: false,
    contractExpiryMonths: 18,
    estimatedValueEur: 250000,
    demandedWageEur: 1200,
    isLoanCandidate: false,
    transferValueState: 'ok',
    attributes: {},
  } as RecruitmentTarget;
}

function withFakeLocalStorage(fn: (store: Map<string, string>) => void): void {
  const prevWindow = (globalThis as { window?: unknown }).window;
  const store = new Map<string, string>();
  const localStorage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
  };
  (globalThis as { window?: unknown }).window = { localStorage };
  try {
    fn(store);
  } finally {
    if (prevWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = prevWindow;
    }
  }
}

test('undoShortlistRemoval restores targets in memory and persists them to localStorage across reloads', () => {
  __resetFeedbackBusForTests();
  const received: FeedbackMessage[] = [];
  const off = subscribeFeedback((m) => received.push(m));

  try {
    withFakeLocalStorage(() => {
      const previous = [makeTarget('Joris De Vries', 101), makeTarget('Milan Peeters', 202)];
      // Simulate removal having persisted an empty list
      assert.equal(saveTrackedScoutTargets([]), true);
      assert.deepEqual(loadTrackedScoutTargets(), []);

      let inMemory: RecruitmentTarget[] = [];
      const didSave = undoShortlistRemoval(previous, (targets) => {
        inMemory = targets;
      });

      assert.equal(didSave, true);
      assert.deepEqual(inMemory, previous);
      // Reloading from localStorage preserves the undone shortlist
      assert.deepEqual(
        loadTrackedScoutTargets().map((t) => t.name),
        ['Joris De Vries', 'Milan Peeters'],
      );
      assert.equal(received.length, 0);
    });
  } finally {
    off();
  }
});

test('undoShortlistRemoval restores in memory and emits an error toast when localStorage rejects the write', () => {
  __resetFeedbackBusForTests();
  const received: FeedbackMessage[] = [];
  const off = subscribeFeedback((m) => received.push(m));

  try {
    const previous = [makeTarget('Joris De Vries', 101)];
    let inMemory: RecruitmentTarget[] = [];

    const didSave = undoShortlistRemoval(
      previous,
      (targets) => {
        inMemory = targets;
      },
      {
        saveTargets: () => false,
      },
    );

    assert.equal(didSave, false);
    assert.deepEqual(inMemory, previous);
    assert.equal(received.length, 1);
    assert.equal(received[0]?.tone, 'error');
    assert.match(received[0]?.text ?? '', /could not save to browser storage/i);
  } finally {
    off();
  }
});

function makeCase(id: string, playerName: string): RecruitmentCase {
  return {
    id,
    updatedAt: '2026-01-01T00:00:00.000Z',
    playerId: `p-${id}`,
    playerName,
    position: 'CM',
    age: 22,
    currentClub: 'Bristol Rovers',
    targetIpRole: 'DLP',
    targetOopRole: 'Press',
    interest: 'Interested',
    stage: 'Shortlisted',
    estimatedFee: '£250K',
    estimatedWagePw: 1200,
    expiresOn: '2028-06-30',
    notes: '',
  };
}

function makeShortlistRecord(id: string, name: string, playerIds: string[]): ShortlistRecord {
  return {
    id,
    name,
    description: 'Notes',
    playerIds,
    createdAt: '2026-01-01T00:00:00.000Z',
  };
}

test('deleteCaseWithUndo removes case, emits 10s info undo toast, and restores exact prior snapshot', () => {
  __resetFeedbackBusForTests();
  const received: FeedbackMessage[] = [];
  const off = subscribeFeedback((m) => received.push(m));
  try {
    const previous = [makeCase('c1', 'Callum Vance'), makeCase('c2', 'Milo Navarro')];
    let state = previous;
    const next = deleteCaseWithUndo(previous, 'c1', (cases) => {
      state = cases;
    });

    assert.deepEqual(
      next.map((c) => c.id),
      ['c2'],
    );
    assert.deepEqual(state, next);
    assert.equal(received.length, 1);
    assert.equal(received[0]?.tone, 'info');
    assert.equal(received[0]?.durationMs, null);
    assert.ok(received[0]?.action);

    received[0]!.action!.run();
    assert.deepEqual(state, previous);

    // Non-existent case ID is a no-op with no toast
    const noOp = deleteCaseWithUndo(previous, 'missing', (cases) => {
      state = cases;
    });
    assert.equal(noOp.length, 2);
    assert.equal(received.length, 1);
  } finally {
    off();
  }
});

test('deleteShortlistWithUndo removes list, emits 10s undo toast, and restores exact prior snapshot', () => {
  __resetFeedbackBusForTests();
  const received: FeedbackMessage[] = [];
  const off = subscribeFeedback((m) => received.push(m));
  try {
    const previous = [
      makeShortlistRecord('sl-1', 'Winter Targets', ['101', '202']),
      makeShortlistRecord('sl-2', 'Free Agents', ['303']),
    ];
    let state = previous;
    const next = deleteShortlistWithUndo(previous, 'sl-1', (lists) => {
      state = lists;
    });

    assert.deepEqual(
      next.map((l) => l.id),
      ['sl-2'],
    );
    assert.equal(received.length, 1);
    assert.equal(received[0]?.tone, 'info');
    assert.equal(received[0]?.durationMs, null);
    assert.match(received[0]?.text ?? '', /Winter Targets/);

    received[0]!.action!.run();
    assert.deepEqual(state, previous);

    // Missing shortlist ID does not emit toast
    deleteShortlistWithUndo(previous, 'unknown', (lists) => {
      state = lists;
    });
    assert.equal(received.length, 1);
  } finally {
    off();
  }
});

test('removePlayerFromShortlistWithUndo and removePlayersFromShortlistWithUndo restore exact snapshot on Undo', () => {
  __resetFeedbackBusForTests();
  const received: FeedbackMessage[] = [];
  const off = subscribeFeedback((m) => received.push(m));
  try {
    const previous = [makeShortlistRecord('sl-1', 'Priority CMs', ['101', '202', '303'])];
    let state = previous;

    // Single removal
    removePlayerFromShortlistWithUndo(previous, 'sl-1', '202', (lists) => {
      state = lists;
    });
    assert.deepEqual(state[0].playerIds, ['101', '303']);
    assert.equal(received[0]?.tone, 'info');
    assert.equal(received[0]?.durationMs, null);
    received[0]!.action!.run();
    assert.deepEqual(state, previous);

    // No-op when player is absent
    const same = removePlayerFromShortlistWithUndo(previous, 'sl-1', '999', (lists) => {
      state = lists;
    });
    assert.equal(same, previous);
    assert.equal(received.length, 1);

    // Bulk removal
    removePlayersFromShortlistWithUndo(previous, 'sl-1', ['101', '303'], (lists) => {
      state = lists;
    });
    assert.deepEqual(state[0].playerIds, ['202']);
    assert.equal(received.length, 2);
    assert.match(received[1]?.text ?? '', /Removed 2 players from "Priority CMs"/);
    assert.equal(received[1]?.durationMs, null);
    received[1]!.action!.run();
    assert.deepEqual(state, previous);

    // Bulk no-op when empty or none match
    assert.equal(
      removePlayersFromShortlistWithUndo(previous, 'sl-1', [], (lists) => {
        state = lists;
      }),
      previous,
    );
    assert.equal(
      removePlayersFromShortlistWithUndo(previous, 'sl-1', ['999'], (lists) => {
        state = lists;
      }),
      previous,
    );
    assert.equal(received.length, 2);
  } finally {
    off();
  }
});

test('setTargetsTrackedBulkWithUndo pins/unpins targets, persists, and restores on Undo', () => {
  __resetFeedbackBusForTests();
  const received: FeedbackMessage[] = [];
  const off = subscribeFeedback((m) => received.push(m));
  try {
    withFakeLocalStorage(() => {
      const t1 = makeTarget('Joris De Vries', 101);
      const t2 = makeTarget('Milan Peeters', 202);
      const t3 = makeTarget('No UID Player', 0);

      let state: RecruitmentTarget[] = [];
      // Pin 2 targets
      setTargetsTrackedBulkWithUndo(state, [t1, t2, t1], true, (next) => {
        state = next;
      });
      assert.equal(state.length, 2);
      assert.equal(received[0]?.tone, 'success');
      assert.match(received[0]?.text ?? '', /Pinned 2 targets/);

      // Pinning already-pinned targets is a no-op
      const unchanged = setTargetsTrackedBulkWithUndo(state, [t1], true, (next) => {
        state = next;
      });
      assert.equal(unchanged, state);
      assert.equal(received.length, 1);

      // Unpin 2 targets with undo
      const beforeUnpin = state;
      setTargetsTrackedBulkWithUndo(beforeUnpin, [t1, t2], false, (next) => {
        state = next;
      });
      assert.equal(state.length, 0);
      assert.equal(received[1]?.tone, 'info');
      assert.equal(received[1]?.durationMs, null);
      assert.match(received[1]?.text ?? '', /Unpinned 2 targets/);

      // Undo restores both targets in memory and localStorage
      received[1]!.action!.run();
      assert.deepEqual(state, beforeUnpin);
      assert.equal(loadTrackedScoutTargets().length, 2);

      // Storage rejection surfaces error toast
      setTargetsTrackedBulkWithUndo(
        [t3],
        [t3],
        false,
        (next) => {
          state = next;
        },
        { saveTargets: () => false },
      );
      assert.ok(received.some((m) => m.tone === 'error'));

      // Empty input is a no-op
      assert.equal(
        setTargetsTrackedBulkWithUndo(beforeUnpin, [], true, (next) => {
          state = next;
        }),
        beforeUnpin,
      );
    });
  } finally {
    off();
  }
});

test('addPlayersToShortlistWithFeedback deduplicates playerIds when computing toast count (R222)', () => {
  __resetFeedbackBusForTests();
  const received: FeedbackMessage[] = [];
  const off = subscribeFeedback((m) => received.push(m));
  try {
    let state: ShortlistRecord[] = [makeShortlistRecord('sl-1', 'Priority CMs', ['101'])];
    const setShortlists: React.Dispatch<React.SetStateAction<ShortlistRecord[]>> = (updater) => {
      state = typeof updater === 'function' ? updater(state) : updater;
    };

    // Duplicate new IDs ('202', '202', '303', '303') + existing ('101') + empty ('') -> 2 unique new players
    const added = addPlayersToShortlistWithFeedback(
      state,
      'sl-1',
      ['101', '202', '202', '303', '303', ''],
      setShortlists,
    );
    assert.equal(added, 2);
    assert.deepEqual(state[0].playerIds, ['101', '202', '303']);
    assert.equal(received.length, 1);
    assert.equal(received[0]?.tone, 'success');
    assert.match(received[0]?.text ?? '', /Added 2 players to "Priority CMs"/);

    // Adding only already-present IDs emits info toast
    const addedAgain = addPlayersToShortlistWithFeedback(
      state,
      'sl-1',
      ['101', '202', '202'],
      setShortlists,
    );
    assert.equal(addedAgain, 0);
    assert.equal(received.length, 2);
    assert.equal(received[1]?.tone, 'info');
    assert.match(received[1]?.text ?? '', /already in "Priority CMs"/);
  } finally {
    off();
  }
});

test('R440: recruitment actions emit safe telemetry for cases, shortlists, target toggles, and bulk tracking with zero PII', async () => {
  const harness = createComponentTestHarness();
  const events: Array<{ event: string; properties?: Record<string, unknown> }> = [];
  resetTelemetryStateForTests();
  resetUsageSignalStateForTests();
  await initTelemetry(
    { posthogKey: 'phc_r440_recruitment' },
    {
      loadPostHog: async () => ({
        init: () => {},
        capture: (event, properties) => {
          events.push({ event, properties });
        },
      }),
    },
  );

  try {
    let cases: RecruitmentCase[] = [];
    let shortlists: ShortlistRecord[] = [];
    let tracked: RecruitmentTarget[] = [];
    const setCases: React.Dispatch<React.SetStateAction<RecruitmentCase[]>> = (updater) => {
      cases = typeof updater === 'function' ? updater(cases) : updater;
    };
    const setShortlists: React.Dispatch<React.SetStateAction<ShortlistRecord[]>> = (updater) => {
      shortlists = typeof updater === 'function' ? updater(shortlists) : updater;
    };
    const setTracked: React.Dispatch<React.SetStateAction<RecruitmentTarget[]>> = (updater) => {
      tracked = typeof updater === 'function' ? updater(tracked) : updater;
    };
    let latestActions: ReturnType<typeof useRecruitmentState> | null = null;

    function HookHarness() {
      latestActions = useRecruitmentState({
        recruitmentCases: cases,
        setRecruitmentCases: setCases,
        shortlists,
        setShortlists,
        trackedTargets: tracked,
        setTrackedTargets: setTracked,
        hydratedFmSave: null,
        onSelectTab: () => {},
        onSelectPlayer: () => {},
      });
      return null;
    }

    render(React.createElement(HookHarness));
    assert.ok(latestActions);
    const actions: ReturnType<typeof useRecruitmentState> = latestActions;

    const {
      id: _ignoreId,
      updatedAt: _ignoreUpdatedAt,
      ...baseCase
    } = makeCase('tmp', 'Joris De Vries');
    actions.addCase({
      ...baseCase,
      currentClub: 'KVV Zelzate',
      stage: 'Scouted',
      interest: 'Very Interested',
      notes: 'Private scouting note about Joris',
    });
    const createdCaseId = cases[0]?.id ?? '';
    actions.updateCase(createdCaseId, { stage: 'Shortlisted', notes: 'Updated private note' });
    deleteCaseWithUndo(cases, createdCaseId, setCases);

    actions.createShortlist('Priority CMs', 'Central midfield targets', ['101', '202']);
    const createdShortlistId = shortlists[0]?.id ?? '';
    deleteShortlistWithUndo(shortlists, createdShortlistId, setShortlists);

    const t1 = makeTarget('Joris De Vries', 101);
    const t2 = makeTarget('Milan Peeters', 202);
    actions.toggleTrackTarget(t1);
    setTargetsTrackedBulkWithUndo(
      tracked,
      [t1, t2],
      true,
      (next) => {
        tracked = next;
      },
      { saveTargets: () => true },
    );

    assert.deepEqual(events, [
      {
        event: 'recruitment_case_created',
        properties: { app_version: '1.0.0', stage: 'Scouted', interest: 'Very Interested' },
      },
      {
        event: 'recruitment_case_updated',
        properties: {
          app_version: '1.0.0',
          updated_stage: true,
          updated_interest: false,
          updated_notes: true,
        },
      },
      { event: 'recruitment_case_deleted', properties: { app_version: '1.0.0' } },
      {
        event: 'recruitment_shortlist_created',
        properties: { app_version: '1.0.0', initial_player_count: 2 },
      },
      {
        event: 'recruitment_shortlist_deleted',
        properties: { app_version: '1.0.0', player_count: 2 },
      },
      {
        event: 'recruitment_target_toggled',
        properties: { app_version: '1.0.0', tracked: true, total_tracked_count: 1 },
      },
      {
        event: 'recruitment_targets_bulk_toggled',
        properties: {
          app_version: '1.0.0',
          tracked: true,
          changed_count: 1,
          total_tracked_count: 2,
        },
      },
    ]);

    const serialized = JSON.stringify(events);
    assert.doesNotMatch(serialized, /Joris|Milan|Zelzate|Priority CMs|Private scouting/i);
  } finally {
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
    harness.cleanup();
  }
});

test('R723: useRecruitmentState hook wrappers cover case/shortlist/target actions, undo callbacks, modal tracking, and trackPlayer', async () => {
  const harness = createComponentTestHarness();
  __resetFeedbackBusForTests();
  const received: FeedbackMessage[] = [];
  const off = subscribeFeedback((msg) => {
    received.push(msg);
  });

  try {
    let cases: RecruitmentCase[] = [makeCase('c1', 'Sam Peeters')];
    let shortlists: ShortlistRecord[] = [];
    let tracked: RecruitmentTarget[] = [];
    const selectedTabs: string[] = [];
    const selectedPlayers: Array<unknown> = [];

    const setCases: React.Dispatch<React.SetStateAction<RecruitmentCase[]>> = (updater) => {
      cases = typeof updater === 'function' ? updater(cases) : updater;
    };
    const setShortlists: React.Dispatch<React.SetStateAction<ShortlistRecord[]>> = (updater) => {
      shortlists = typeof updater === 'function' ? updater(shortlists) : updater;
    };
    const setTracked: React.Dispatch<React.SetStateAction<RecruitmentTarget[]>> = (updater) => {
      tracked = typeof updater === 'function' ? updater(tracked) : updater;
    };

    const storageMap = new Map<string, string>();
    const customStorage = {
      getItem: (k: string) => storageMap.get(k) ?? null,
      setItem: (k: string, v: string) => {
        storageMap.set(k, v);
      },
      removeItem: (k: string) => {
        storageMap.delete(k);
      },
    };

    const target1 = makeTarget('Joris De Vries', 101);
    const target2 = makeTarget('Milan Peeters', 202);
    let actions!: ReturnType<typeof useRecruitmentState>;

    function WrapperHarness({ withStorage = true }: { withStorage?: boolean }) {
      actions = useRecruitmentState({
        recruitmentCases: cases,
        setRecruitmentCases: setCases,
        shortlists,
        setShortlists,
        trackedTargets: tracked,
        setTrackedTargets: setTracked,
        hydratedFmSave: {
          recruitmentTargets: [target1],
          decodedPayload: { meta: { clubName: 'KVV Zelzate' } },
        } as unknown as Parameters<typeof useRecruitmentState>[0]['hydratedFmSave'],
        storage: withStorage ? customStorage : undefined,
        onSelectTab: (tab) => selectedTabs.push(tab),
        onSelectPlayer: (p) => selectedPlayers.push(p),
      });
      return null;
    }

    const view = render(React.createElement(WrapperHarness, { withStorage: true }));

    // 1. deleteCase wrapper
    actions.deleteCase('c1');
    assert.equal(cases.length, 0);
    view.rerender(React.createElement(WrapperHarness, { withStorage: true }));

    // 2. createShortlist (blank guard, empty initial, and with initial IDs), addPlayerToShortlist, addPlayersToShortlist, removePlayerFromShortlist, removePlayersFromShortlist, deleteShortlist
    actions.createShortlist('   ', 'ignored');
    assert.equal(shortlists.length, 0);
    actions.createShortlist('Empty List', 'No initial players');
    assert.equal(shortlists.length, 1);
    const listId = shortlists[0]!.id;
    view.rerender(React.createElement(WrapperHarness, { withStorage: true }));

    actions.addPlayerToShortlist(listId, 'p-1');
    assert.deepEqual(shortlists[0]!.playerIds, ['p-1']);
    view.rerender(React.createElement(WrapperHarness, { withStorage: true }));

    actions.addPlayersToShortlist(listId, ['p-2', 'p-3']);
    assert.deepEqual(shortlists[0]!.playerIds, ['p-1', 'p-2', 'p-3']);
    view.rerender(React.createElement(WrapperHarness, { withStorage: true }));

    actions.removePlayerFromShortlist(listId, 'p-2');
    assert.deepEqual(shortlists[0]!.playerIds, ['p-1', 'p-3']);
    view.rerender(React.createElement(WrapperHarness, { withStorage: true }));

    actions.removePlayersFromShortlist(listId, ['p-1', 'p-3']);
    assert.deepEqual(shortlists[0]!.playerIds, []);
    view.rerender(React.createElement(WrapperHarness, { withStorage: true }));

    actions.deleteShortlist(listId);
    assert.equal(shortlists.length, 0);
    view.rerender(React.createElement(WrapperHarness, { withStorage: true }));

    // 3. toggleTrackTarget add + remove + undo callback (triggers saveTargetsToSession)
    assert.equal(actions.toggleTrackTarget(target1), true);
    assert.equal(tracked.length, 1);
    view.rerender(React.createElement(WrapperHarness, { withStorage: true }));

    assert.equal(actions.toggleTrackTarget(target1), false);
    assert.equal(tracked.length, 0);
    const undoMsg = [...received].reverse().find((m) => m.action?.label === 'Undo');
    assert.ok(undoMsg?.action?.run);
    undoMsg.action.run();
    assert.equal(tracked.length, 1);
    view.rerender(React.createElement(WrapperHarness, { withStorage: true }));

    // 4. setTargetsTrackedBulk wrapper (add & untrack)
    actions.setTargetsTrackedBulk([target1, target2], true);
    assert.equal(tracked.length, 2);
    view.rerender(React.createElement(WrapperHarness, { withStorage: true }));

    // 5. toggleTrackPlayerFromModal wrapper
    const samplePlayer = {
      id: 'p-101',
      uid: 101,
      name: 'Joris De Vries',
      age: 22,
      position: 'CM',
      wagePw: 1200,
      expires: '30/06/2028',
      ipRole: 'Playmaker',
      oopRole: 'Pressing Central Midfielder',
      notes: 'Key target',
    } as unknown as Parameters<typeof actions.toggleTrackPlayerFromModal>[0];
    actions.toggleTrackPlayerFromModal(samplePlayer);
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(tracked.length, 1);
    view.rerender(React.createElement(WrapperHarness, { withStorage: false }));

    // Exercise default-storage branch of saveTargetsToSession and toggleTrackTarget
    actions.setTargetsTrackedBulk([target2], false);
    assert.equal(tracked.length, 0);

    // 6. trackPlayer creates case when absent and skips duplicate when already present
    actions.trackPlayer(samplePlayer);
    assert.equal(cases.length, 1);
    assert.equal(cases[0]!.currentClub, 'KVV Zelzate');
    assert.deepEqual(selectedPlayers, [null]);
    assert.deepEqual(selectedTabs, ['recruitment']);
    view.rerender(React.createElement(WrapperHarness, { withStorage: false }));

    actions.trackPlayer(samplePlayer);
    assert.equal(cases.length, 1);

    view.unmount();
  } finally {
    off();
    __resetFeedbackBusForTests();
    harness.cleanup();
  }
});

test('R793: recruitment undo callbacks become no-ops with zero storage writes after session epoch invalidation', async () => {
  __resetFeedbackBusForTests();
  const received: FeedbackMessage[] = [];
  const off = subscribeFeedback((msg) => received.push(msg));
  try {
    let cases = [makeCase('c-demo', 'Demo Target')];
    let shortlists = [
      {
        id: 's-demo',
        name: 'Demo List',
        description: '',
        playerIds: ['p-1'],
        createdAt: '2026-12-25T00:00:00.000Z',
      },
    ];
    let tracked = [makeTarget('Demo Scout Target', 505)];
    let caseWrites = 0;
    let shortlistWrites = 0;
    let trackedWrites = 0;
    let storageWrites = 0;

    deleteCaseWithUndo(cases, 'c-demo', (next) => {
      caseWrites += 1;
      cases = next;
    });
    const caseUndo = received.at(-1);

    deleteShortlistWithUndo(shortlists, 's-demo', (next) => {
      shortlistWrites += 1;
      shortlists = next;
    });
    const shortlistUndo = received.at(-1);

    setTargetsTrackedBulkWithUndo(
      tracked,
      tracked,
      false,
      (next) => {
        trackedWrites += 1;
        tracked = next;
      },
      {
        saveTargets: () => {
          storageWrites += 1;
          return true;
        },
      },
    );
    const trackedUndo = received.at(-1);

    // Simulate exiting Demo Mode / switching saves
    dismissUndoFeedback();

    const beforeCaseWrites = caseWrites;
    const beforeShortlistWrites = shortlistWrites;
    const beforeTrackedWrites = trackedWrites;
    const beforeStorageWrites = storageWrites;

    await caseUndo?.action?.run();
    await shortlistUndo?.action?.run();
    await trackedUndo?.action?.run();

    assert.equal(caseWrites, beforeCaseWrites);
    assert.equal(shortlistWrites, beforeShortlistWrites);
    assert.equal(trackedWrites, beforeTrackedWrites);
    assert.equal(storageWrites, beforeStorageWrites);
    assert.equal(cases.length, 0);
    assert.equal(shortlists.length, 0);
    assert.equal(tracked.length, 0);
  } finally {
    off();
    __resetFeedbackBusForTests();
  }
});

test('R879: addPlayerToShortlist emits feedback.success for a new player and feedback.info when already shortlisted', () => {
  __resetFeedbackBusForTests();
  const harness = createComponentTestHarness();
  const received: FeedbackMessage[] = [];
  const off = subscribeFeedback((msg) => received.push(msg));
  try {
    let shortlists: ShortlistRecord[] = [makeShortlistRecord('sl-1', 'Winter Targets', ['p-1'])];
    let actions!: ReturnType<typeof useRecruitmentState>;

    function WrapperHarness() {
      actions = useRecruitmentState({
        recruitmentCases: [],
        setRecruitmentCases: () => {},
        shortlists,
        setShortlists: (updater) => {
          shortlists = typeof updater === 'function' ? updater(shortlists) : updater;
        },
        trackedTargets: [],
        setTrackedTargets: () => {},
        hydratedFmSave: null,
        storage: null,
        onSelectTab: () => {},
        onSelectPlayer: () => {},
      });
      return null;
    }

    const view = render(React.createElement(WrapperHarness));

    // Adding a new player updates shortlist and emits feedback.success
    actions.addPlayerToShortlist('sl-1', 'p-2');
    assert.deepEqual(shortlists[0]?.playerIds, ['p-1', 'p-2']);
    assert.equal(received.length, 1);
    assert.equal(received[0]?.tone, 'success');
    assert.match(received[0]?.text ?? '', /Added 1 player to "Winter Targets"/);

    // Rerender with updated shortlists and re-add same player -> feedback.info
    view.rerender(React.createElement(WrapperHarness));
    actions.addPlayerToShortlist('sl-1', 'p-2');
    assert.deepEqual(shortlists[0]?.playerIds, ['p-1', 'p-2']);
    assert.equal(received.length, 2);
    assert.equal(received[1]?.tone, 'info');
    assert.match(received[1]?.text ?? '', /already in "Winter Targets"/);

    view.unmount();
  } finally {
    off();
    __resetFeedbackBusForTests();
    harness.cleanup();
  }
});

test('emits recruitment_shortlist_players_added and recruitment_shortlist_players_removed only on actual membership changes', async () => {
  const harness = createComponentTestHarness();
  __resetFeedbackBusForTests();
  resetTelemetryStateForTests();
  resetUsageSignalStateForTests();
  const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];

  try {
    await initTelemetry(
      { posthogKey: 'phc_shortlist_membership' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            captured.push({ event, properties });
          },
        }),
      },
    );

    let shortlists: ShortlistRecord[] = [makeShortlistRecord('sl-1', 'Summer Targets', ['101'])];
    const applyShortlists = (
      next: ShortlistRecord[] | ((prev: ShortlistRecord[]) => ShortlistRecord[]),
    ) => {
      shortlists = typeof next === 'function' ? next(shortlists) : next;
    };

    // Single add (1 new)
    addPlayersToShortlistWithFeedback(shortlists, 'sl-1', ['202'], applyShortlists);
    assert.equal(captured.length, 1);
    assert.equal(captured[0]?.event, 'recruitment_shortlist_players_added');
    assert.equal(captured[0]?.properties?.added_count, 1);
    assert.equal(captured[0]?.properties?.shortlist_size_after, 2);
    assert.equal(captured[0]?.properties?.is_bulk, false);

    // Duplicate add (0 new) -> no-op
    addPlayersToShortlistWithFeedback(shortlists, 'sl-1', ['202'], applyShortlists);
    assert.equal(captured.length, 1);

    // Bulk add (2 new, 1 already present)
    addPlayersToShortlistWithFeedback(shortlists, 'sl-1', ['202', '303', '404'], applyShortlists);
    assert.equal(captured.length, 2);
    assert.equal(captured[1]?.event, 'recruitment_shortlist_players_added');
    assert.equal(captured[1]?.properties?.added_count, 2);
    assert.equal(captured[1]?.properties?.shortlist_size_after, 4);
    assert.equal(captured[1]?.properties?.is_bulk, true);

    // Single remove (1 removed)
    removePlayerFromShortlistWithUndo(shortlists, 'sl-1', '202', applyShortlists);
    assert.equal(captured.length, 3);
    assert.equal(captured[2]?.event, 'recruitment_shortlist_players_removed');
    assert.equal(captured[2]?.properties?.removed_count, 1);
    assert.equal(captured[2]?.properties?.shortlist_size_after, 3);
    assert.equal(captured[2]?.properties?.is_bulk, false);

    // Remove missing player -> no-op
    removePlayerFromShortlistWithUndo(shortlists, 'sl-1', '999', applyShortlists);
    assert.equal(captured.length, 3);

    // Bulk remove (2 removed)
    removePlayersFromShortlistWithUndo(shortlists, 'sl-1', ['303', '404'], applyShortlists);
    assert.equal(captured.length, 4);
    assert.equal(captured[3]?.event, 'recruitment_shortlist_players_removed');
    assert.equal(captured[3]?.properties?.removed_count, 2);
    assert.equal(captured[3]?.properties?.shortlist_size_after, 1);
    assert.equal(captured[3]?.properties?.is_bulk, true);

    // Zero shortlist names or player IDs in telemetry
    assert.doesNotMatch(JSON.stringify(captured), /Summer Targets|sl-1|101|202|303|404/i);
  } finally {
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
    __resetFeedbackBusForTests();
    harness.cleanup();
  }
});

test('toggleTrackPlayerFromModal emits error toast and leaves tracked targets unchanged when chunk load rejects offline', async () => {
  const harness = createComponentTestHarness();
  __resetFeedbackBusForTests();
  const received: FeedbackMessage[] = [];
  const off = subscribeFeedback((msg) => received.push(msg));
  const unhandledRejections: unknown[] = [];
  const onUnhandled = (reason: unknown) => {
    unhandledRejections.push(reason);
  };
  process.on('unhandledRejection', onUnhandled);

  try {
    const initialTarget = makeTarget('Existing Target', 999);
    let tracked: RecruitmentTarget[] = [initialTarget];
    const setTracked = (
      next: RecruitmentTarget[] | ((prev: RecruitmentTarget[]) => RecruitmentTarget[]),
    ) => {
      tracked = typeof next === 'function' ? next(tracked) : next;
    };
    let actions!: ReturnType<typeof useRecruitmentState>;

    function OfflineRejectionHarness() {
      actions = useRecruitmentState({
        recruitmentCases: [],
        setRecruitmentCases: () => {},
        shortlists: [],
        setShortlists: () => {},
        trackedTargets: tracked,
        setTrackedTargets: setTracked,
        hydratedFmSave: null,
        onSelectTab: () => {},
        onSelectPlayer: () => {},
        loadScoutTargetBuilder: () => Promise.reject(new TypeError('Failed to fetch chunk')),
      });
      return null;
    }

    const view = render(React.createElement(OfflineRejectionHarness));
    const samplePlayer = {
      id: 'p-offline-1',
      uid: 505,
      name: 'Niels Peeters',
      age: 23,
      position: 'DM',
      wagePw: 900,
      expires: '30/06/2028',
      ipRole: 'Holding Midfielder',
      oopRole: 'Anchor',
      notes: '',
    } as unknown as Parameters<typeof actions.toggleTrackPlayerFromModal>[0];

    actions.toggleTrackPlayerFromModal(samplePlayer);
    await new Promise((resolve) => setTimeout(resolve, 0));

    assert.equal(unhandledRejections.length, 0);
    assert.deepEqual(tracked, [initialTarget]);
    const errorToast = received.find((m) => m.tone === 'error');
    assert.ok(errorToast, 'expected an error toast on rejected chunk load');
    assert.match(errorToast.text, /Niels Peeters/);
    assert.match(errorToast.text, /offline/i);

    view.unmount();
  } finally {
    process.off('unhandledRejection', onUnhandled);
    off();
    __resetFeedbackBusForTests();
    harness.cleanup();
  }
});
