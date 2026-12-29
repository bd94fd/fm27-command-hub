/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createIndexedDbConnectionManager,
  getIdbTransactionError,
  isInvalidStateError,
} from './indexedDbConnection.ts';

interface FakeIdbRequest {
  result: IDBDatabase | null;
  transaction: IDBTransaction | null;
  onupgradeneeded: (() => void) | null;
  onsuccess: (() => void) | null;
  onerror: (() => void) | null;
  onblocked: (() => void) | null;
}

interface FakeIdbDatabase {
  id: string;
  closed: boolean;
  closeCalls: number;
  throwOnClose?: boolean;
  onversionchange: (() => void) | null;
  onclose: (() => void) | null;
  close: () => void;
}

function createFakeDb(id: string, options: { throwOnClose?: boolean } = {}): FakeIdbDatabase {
  const db: FakeIdbDatabase = {
    id,
    closed: false,
    closeCalls: 0,
    throwOnClose: options.throwOnClose,
    onversionchange: null,
    onclose: null,
    close() {
      this.closeCalls += 1;
      if (this.throwOnClose) {
        throw new Error('close failed');
      }
      this.closed = true;
    },
  };
  return db;
}

function createFakeRequest(db: FakeIdbDatabase | null = null): FakeIdbRequest {
  return {
    result: db as unknown as IDBDatabase | null,
    transaction: null,
    onupgradeneeded: null,
    onsuccess: null,
    onerror: null,
    onblocked: null,
  };
}

test('isInvalidStateError identifies only objects named InvalidStateError', () => {
  assert.equal(isInvalidStateError(null), false);
  assert.equal(isInvalidStateError(undefined), false);
  assert.equal(isInvalidStateError('InvalidStateError'), false);
  assert.equal(isInvalidStateError(42), false);
  assert.equal(isInvalidStateError(new Error('other')), false);
  assert.equal(isInvalidStateError({ name: 'QuotaExceededError' }), false);

  const err = new Error('closing');
  err.name = 'InvalidStateError';
  assert.equal(isInvalidStateError(err), true);
  assert.equal(isInvalidStateError({ name: 'InvalidStateError' }), true);
});

test('getIdbTransactionError prefers tx.error, falls back to event target error, then null', () => {
  const txError = new Error('tx-err');
  const eventError = new Error('event-err');

  assert.equal(
    getIdbTransactionError(
      { error: txError } as unknown as IDBTransaction,
      { target: { error: eventError } } as unknown as Event,
    ),
    txError,
  );
  assert.equal(
    getIdbTransactionError(
      { error: null } as unknown as IDBTransaction,
      { target: { error: eventError } } as unknown as Event,
    ),
    eventError,
  );
  assert.equal(getIdbTransactionError({ error: null } as unknown as IDBTransaction, null), null);
});

test('open returns null when factory is absent and invokes onFactoryReset on factory swap', async () => {
  let activeFactory: IDBFactory | null = null;
  let resetCalls = 0;
  let upgradeCalls = 0;

  const manager = createIndexedDbConnectionManager({
    dbName: 'test-db',
    version: 3,
    getFactory: () => activeFactory,
    onUpgradeNeeded: () => {
      upgradeCalls += 1;
    },
    onFactoryReset: () => {
      resetCalls += 1;
    },
  });

  assert.equal(manager.getCachedDb(), null);
  assert.equal(await manager.open(), null);
  assert.ok(resetCalls >= 1);

  const db1 = createFakeDb('db-1');
  const req1 = createFakeRequest(db1);
  activeFactory = {
    open: () => req1 as unknown as IDBOpenDBRequest,
  } as unknown as IDBFactory;

  const p1 = manager.open();
  const p2 = manager.open();
  assert.equal(p1, p2, 'concurrent open calls share cached promise');

  req1.onupgradeneeded?.();
  assert.equal(upgradeCalls, 1);
  req1.onsuccess?.();

  const opened1 = await p1;
  assert.equal(opened1, db1 as unknown as IDBDatabase);
  assert.equal(manager.getCachedDb(), db1 as unknown as IDBDatabase);

  // Swapping the factory clears cache and invokes onFactoryReset
  const resetBeforeSwap = resetCalls;
  const db2 = createFakeDb('db-2');
  const req2 = createFakeRequest(db2);
  activeFactory = {
    open: () => req2 as unknown as IDBOpenDBRequest,
  } as unknown as IDBFactory;

  assert.equal(manager.getCachedDb(), null);
  assert.equal(resetCalls, resetBeforeSwap + 1);

  const p3 = manager.open();
  req2.onsuccess?.();
  assert.equal(await p3, db2 as unknown as IDBDatabase);
});

