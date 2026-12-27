import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_TRANSFER_PLAN_CLUB_KEY,
  PLAN_MAX_MOVES,
  PLAN_STORAGE_KEY,
  clearPlanMoves,
  loadPlanMoves,
  makePlanMoveId,
  normalizePlanMove,
  normalizePlanMoves,
  savePlanMoves,
  subscribeTransferPlanUpdates,
} from './transferPlan';
import { createMemoryStorage, type StorageLike } from '../utils/browserStorage';
import { FM27_STORAGE_KEY } from './fmStorage';
import { PlanMove } from '../utils/transferPlan';
import {
  initTelemetry,
  resetTelemetryStateForTests,
  type SentryCaptureContext,
} from '../utils/telemetry';
import { resetUsageSignalStateForTests } from '../utils/usageSignals';

const storage = new Map<string, string>();
const originalWindowDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'window');

afterEach(() => {
  if (originalWindowDescriptor) {
    Object.defineProperty(globalThis, 'window', originalWindowDescriptor);
  } else {
    Reflect.deleteProperty(globalThis, 'window');
  }
});

const installStorage = () => {
  storage.clear();
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      localStorage: {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => void storage.set(key, value),
        removeItem: (key: string) => void storage.delete(key),
      },
    },
  });
};

const move = (over: Partial<PlanMove> = {}): PlanMove => ({
  id: 'm1',
  kind: 'sign',
  playerId: null,
  playerName: 'New Striker',
  position: 'FWD',
  age: 24,
  wagePw: 700,
  fee: 100_000,
  note: null,
  ...over,
});

test('the plan is stored under its own key, never in the save state', () => {
  installStorage();
  storage.set(FM27_STORAGE_KEY, '{"players":[]}');
  assert.equal(savePlanMoves([move()]), true);
  assert.equal(storage.get(FM27_STORAGE_KEY), '{"players":[]}');
  assert.ok(storage.get(PLAN_STORAGE_KEY)?.includes('New Striker'));
});

test('a saved plan loads back unchanged', () => {
  installStorage();
  const moves = [
    move(),
    move({ id: 'm2', kind: 'sell', playerId: 'p1', playerName: 'Sold', fee: 50_000 }),
  ];
  assert.equal(savePlanMoves(moves), true);
  assert.deepEqual(loadPlanMoves(), moves);
});

test('clearing the plan leaves the save state untouched', () => {
  installStorage();
  storage.set(FM27_STORAGE_KEY, '{"players":[]}');
  savePlanMoves([move()]);
  clearPlanMoves();
  assert.deepEqual(loadPlanMoves(), []);
  assert.equal(storage.get(FM27_STORAGE_KEY), '{"players":[]}');
});

test('corrupt or partial storage never throws and never yields junk rows', () => {
  installStorage();
  storage.set(PLAN_STORAGE_KEY, 'not json');
  assert.deepEqual(loadPlanMoves(), []);

  storage.set(
    PLAN_STORAGE_KEY,
    JSON.stringify({
      version: 1,
      moves: [
        { kind: 'sign', playerName: 'Good', position: 'FWD', wagePw: 100, fee: 0 },
        { kind: 'teleport', playerName: 'Bad kind' },
        { kind: 'sell', playerName: '   ' },
        null,
        'nope',
      ],
    }),
  );
  const loaded = loadPlanMoves();
  assert.equal(loaded.length, 1);
  assert.equal(loaded[0].playerName, 'Good');
  assert.ok(loaded[0].id.startsWith('plan-'));
});

test('an unknown position falls back to midfielder rather than breaking the depth chart', () => {
  const normalised = normalizePlanMove({ kind: 'sign', playerName: 'X', position: 'SWEEPER' });
  assert.equal(normalised?.position, 'MID');
});

test('fees are magnitudes, so a typed negative fee cannot flip the cash flow', () => {
  const normalised = normalizePlanMove({ kind: 'sign', playerName: 'X', fee: -250_000 });
  assert.equal(normalised?.fee, 250_000);
});

