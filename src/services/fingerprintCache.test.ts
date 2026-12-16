import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildFingerprintSaveCacheKey,
  createSaveHistoryPoint,
  DECODED_CACHE_SCHEMA_VERSION,
  getCachedDecodedSavePayload,
  isDecodedCacheSyncModeCompatible,
  isPartialDecodedCheckpoint,
  listSaveHistoryPoints,
  putCachedDecodedSavePayload,
  putSaveHistoryPoint,
  resolveDecodedPayloadFastSync,
  SAVE_CACHE_STORE,
  SNAPSHOT_HISTORY_STORE,
} from './saveCache';
import { normalizeDecoderVersionTag, WORKER_CACHE_BUSTER } from '../utils/decoderVersion';

function installIndexedDbMock(stores: Map<string, Map<string, unknown>>) {
  const originalIndexedDb = (globalThis as { indexedDB?: unknown }).indexedDB;
  const mockIndexedDb = {
    open: () => {
      const openReq: Record<string, unknown> = {
        result: {
          objectStoreNames: { contains: (name: string) => stores.has(name) },
          createObjectStore: (name: string) => {
            if (!stores.has(name)) stores.set(name, new Map());
          },
          close: () => {},
          transaction: (storeName: string) => {
            const storeMap = stores.get(storeName) ?? new Map<string, unknown>();
            const tx: Record<string, unknown> = {
              oncomplete: null as (() => void) | null,
              onerror: null as (() => void) | null,
              onabort: null as (() => void) | null,
              objectStore: () => ({
                put: (val: unknown, key: string) => storeMap.set(key, val),
                get: (key: string) => {
                  const req: Record<string, unknown> = {
                    result: storeMap.get(key),
                    onsuccess: null as (() => void) | null,
                    onerror: null as (() => void) | null,
                  };
                  queueMicrotask(() => (req.onsuccess as (() => void) | null)?.());
                  return req;
                },
                getAll: () => {
                  const req: Record<string, unknown> = {
                    result: Array.from(storeMap.values()),
                    onsuccess: null as (() => void) | null,
                    onerror: null as (() => void) | null,
                  };
                  queueMicrotask(() => {
                    (req.onsuccess as (() => void) | null)?.();
                    queueMicrotask(() => (tx.oncomplete as (() => void) | null)?.());
                  });
                  return req;
                },
                delete: (key: string) => storeMap.delete(key),
              }),
            };
            return tx;
          },
        },
        onupgradeneeded: null as (() => void) | null,
        onsuccess: null as (() => void) | null,
        onerror: null as (() => void) | null,
      };
      queueMicrotask(() => (openReq.onsuccess as (() => void) | null)?.());
      return openReq;
    },
  };
  (globalThis as { indexedDB?: unknown }).indexedDB = mockIndexedDb;
  return () => {
    if (originalIndexedDb === undefined) {
      delete (globalThis as { indexedDB?: unknown }).indexedDB;
    } else {
      (globalThis as { indexedDB?: unknown }).indexedDB = originalIndexedDb;
    }
  };
}

test('normalizeDecoderVersionTag turns cache busters into safe version tags', () => {
  assert.equal(normalizeDecoderVersionTag('?v=38'), 'v38');
  assert.equal(normalizeDecoderVersionTag('?v=39'), 'v39');
  assert.equal(normalizeDecoderVersionTag(WORKER_CACHE_BUSTER), normalizeDecoderVersionTag());
  assert.equal(normalizeDecoderVersionTag('custom-beta 2'), 'custom-beta_2');
  assert.equal(normalizeDecoderVersionTag('   '), 'v0');
});