test('evict honours expectedPromise guard and triggers onEvict', async () => {
  const db1 = createFakeDb('db-1');
  const req1 = createFakeRequest(db1);
  const factory = { open: () => req1 as unknown as IDBOpenDBRequest } as unknown as IDBFactory;
  let evictCalls = 0;

  const manager = createIndexedDbConnectionManager({
    dbName: 'test-db',
    version: 1,
    getFactory: () => factory,
    onUpgradeNeeded: () => {},
    onEvict: () => {
      evictCalls += 1;
    },
  });

  const openPromise = manager.open();
  req1.onsuccess?.();
  await openPromise;
  assert.equal(manager.getCachedDb(), db1 as unknown as IDBDatabase);

  // Non-matching expectedPromise does not evict
  manager.evict(Promise.resolve(null));
  assert.equal(evictCalls, 0);
  assert.equal(manager.getCachedDb(), db1 as unknown as IDBDatabase);

  // Matching expectedPromise evicts and invokes onEvict
  manager.evict(openPromise);
  assert.equal(evictCalls, 1);
  assert.equal(manager.getCachedDb(), null);
});

test('onblocked evicts immediately when blockedTimeoutMs is 0 and closes late onsuccess db', async () => {
  const db = createFakeDb('late-db', { throwOnClose: true });
  const req = createFakeRequest(db);
  let evictCalls = 0;

  const manager = createIndexedDbConnectionManager({
    dbName: 'test-db',
    version: 1,
    blockedTimeoutMs: 0,
    getFactory: () => ({ open: () => req as unknown as IDBOpenDBRequest }) as unknown as IDBFactory,
    onUpgradeNeeded: () => {},
    onEvict: () => {
      evictCalls += 1;
    },
  });

  const p = manager.open();
  req.onblocked?.();
  assert.equal(await p, null);
  assert.equal(evictCalls, 1);
  assert.equal(manager.getCachedDb(), null);

  // Late onsuccess after settled must close the database safely (even if close throws)
  req.onsuccess?.();
  assert.equal(db.closeCalls, 1);
  assert.equal(manager.getCachedDb(), null);
});

test('blockedTimeoutMs grace timer expires to null and clears when onsuccess arrives in time', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const dbExpired = createFakeDb('expired-db');
    const reqExpired = createFakeRequest(dbExpired);
    const dbRecovered = createFakeDb('recovered-db');
    const reqRecovered = createFakeRequest(dbRecovered);
    const queue = [reqExpired, reqRecovered];
    let evictCalls = 0;

    const factory = {
      open: () => queue.shift() as unknown as IDBOpenDBRequest,
    } as unknown as IDBFactory;

    const manager = createIndexedDbConnectionManager({
      dbName: 'test-db',
      version: 1,
      blockedTimeoutMs: 250,
      getFactory: () => factory,
      onUpgradeNeeded: () => {},
      onEvict: () => {
        evictCalls += 1;
      },
    });

    // Case 1: blocked fires twice (second is no-op), then timer expires
    let settledExpired = false;
    const p1 = manager.open().then((val) => {
      settledExpired = true;
      return val;
    });
    reqExpired.onblocked?.();
    reqExpired.onblocked?.();
    t.mock.timers.tick(249);
    await Promise.resolve();
    assert.equal(settledExpired, false);

    t.mock.timers.tick(1);
    assert.equal(await p1, null);
    assert.equal(evictCalls, 1);

    // Late onsuccess closes the expired handle
    reqExpired.onsuccess?.();
    assert.equal(dbExpired.closed, true);

    // Case 2: override blockedTimeoutMs, onblocked fires, then onsuccess arrives before expiry
    const p2 = manager.open(500);
    reqRecovered.onblocked?.();
    t.mock.timers.tick(100);
    reqRecovered.onsuccess?.();
    assert.equal(await p2, dbRecovered as unknown as IDBDatabase);
    assert.equal(manager.getCachedDb(), dbRecovered as unknown as IDBDatabase);

    // Advancing past 500ms must not evict the recovered handle
    t.mock.timers.tick(500);
    assert.equal(manager.getCachedDb(), dbRecovered as unknown as IDBDatabase);
  } finally {
    t.mock.timers.reset();
  }
});