test('a plan is capped so a runaway list cannot bloat storage', () => {
  installStorage();
  const many = Array.from({ length: PLAN_MAX_MOVES + 15 }, (_, i) => move({ id: `m${i}` }));
  savePlanMoves(many);
  assert.equal(loadPlanMoves().length, PLAN_MAX_MOVES);
  assert.equal(normalizePlanMoves(many).length, PLAN_MAX_MOVES);
});

test('move ids are unique within a session', () => {
  const ids = new Set(Array.from({ length: 50 }, () => makePlanMoveId()));
  assert.equal(ids.size, 50);
});

test('a storage failure is reported instead of thrown', () => {
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      localStorage: {
        getItem: () => null,
        setItem: () => {
          throw new Error('quota');
        },
        removeItem: () => {
          throw new Error('quota');
        },
      },
    },
  });
  assert.equal(savePlanMoves([move()]), false);
  assert.deepEqual(loadPlanMoves(), []);
  assert.doesNotThrow(() => clearPlanMoves());
});

test('a throwing window.localStorage getter is handled safely without leaking an exception', () => {
  const blockedWindow = {};
  Object.defineProperty(blockedWindow, 'localStorage', {
    configurable: true,
    get() {
      const err = new Error('Storage blocked');
      err.name = 'SecurityError';
      throw err;
    },
  });
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: blockedWindow,
  });

  assert.deepEqual(loadPlanMoves(), []);
  assert.equal(savePlanMoves([move()]), false);
  assert.doesNotThrow(() => clearPlanMoves());
});

test('per-club transfer plans stay isolated across Club A and Club B and per-club clear preserves other clubs', () => {
  installStorage();
  const clubAMove = move({ id: 'a1', playerName: 'Club A Striker', fee: 500_000 });
  const clubBMove = move({ id: 'b1', playerName: 'Club B Keeper', position: 'GK', fee: 200_000 });

  assert.equal(savePlanMoves([clubAMove], 'club:alpha'), true);
  assert.deepEqual(loadPlanMoves('club:alpha'), [clubAMove]);
  assert.deepEqual(loadPlanMoves('club:beta'), []);

  assert.equal(savePlanMoves([clubBMove], 'club:beta'), true);
  assert.deepEqual(loadPlanMoves('club:alpha'), [clubAMove]);
  assert.deepEqual(loadPlanMoves('club:beta'), [clubBMove]);

  clearPlanMoves('club:alpha');
  assert.deepEqual(loadPlanMoves('club:alpha'), []);
  assert.deepEqual(loadPlanMoves('club:beta'), [clubBMove]);

  clearPlanMoves('club:beta');
  assert.equal(storage.has(PLAN_STORAGE_KEY), false);
});

test('existing version 1 flat transfer plan migrates seamlessly into active club on first real-session read', () => {
  installStorage();
  const legacyMove = move({ id: 'legacy-1', playerName: 'Legacy Target', fee: 350_000 });
  storage.set(PLAN_STORAGE_KEY, JSON.stringify({ version: 1, moves: [legacyMove] }));

  const loaded = loadPlanMoves('club:bristol-city');
  assert.deepEqual(loaded, [legacyMove]);

  const rawAfterRead = storage.get(PLAN_STORAGE_KEY);
  assert.ok(rawAfterRead);
  const parsed = JSON.parse(rawAfterRead) as { version: number; clubs: Record<string, PlanMove[]> };
  assert.equal(parsed.version, 2);
  assert.deepEqual(parsed.clubs['club:bristol-city'], [legacyMove]);
  assert.deepEqual(loadPlanMoves('club:other-club'), []);
});

