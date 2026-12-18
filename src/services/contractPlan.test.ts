import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CONTRACT_PLAN_STORAGE_KEY,
  clearContractPlan,
  parseContractPlan,
  readContractPlan,
  writeContractDecision,
} from './contractPlan';

class MemoryStorage {
  private map = new Map<string, string>();
  public setItemCalls = 0;
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.setItemCalls += 1;
    this.map.set(key, value);
  }
  raw(): string | null {
    return this.map.get(CONTRACT_PLAN_STORAGE_KEY) ?? null;
  }
}

test('writes, reads and clears a decision for one club', () => {
  const storage = new MemoryStorage();
  const club = 'club:kvv-zelzate';

  const afterSet = writeContractDecision(storage, club, 'player:p1', 'renew');
  assert.equal(afterSet.ok, true);
  assert.equal(afterSet.quotaExceeded, false);
  assert.deepEqual(afterSet.plan, { 'player:p1': 'renew' });

  writeContractDecision(storage, club, 'staff:s1', 'release');
  assert.deepEqual(readContractPlan(storage, club), {
    'player:p1': 'renew',
    'staff:s1': 'release',
  });

  const afterClear = writeContractDecision(storage, club, 'player:p1', null);
  assert.equal(afterClear.ok, true);
  assert.deepEqual(afterClear.plan, { 'staff:s1': 'release' });
  assert.deepEqual(readContractPlan(storage, club), { 'staff:s1': 'release' });
});

test('clearContractPlan clears all decisions for one club in a single storage write', () => {
  const storage = new MemoryStorage();
  writeContractDecision(storage, 'club:alpha', 'player:a1', 'sell');
  writeContractDecision(storage, 'club:alpha', 'player:a2', 'renew');
  writeContractDecision(storage, 'club:beta', 'player:b1', 'release');

  const callsBeforeClear = storage.setItemCalls;
  const cleared = clearContractPlan(storage, 'club:alpha');
  assert.equal(cleared.ok, true);
  assert.deepEqual(cleared.plan, {});
  assert.equal(storage.setItemCalls - callsBeforeClear, 1);
  assert.deepEqual(readContractPlan(storage, 'club:alpha'), {});
  assert.deepEqual(readContractPlan(storage, 'club:beta'), { 'player:b1': 'release' });
});

test('keeps each club plan separate', () => {
  const storage = new MemoryStorage();
  writeContractDecision(storage, 'club:alpha', 'player:a', 'sell');
  writeContractDecision(storage, 'club:beta', 'player:b', 'renew');

  assert.deepEqual(readContractPlan(storage, 'club:alpha'), { 'player:a': 'sell' });
  assert.deepEqual(readContractPlan(storage, 'club:beta'), { 'player:b': 'renew' });
});

test('drops malformed rows, unknown decisions and unsafe keys', () => {
  const raw = JSON.stringify({
    v: 1,
    clubs: {
      'club:alpha': {
        'player:ok': 'renew',
        'player:bad-decision': 'delete-everything',
        'not-a-row-key': 'sell',
        'staff:ok': 'release',
      },
      '': { 'player:x': 'sell' },
      'club:beta': 'not-an-object',
    },
  });
  const parsed = parseContractPlan(raw);
  assert.deepEqual(parsed.clubs['club:alpha'], { 'player:ok': 'renew', 'staff:ok': 'release' });
  assert.equal(parsed.clubs[''], undefined);
  assert.equal(parsed.clubs['club:beta'], undefined);
});

test('survives corrupt or empty storage without throwing', () => {
  const storage = new MemoryStorage();
  storage.setItem(CONTRACT_PLAN_STORAGE_KEY, '{not json');
  assert.deepEqual(readContractPlan(storage, 'club:alpha'), {});
  assert.deepEqual(readContractPlan(null, 'club:alpha'), {});
  const unavailableWrite = writeContractDecision(null, 'club:alpha', 'player:p1', 'renew');
  assert.equal(unavailableWrite.ok, false);
  assert.equal(unavailableWrite.unavailable, true);
  assert.deepEqual(unavailableWrite.plan, {});

  const unavailableClear = clearContractPlan(null, 'club:alpha');
  assert.equal(unavailableClear.ok, false);
  assert.equal(unavailableClear.unavailable, true);
  assert.deepEqual(unavailableClear.plan, {});
});

test('reports quotaExceeded on QuotaExceededError without silently snapping back', () => {
  const quotaStorage = {
    getItem: () =>
      JSON.stringify({
        v: 1,
        clubs: { 'club:alpha': { 'player:p1': 'renew' } },
      }),
    setItem: () => {
      const err = new Error('QuotaExceededError');
      err.name = 'QuotaExceededError';
      throw err;
    },
  };

  const writeResult = writeContractDecision(quotaStorage, 'club:alpha', 'player:p2', 'sell');
  assert.equal(writeResult.ok, false);
  assert.equal(writeResult.quotaExceeded, true);
  assert.deepEqual(writeResult.plan, { 'player:p1': 'renew', 'player:p2': 'sell' });

  const clearResult = clearContractPlan(quotaStorage, 'club:alpha');
  assert.equal(clearResult.ok, false);
  assert.equal(clearResult.quotaExceeded, true);
  assert.deepEqual(clearResult.plan, {});
});