test('synchronous factory.open throw and req.onerror evict cleanly so subsequent open succeeds', async () => {
  const db = createFakeDb('recovered');
  const reqErr = createFakeRequest(null);
  const reqOk = createFakeRequest(db);
  let attempt = 0;

  const factory = {
    open: () => {
      attempt += 1;
      if (attempt === 1) {
        throw new Error('SecurityError: IDB blocked');
      }
      if (attempt === 2) {
        return reqErr as unknown as IDBOpenDBRequest;
      }
      return reqOk as unknown as IDBOpenDBRequest;
    },
  } as unknown as IDBFactory;

  const manager = createIndexedDbConnectionManager({
    dbName: 'test-db',
    version: 1,
    getFactory: () => factory,
    onUpgradeNeeded: () => {},
  });

  // 1. Synchronous throw during factory.open
  assert.equal(await manager.open(), null);
  assert.equal(manager.getCachedDb(), null);

  // 2. Async req.onerror
  const pErr = manager.open();
  reqErr.onerror?.();
  assert.equal(await pErr, null);
  assert.equal(manager.getCachedDb(), null);

  // 3. Subsequent open recovers
  const pOk = manager.open();
  reqOk.onsuccess?.();
  assert.equal(await pOk, db as unknown as IDBDatabase);
});

test('db.onversionchange closes and evicts; db.onclose evicts cached connection', async () => {
  const db1 = createFakeDb('db-1');
  const db2 = createFakeDb('db-2');
  const req1 = createFakeRequest(db1);
  const req2 = createFakeRequest(db2);
  const queue = [req1, req2];
  let evictCalls = 0;

  const factory = {
    open: () => queue.shift() as unknown as IDBOpenDBRequest,
  } as unknown as IDBFactory;

  const manager = createIndexedDbConnectionManager({
    dbName: 'test-db',
    version: 1,
    getFactory: () => factory,
    onUpgradeNeeded: () => {},
    onEvict: () => {
      evictCalls += 1;
    },
  });

  const p1 = manager.open();
  req1.onsuccess?.();
  await p1;
  assert.equal(manager.getCachedDb(), db1 as unknown as IDBDatabase);

  db1.onversionchange?.();
  assert.equal(db1.closed, true);
  assert.equal(manager.getCachedDb(), null);
  assert.equal(evictCalls, 1);

  const p2 = manager.open();
  req2.onsuccess?.();
  await p2;
  assert.equal(manager.getCachedDb(), db2 as unknown as IDBDatabase);

  db2.onclose?.();
  assert.equal(manager.getCachedDb(), null);
  assert.equal(evictCalls, 2);
});