test('fingerprint cache key separates scope, sync mode, and decoder version', () => {
  const full = buildFingerprintSaveCacheKey('r15:250:abc', 'club_and_division', false);
  const fast = buildFingerprintSaveCacheKey('r15:250:abc', 'club_and_division', true);
  const clubOnly = buildFingerprintSaveCacheKey('r15:250:abc', 'managed_club_only', false);
  const olderDecoder = buildFingerprintSaveCacheKey(
    'r15:250:abc',
    'club_and_division',
    false,
    'r15-v1',
  );
  const blankVersionFallback = buildFingerprintSaveCacheKey(
    'r15:250:abc',
    'club_and_division',
    false,
    '   ',
  );

  assert.equal(full, `fp::${DECODED_CACHE_SCHEMA_VERSION}::club_and_division::full::r15:250:abc`);
  assert.equal(blankVersionFallback, full);
  assert.notEqual(full, fast);
  assert.notEqual(full, clubOnly);
  assert.notEqual(
    full,
    olderDecoder,
    'A decoder version bump must invalidate stale cached decoded payloads for the same .fm file',
  );
});

test('decoded payload cache round-trips by file fingerprint and ignores stale pre-update cache entries', async () => {
  const stores = new Map<string, Map<string, unknown>>([[SAVE_CACHE_STORE, new Map()]]);
  const restore = installIndexedDbMock(stores);
  try {
    const payload = { meta: { clubName: 'Cache United' }, players: [] };
    const fingerprint = 'r15:250:abc123';

    // Simulate an older cached decode from before a decoder update (r15-v1).
    stores
      .get(SAVE_CACHE_STORE)
      ?.set(buildFingerprintSaveCacheKey(fingerprint, 'club_and_division', false, 'r15-v1'), {
        meta: { clubName: 'Stale Cache United' },
        players: [],
      });
    assert.equal(
      await getCachedDecodedSavePayload(fingerprint, 'club_and_division', false),
      null,
      'Current decoder version must miss a stale r15-v1 cache entry',
    );

    assert.equal(
      await putCachedDecodedSavePayload(fingerprint, 'club_and_division', false, payload),
      true,
    );
    assert.deepEqual(
      await getCachedDecodedSavePayload(fingerprint, 'club_and_division', false),
      payload,
    );
    assert.equal(
      await getCachedDecodedSavePayload(fingerprint, 'club_and_division', true),
      null,
      'Fast Sync must not read the Full Sync payload',
    );
    assert.equal(
      await getCachedDecodedSavePayload('r15:250:different', 'club_and_division', false),
      null,
    );
  } finally {
    restore();
  }
});

test('re-syncing the same save refreshes that date snapshot in place without wiping earlier history', async () => {
  const stores = new Map<string, Map<string, unknown>>([
    [SAVE_CACHE_STORE, new Map()],
    [SNAPSHOT_HISTORY_STORE, new Map()],
  ]);
  const restore = installIndexedDbMock(stores);
  try {
    const earlier = createSaveHistoryPoint({
      saveName: 'auto_save.fm',
      inGameDate: '01 Oct 2027',
      clubName: 'KVV Zelzate',
      balance: '£120K',
      balanceNum: 120000,
      players: [],
      capturedAt: '2026-11-01T10:00:00.000Z',
    });
    const currentBeforeRefresh = createSaveHistoryPoint({
      saveName: 'auto_save.fm',
      inGameDate: '01 Nov 2027',
      clubName: 'KVV Zelzate',
      balance: '£150K',
      balanceNum: 150000,
      players: [],
      capturedAt: '2026-11-29T10:00:00.000Z',
    });
    const currentAfterRefresh = createSaveHistoryPoint({
      saveName: 'auto_save.fm',
      inGameDate: '01 Nov 2027',
      clubName: 'KVV Zelzate',
      balance: '£155K',
      balanceNum: 155000,
      players: [],
      capturedAt: '2026-11-30T10:00:00.000Z',
    });

    assert.equal(await putSaveHistoryPoint(earlier), true);
    assert.equal(await putSaveHistoryPoint(currentBeforeRefresh), true);
    assert.equal(await putSaveHistoryPoint(currentAfterRefresh), true);

    const history = await listSaveHistoryPoints();
    assert.equal(
      history.length,
      2,
      'Re-syncing the same save date must not duplicate or wipe earlier checkpoints',
    );
    assert.equal(history[0]?.inGameDate, '01 Nov 2027');
    assert.equal(history[0]?.balance, '£155K');
    assert.equal(history[1]?.inGameDate, '01 Oct 2027');
    assert.equal(history[1]?.balance, '£120K');
  } finally {
    restore();
  }
});