test('R794: subscribeTransferPlanUpdates notifies same-storage listeners on save/clear, isolates distinct storages, and cleans up on unsubscribe', () => {
  const storageA = createMemoryStorage();
  const storageB = createMemoryStorage();
  let callsA = 0;
  let callsB = 0;

  const unsubA = subscribeTransferPlanUpdates(() => {
    callsA += 1;
  }, storageA);
  const unsubB = subscribeTransferPlanUpdates(() => {
    callsB += 1;
  }, storageB);

  // Save on storageA notifies only storageA
  assert.equal(
    savePlanMoves([move({ id: 'm-a1', playerName: 'Alpha' })], 'club:a', storageA),
    true,
  );
  assert.equal(callsA, 1);
  assert.equal(callsB, 0);

  // Save on storageB notifies only storageB
  assert.equal(savePlanMoves([move({ id: 'm-b1', playerName: 'Beta' })], 'club:b', storageB), true);
  assert.equal(callsA, 1);
  assert.equal(callsB, 1);

  // Clear on storageA notifies only storageA
  clearPlanMoves('club:a', storageA);
  assert.equal(callsA, 2);
  assert.equal(callsB, 1);

  // Unsubscribe removes listener cleanly
  unsubA();
  assert.equal(savePlanMoves([move({ id: 'm-a2' })], 'club:a', storageA), true);
  assert.equal(callsA, 2);

  unsubB();
  clearPlanMoves(undefined, storageB);
  assert.equal(callsB, 1);

  // Null storage returns a safe no-op unsubscribe
  const unsubNull = subscribeTransferPlanUpdates(() => {
    callsA += 100;
  }, null);
  unsubNull();
  assert.equal(callsA, 2);
});

test('R794: failed savePlanMoves or clearPlanMoves writes do not notify same-tab transferPlan listeners', () => {
  const map = new Map<string, string>();
  let failSetItem = false;
  const flakyStorage: StorageLike = {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      if (failSetItem) {
        throw new Error('QuotaExceededError');
      }
      map.set(key, value);
    },
    removeItem: (key) => {
      map.delete(key);
    },
  };

  let calls = 0;
  const unsub = subscribeTransferPlanUpdates(() => {
    calls += 1;
  }, flakyStorage);

  // Seed two clubs so clearing one invokes writeJsonStorage
  assert.equal(savePlanMoves([move({ id: 'c1' })], 'club:one', flakyStorage), true);
  assert.equal(savePlanMoves([move({ id: 'c2' })], 'club:two', flakyStorage), true);
  assert.equal(calls, 2);

  failSetItem = true;
  assert.equal(savePlanMoves([move({ id: 'c3' })], 'club:one', flakyStorage), false);
  assert.equal(calls, 2);

  clearPlanMoves('club:one', flakyStorage);
  assert.equal(calls, 2);

  unsub();
});