test('runWithDb handles fallback on null open, evictOnAnyError, InvalidStateError reopen retry, and evictOnRetryFailure', async () => {
  const makeInvalidState = () => {
    const err = new Error('connection closing');
    err.name = 'InvalidStateError';
    return err;
  };

  // 1. Null factory returns fallback without invoking operation
  let opCalled = false;
  const nullMgr = createIndexedDbConnectionManager({
    dbName: 'test-db',
    version: 1,
    getFactory: () => null,
    onUpgradeNeeded: () => {},
  });
  assert.equal(
    await nullMgr.runWithDb(async () => {
      opCalled = true;
      return 'ok';
    }, 'fallback'),
    'fallback',
  );
  assert.equal(opCalled, false);

  // 2. Non-InvalidStateError with evictOnAnyError=false preserves cached db
  const dbKeep = createFakeDb('keep');
  const keepFactory = {
    open: () => {
      const req = createFakeRequest(dbKeep);
      queueMicrotask(() => req.onsuccess?.());
      return req as unknown as IDBOpenDBRequest;
    },
  } as unknown as IDBFactory;
  let keepEvicts = 0;
  const keepMgr = createIndexedDbConnectionManager({
    dbName: 'test-db',
    version: 1,
    evictOnAnyError: false,
    getFactory: () => keepFactory,
    onUpgradeNeeded: () => {},
    onEvict: () => {
      keepEvicts += 1;
    },
  });
  assert.equal(
    await keepMgr.runWithDb(async () => {
      throw new Error('non-invalid-state');
    }, 'fb'),
    'fb',
  );
  assert.equal(keepEvicts, 0);
  assert.equal(keepMgr.getCachedDb(), dbKeep as unknown as IDBDatabase);

  // 3. Non-InvalidStateError with evictOnAnyError=true evicts cached db
  const dbEvict = createFakeDb('evict');
  const evictFactory = {
    open: () => {
      const req = createFakeRequest(dbEvict);
      queueMicrotask(() => req.onsuccess?.());
      return req as unknown as IDBOpenDBRequest;
    },
  } as unknown as IDBFactory;
  let anyErrEvicts = 0;
  const evictAnyMgr = createIndexedDbConnectionManager({
    dbName: 'test-db',
    version: 1,
    evictOnAnyError: true,
    getFactory: () => evictFactory,
    onUpgradeNeeded: () => {},
    onEvict: () => {
      anyErrEvicts += 1;
    },
  });
  assert.equal(
    await evictAnyMgr.runWithDb(async () => {
      throw new Error('boom');
    }, 'fb'),
    'fb',
  );
  assert.equal(anyErrEvicts, 1);
  assert.equal(evictAnyMgr.getCachedDb(), null);

  // 4. InvalidStateError evicts, reopens fresh db, and succeeds on retry
  const staleDb = createFakeDb('stale');
  const freshDb = createFakeDb('fresh');
  const openQueue = [staleDb, freshDb];
  const retrySuccessFactory = {
    open: () => {
      const nextDb = openQueue.shift() ?? null;
      const req = createFakeRequest(nextDb);
      queueMicrotask(() => req.onsuccess?.());
      return req as unknown as IDBOpenDBRequest;
    },
  } as unknown as IDBFactory;
  const retrySuccessMgr = createIndexedDbConnectionManager({
    dbName: 'test-db',
    version: 1,
    getFactory: () => retrySuccessFactory,
    onUpgradeNeeded: () => {},
  });
  const seenIds: string[] = [];
  const retryValue = await retrySuccessMgr.runWithDb(async (db) => {
    const id = (db as unknown as FakeIdbDatabase).id;
    seenIds.push(id);
    if (id === 'stale') throw makeInvalidState();
    return 'recovered-value';
  }, 'fallback');
  assert.equal(retryValue, 'recovered-value');
  assert.deepEqual(seenIds, ['stale', 'fresh']);

  // 5. InvalidStateError where reopen returns null falls back cleanly
  let reopenNullAttempt = 0;
  const reopenNullFactory = {
    open: () => {
      reopenNullAttempt += 1;
      const req = createFakeRequest(reopenNullAttempt === 1 ? createFakeDb('first') : null);
      queueMicrotask(() => {
        if (reopenNullAttempt === 1) req.onsuccess?.();
        else req.onerror?.();
      });
      return req as unknown as IDBOpenDBRequest;
    },
  } as unknown as IDBFactory;
  const reopenNullMgr = createIndexedDbConnectionManager({
    dbName: 'test-db',
    version: 1,
    getFactory: () => reopenNullFactory,
    onUpgradeNeeded: () => {},
  });
  assert.equal(
    await reopenNullMgr.runWithDb(async () => {
      throw makeInvalidState();
    }, 'fallback-after-null-reopen'),
    'fallback-after-null-reopen',
  );

  // 6. InvalidStateError where retry also throws: evictOnRetryFailure controls second eviction
  for (const evictOnRetryFailure of [false, true]) {
    let evictCount = 0;
    const retryFailFactory = {
      open: () => {
        const req = createFakeRequest(createFakeDb('conn'));
        queueMicrotask(() => req.onsuccess?.());
        return req as unknown as IDBOpenDBRequest;
      },
    } as unknown as IDBFactory;
    const retryFailMgr = createIndexedDbConnectionManager({
      dbName: 'test-db',
      version: 1,
      evictOnRetryFailure,
      getFactory: () => retryFailFactory,
      onUpgradeNeeded: () => {},
      onEvict: () => {
        evictCount += 1;
      },
    });
    const out = await retryFailMgr.runWithDb(async () => {
      throw makeInvalidState();
    }, 'retry-fb');
    assert.equal(out, 'retry-fb');
    assert.equal(evictCount, evictOnRetryFailure ? 2 : 1);
    assert.equal(retryFailMgr.getCachedDb() === null, evictOnRetryFailure);
  }
});