test('cache key uses the decoded payload mode, not the requested mode', () => {
  assert.equal(resolveDecodedPayloadFastSync(true, false), true);
  assert.equal(resolveDecodedPayloadFastSync(false, true), false);
  assert.equal(resolveDecodedPayloadFastSync(undefined, false), false);
  assert.equal(resolveDecodedPayloadFastSync(undefined, true), true);

  assert.equal(isDecodedCacheSyncModeCompatible(undefined, false), true);
  assert.equal(isDecodedCacheSyncModeCompatible(true, true), true);
  assert.equal(isDecodedCacheSyncModeCompatible(false, false), true);
  assert.equal(isDecodedCacheSyncModeCompatible(true, false), false);
  assert.equal(isDecodedCacheSyncModeCompatible(false, true), false);
});

test('R266: isPartialDecodedCheckpoint detects non-empty checkpointStage values and ignores blank or missing stages', () => {
  assert.equal(isPartialDecodedCheckpoint({ checkpointStage: 'stage_1_squad' }), true);
  assert.equal(isPartialDecodedCheckpoint({ checkpointStage: 'stage_2_club_core' }), true);
  assert.equal(isPartialDecodedCheckpoint({ checkpointStage: 'stage_3_club_ops' }), true);
  assert.equal(isPartialDecodedCheckpoint({ checkpointStage: 'stage_4_league' }), true);

  assert.equal(isPartialDecodedCheckpoint({ checkpointStage: '' }), false);
  assert.equal(isPartialDecodedCheckpoint({ checkpointStage: '   ' }), false);
  assert.equal(isPartialDecodedCheckpoint({ checkpointStage: undefined }), false);
  assert.equal(isPartialDecodedCheckpoint({ checkpointStage: 123 }), false);
  assert.equal(isPartialDecodedCheckpoint({}), false);
  assert.equal(isPartialDecodedCheckpoint(null), false);
  assert.equal(isPartialDecodedCheckpoint(undefined), false);
  assert.equal(isPartialDecodedCheckpoint([]), false);
});

test('R266: decoded payload cache rejects partial checkpoints on write and treats pre-existing poisoned entries as misses', async () => {
  const stores = new Map<string, Map<string, unknown>>([[SAVE_CACHE_STORE, new Map()]]);
  const restore = installIndexedDbMock(stores);
  try {
    const fingerprint = 'r16:250:partial123';
    const partialPayload = {
      meta: { clubName: 'Partial United' },
      players: [],
      checkpointStage: 'stage_1_squad',
    };

    assert.equal(
      await putCachedDecodedSavePayload(fingerprint, 'club_and_division', false, partialPayload),
      false,
      'Partial checkpoint payloads must not be written to SAVE_CACHE_STORE',
    );
    assert.equal(stores.get(SAVE_CACHE_STORE)?.size, 0);

    // Simulate a pre-existing poisoned entry stored before this fix.
    const cacheKey = buildFingerprintSaveCacheKey(fingerprint, 'club_and_division', false);
    stores.get(SAVE_CACHE_STORE)?.set(cacheKey, {
      key: cacheKey,
      payload: partialPayload,
      cachedAt: '2026-12-01T10:00:00.000Z',
    });

    assert.equal(
      await getCachedDecodedSavePayload(fingerprint, 'club_and_division', false),
      null,
      'Pre-existing poisoned checkpoint entries must behave as cache misses',
    );

    // A whitespace-only checkpointStage is treated as complete and overwrites the poisoned entry.
    const completePayload = {
      meta: { clubName: 'Complete United' },
      players: [],
      checkpointStage: '   ',
    };
    assert.equal(
      await putCachedDecodedSavePayload(fingerprint, 'club_and_division', false, completePayload),
      true,
    );
    assert.deepEqual(
      await getCachedDecodedSavePayload(fingerprint, 'club_and_division', false),
      completePayload,
    );
  } finally {
    restore();
  }
});