test('R797: savePlanMoves and clearPlanMoves report storage failures via reportWorkflowFailure under transfer_plan store', async () => {
  installStorage();
  const capturedEvents: Array<{ event: string; properties?: Record<string, unknown> }> = [];
  const capturedExceptions: Array<{ error: unknown; context?: SentryCaptureContext }> = [];
  resetUsageSignalStateForTests();
  resetTelemetryStateForTests();

  try {
    await initTelemetry(
      {
        sentryDsn: 'https://public@example.ingest.sentry.io/42',
        posthogKey: 'phc_r797_transfer_plan_storage',
      },
      {
        loadSentry: async () => ({
          init: () => {},
          captureException: (error, context) => {
            capturedExceptions.push({ error, context });
          },
        }),
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            capturedEvents.push({ event, properties });
          },
        }),
      },
    );

    const map = new Map<string, string>();
    let failSetItem = false;
    let failRemoveItem = false;
    const flakyStorage: StorageLike = {
      getItem: (key) => map.get(key) ?? null,
      setItem: (key, value) => {
        if (failSetItem) throw new Error('QuotaExceededError');
        map.set(key, value);
      },
      removeItem: (key) => {
        if (failRemoveItem) throw new Error('RemoveBlockedError');
        map.delete(key);
      },
    };

    // Seed two clubs so per-club clear hits writeJsonStorage
    assert.equal(savePlanMoves([move({ id: 'c1' })], 'club:one', flakyStorage), true);
    assert.equal(savePlanMoves([move({ id: 'c2' })], 'club:two', flakyStorage), true);
    assert.equal(capturedEvents.length, 0);
    assert.equal(capturedExceptions.length, 0);

    // 1. savePlanMoves write failure
    failSetItem = true;
    assert.equal(savePlanMoves([move({ id: 'c3' })], 'club:one', flakyStorage), false);
    assert.equal(capturedEvents.length, 1);
    assert.equal(capturedEvents[0].event, 'storage_write_failed');
    assert.equal(capturedEvents[0].properties?.store, 'transfer_plan');
    assert.equal(capturedEvents[0].properties?.operation, 'put');
    assert.equal(capturedExceptions.length, 1);
    assert.equal(
      (capturedExceptions[0].context?.tags as Record<string, unknown> | undefined)?.scope,
      'transfer_plan.storage',
    );
    assert.equal(
      (capturedExceptions[0].context?.tags as Record<string, unknown> | undefined)?.stage,
      'save_plan_moves',
    );

    // 2. clearPlanMoves write failure (multi-club rewrite path)
    clearPlanMoves('club:one', flakyStorage);
    assert.equal(capturedEvents.length, 2);
    assert.equal(capturedEvents[1].event, 'storage_write_failed');
    assert.equal(capturedEvents[1].properties?.store, 'transfer_plan');
    assert.equal(capturedEvents[1].properties?.operation, 'clear');
    assert.equal(capturedExceptions.length, 2);
    assert.equal(
      (capturedExceptions[1].context?.tags as Record<string, unknown> | undefined)?.stage,
      'clear_plan_moves',
    );

    // 3. clearPlanMoves thrown removeItem error path
    failRemoveItem = true;
    assert.doesNotThrow(() => clearPlanMoves(undefined, flakyStorage));
    assert.equal(capturedEvents.length, 3);
    assert.equal(capturedEvents[2].event, 'storage_write_failed');
    assert.equal(capturedEvents[2].properties?.store, 'transfer_plan');
    assert.equal(capturedEvents[2].properties?.operation, 'clear');
    assert.equal(capturedExceptions.length, 3);
  } finally {
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
  }
});

test('R853: savePlanMoves for another club preserves unmigrated legacy v1 moves under the default club key', () => {
  installStorage();
  const legacyMove = move({ id: 'legacy-1', playerName: 'Legacy Target', fee: 350_000 });
  const clubBMove = move({ id: 'b1', playerName: 'Club B Keeper', position: 'GK', fee: 200_000 });
  storage.set(PLAN_STORAGE_KEY, JSON.stringify({ version: 1, moves: [legacyMove] }));

  assert.equal(savePlanMoves([clubBMove], 'club:beta'), true);

  const rawAfterSave = storage.get(PLAN_STORAGE_KEY);
  assert.ok(rawAfterSave);
  const parsed = JSON.parse(rawAfterSave) as { version: number; clubs: Record<string, PlanMove[]> };
  assert.equal(parsed.version, 2);
  assert.deepEqual(parsed.clubs[DEFAULT_TRANSFER_PLAN_CLUB_KEY], [legacyMove]);
  assert.deepEqual(parsed.clubs['club:beta'], [clubBMove]);
  assert.deepEqual(loadPlanMoves(DEFAULT_TRANSFER_PLAN_CLUB_KEY), [legacyMove]);
  assert.deepEqual(loadPlanMoves('club:beta'), [clubBMove]);
});