test('ignores a write whose row key is not a plan key', () => {
  const storage = new MemoryStorage();
  writeContractDecision(storage, 'club:alpha', 'player:good', 'renew');
  const unchanged = writeContractDecision(storage, 'club:alpha', 'rm -rf /', 'renew');
  assert.equal(unchanged.ok, false);
  assert.deepEqual(unchanged.plan, { 'player:good': 'renew' });
  assert.deepEqual(readContractPlan(storage, 'club:alpha'), { 'player:good': 'renew' });
});

test('caps the number of rows stored per club', () => {
  const storage = new MemoryStorage();
  for (let index = 0; index < 300; index += 1) {
    writeContractDecision(storage, 'club:alpha', `player:p${index}`, 'renew');
  }
  const plan = readContractPlan(storage, 'club:alpha');
  assert.ok(Object.keys(plan).length <= 250, 'plan should stay capped');
  assert.ok(Object.keys(plan).length > 0);
});

test('R331: drops staff sell entries on read and rejects them on write', () => {
  const raw = JSON.stringify({
    v: 1,
    clubs: {
      'club:alpha': {
        'player:p1': 'sell',
        'staff:s1': 'sell',
        'staff:s2': 'renew',
        'staff:s3': 'release',
      },
    },
  });
  const parsed = parseContractPlan(raw);
  assert.deepEqual(parsed.clubs['club:alpha'], {
    'player:p1': 'sell',
    'staff:s2': 'renew',
    'staff:s3': 'release',
  });

  const storage = new MemoryStorage();
  storage.setItem(CONTRACT_PLAN_STORAGE_KEY, raw);
  assert.deepEqual(readContractPlan(storage, 'club:alpha'), {
    'player:p1': 'sell',
    'staff:s2': 'renew',
    'staff:s3': 'release',
  });

  const writesBefore = storage.setItemCalls;
  const rejected = writeContractDecision(storage, 'club:alpha', 'staff:s1', 'sell');
  assert.equal(rejected.ok, false);
  assert.equal(rejected.quotaExceeded, false);
  assert.equal(rejected.unavailable, false);
  assert.equal(storage.setItemCalls, writesBefore);
  assert.deepEqual(rejected.plan, {
    'player:p1': 'sell',
    'staff:s2': 'renew',
    'staff:s3': 'release',
  });

  // Clearing a staff decision or setting renew/release remains allowed
  const cleared = writeContractDecision(storage, 'club:alpha', 'staff:s2', null);
  assert.equal(cleared.ok, true);
  assert.deepEqual(cleared.plan, {
    'player:p1': 'sell',
    'staff:s3': 'release',
  });
});

test('R485: evicts the oldest club when a 13th club is written and refreshes recency on update', () => {
  const storage = new MemoryStorage();
  for (let index = 1; index <= 12; index += 1) {
    const res = writeContractDecision(storage, `club:${index}`, `player:p${index}`, 'renew');
    assert.equal(res.ok, true);
  }

  // Writing a 13th club must evict club:1 and persist club:13
  const thirteenth = writeContractDecision(storage, 'club:13', 'player:p13', 'sell');
  assert.equal(thirteenth.ok, true);
  assert.deepEqual(readContractPlan(storage, 'club:13'), { 'player:p13': 'sell' });
  assert.deepEqual(readContractPlan(storage, 'club:1'), {});
  assert.deepEqual(readContractPlan(storage, 'club:2'), { 'player:p2': 'renew' });

  const parsedAfter13 = JSON.parse(storage.raw() ?? '{}') as {
    clubs: Record<string, Record<string, string>>;
  };
  assert.equal(Object.keys(parsedAfter13.clubs).length, 12);

  // Updating club:2 moves it to the most-recent slot so club:3 is evicted next
  const refreshed = writeContractDecision(storage, 'club:2', 'player:p2-extra', 'release');
  assert.equal(refreshed.ok, true);
  const fourteenth = writeContractDecision(storage, 'club:14', 'player:p14', 'renew');
  assert.equal(fourteenth.ok, true);

  assert.deepEqual(readContractPlan(storage, 'club:2'), {
    'player:p2': 'renew',
    'player:p2-extra': 'release',
  });
  assert.deepEqual(readContractPlan(storage, 'club:14'), { 'player:p14': 'renew' });
  assert.deepEqual(readContractPlan(storage, 'club:3'), {});
});

test('R485: clearing the last decision for a club removes the empty club key from stored JSON', () => {
  const storage = new MemoryStorage();
  writeContractDecision(storage, 'club:alpha', 'player:a1', 'renew');
  writeContractDecision(storage, 'club:beta', 'player:b1', 'sell');

  const cleared = writeContractDecision(storage, 'club:alpha', 'player:a1', null);
  assert.equal(cleared.ok, true);
  assert.deepEqual(cleared.plan, {});
  assert.deepEqual(readContractPlan(storage, 'club:alpha'), {});

  const parsed = JSON.parse(storage.raw() ?? '{}') as {
    clubs: Record<string, Record<string, string>>;
  };
  assert.equal('club:alpha' in parsed.clubs, false);
  assert.deepEqual(parsed.clubs['club:beta'], { 'player:b1': 'sell' });
});