test('R853: savePlanMoves with an empty list for another club preserves unmigrated legacy v1 moves', () => {
  installStorage();
  const legacyMove = move({ id: 'legacy-1', playerName: 'Legacy Target', fee: 350_000 });
  storage.set(PLAN_STORAGE_KEY, JSON.stringify({ version: 1, moves: [legacyMove] }));

  assert.equal(savePlanMoves([], 'club:beta'), true);

  const rawAfterSave = storage.get(PLAN_STORAGE_KEY);
  assert.ok(rawAfterSave);
  const parsed = JSON.parse(rawAfterSave) as { version: number; clubs: Record<string, PlanMove[]> };
  assert.equal(parsed.version, 2);
  assert.deepEqual(parsed.clubs, { [DEFAULT_TRANSFER_PLAN_CLUB_KEY]: [legacyMove] });
  assert.deepEqual(loadPlanMoves(DEFAULT_TRANSFER_PLAN_CLUB_KEY), [legacyMove]);
  assert.deepEqual(loadPlanMoves('club:beta'), []);
});

test('R853: clearPlanMoves for another club preserves unmigrated legacy v1 moves in v2 format', () => {
  installStorage();
  const legacyMove = move({ id: 'legacy-1', playerName: 'Legacy Target', fee: 350_000 });
  storage.set(PLAN_STORAGE_KEY, JSON.stringify({ version: 1, moves: [legacyMove] }));

  let observedOtherClubMoves: PlanMove[] | null = null;
  const unsub = subscribeTransferPlanUpdates(() => {
    observedOtherClubMoves = loadPlanMoves('club:beta');
  });

  try {
    clearPlanMoves('club:beta');
  } finally {
    unsub();
  }

  const rawAfterClear = storage.get(PLAN_STORAGE_KEY);
  assert.ok(rawAfterClear);
  const parsed = JSON.parse(rawAfterClear) as {
    version: number;
    clubs: Record<string, PlanMove[]>;
  };
  assert.equal(parsed.version, 2);
  assert.deepEqual(parsed.clubs, { [DEFAULT_TRANSFER_PLAN_CLUB_KEY]: [legacyMove] });
  assert.deepEqual(observedOtherClubMoves, []);
  assert.deepEqual(loadPlanMoves(DEFAULT_TRANSFER_PLAN_CLUB_KEY), [legacyMove]);
  assert.deepEqual(loadPlanMoves('club:beta'), []);
});

test('R853: clearPlanMoves for DEFAULT_TRANSFER_PLAN_CLUB_KEY removes an unmigrated v1 store cleanly', () => {
  installStorage();
  const legacyMove = move({ id: 'legacy-1', playerName: 'Legacy Target', fee: 350_000 });
  storage.set(PLAN_STORAGE_KEY, JSON.stringify({ version: 1, moves: [legacyMove] }));

  clearPlanMoves(DEFAULT_TRANSFER_PLAN_CLUB_KEY);

  assert.equal(storage.has(PLAN_STORAGE_KEY), false);
  assert.deepEqual(loadPlanMoves(DEFAULT_TRANSFER_PLAN_CLUB_KEY), []);
});

test('R853: clearPlanMoves with no club key removes an unmigrated v1 store cleanly', () => {
  installStorage();
  const legacyMove = move({ id: 'legacy-1', playerName: 'Legacy Target', fee: 350_000 });
  storage.set(PLAN_STORAGE_KEY, JSON.stringify({ version: 1, moves: [legacyMove] }));

  clearPlanMoves();

  assert.equal(storage.has(PLAN_STORAGE_KEY), false);
  assert.deepEqual(loadPlanMoves(), []);
});

test('R853: clearPlanMoves against an empty or invalid legacy v1 store removes the storage key cleanly', () => {
  installStorage();
  storage.set(PLAN_STORAGE_KEY, JSON.stringify({ version: 1, moves: [] }));

  clearPlanMoves('club:beta');
  assert.equal(storage.has(PLAN_STORAGE_KEY), false);

  storage.set(
    PLAN_STORAGE_KEY,
    JSON.stringify({ version: 1, moves: [{ kind: 'teleport', playerName: 'Invalid' }] }),
  );

  clearPlanMoves('club:beta');
  assert.equal(storage.has(PLAN_STORAGE_KEY), false);
});
