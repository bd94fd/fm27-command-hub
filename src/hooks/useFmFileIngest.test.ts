import assert from 'node:assert/strict';
import test from 'node:test';
import { useFmFileIngest } from './useFmFileIngest.ts';
import type { FmFileIngestOptions } from './useFmFileIngest.ts';

/**
 * The intake reacts to what the user drops before it decodes anything, so the
 * guard rails can be checked without a real save.
 */
function makeOptions(
  captured: { errors: Array<string | null>; offline: Array<File | null> },
  overrides: Partial<FmFileIngestOptions> = {},
): FmFileIngestOptions {
  return {
    cancelDecodeRef: { current: null },
    decodeTarget: 'server',
    dispatchToAnalyst: async () => ({ status: 'completed' }),
    fastSync: false,
    importScope: 'club_and_division',
    isDeviceOnline: true,
    messageInput: '',
    setAttachedFmFiles: () => {},
    setCacheHitNotice: () => {},
    setChatError: (value) => {
      captured.errors.push(typeof value === 'function' ? null : value);
    },
    setChatFallbackNotice: () => {},
    setClubCoreReadyDuringDecode: () => {},
    setExtractionWarnings: () => {},
    setFmDecodeStage: () => {},
    setLastStepTimingsMs: () => {},
    setOfflineServerRouteFile: (value) => {
      captured.offline.push(typeof value === 'function' ? null : value);
    },
    setUploadedImages: () => {},
    uploadControlRef: { current: null },
    ...overrides,
  };
}

function makeFile(name: string, type = 'application/octet-stream'): File {
  return new File(['not-a-real-file'], name, { type });
}

test('a save chosen for the server while offline is kept, not uploaded, and said out loud', async () => {
  const captured = { errors: [] as Array<string | null>, offline: [] as Array<File | null> };
  const ingest = useFmFileIngest(makeOptions(captured, { isDeviceOnline: false }));
  const save = makeFile('auto_save_v03_.fm');

  await ingest([save]);

  const message = captured.errors.filter((entry) => entry !== null).at(-1);
  assert.match(message ?? '', /You're offline/);
  assert.match(message ?? '', /auto_save_v03_\.fm/);
  assert.equal(captured.offline.at(-1), save);
});

test('a file the app cannot read is named in the message instead of being ignored', async () => {
  const captured = { errors: [] as Array<string | null>, offline: [] as Array<File | null> };
  const ingest = useFmFileIngest(makeOptions(captured));

  await ingest([makeFile('notes.pdf', 'application/pdf')]);

  assert.equal(
    captured.errors.filter((entry) => entry !== null).at(-1),
    'Unsupported file "notes.pdf". Drop a .fm save file or screenshot image.',
  );
  assert.equal(captured.offline.at(-1), null);
});

test('an empty drop changes nothing', async () => {
  const captured = { errors: [] as Array<string | null>, offline: [] as Array<File | null> };
  const ingest = useFmFileIngest(makeOptions(captured));

  await ingest([]);

  assert.deepEqual(captured.errors, []);
  assert.deepEqual(captured.offline, []);
});

test('a cache hit keeps the file for one-tap Re-decode fresh and forceRefresh bypasses the cache', async () => {
  const { computeSaveFileFingerprint } = await import('../utils/saveFileFingerprint.ts');
  const { buildFingerprintSaveCacheKey, SAVE_CACHE_STORE } =
    await import('../services/saveCache.ts');

  const save = makeFile('auto_save.fm');
  const fingerprint = await computeSaveFileFingerprint(save);
  assert.ok(fingerprint, 'Expected a deterministic fingerprint for the test file');

  const cachedPayload = {
    meta: {
      game: 'FM27',
      build: '27.1.1',
      knownBuild: true,
      saveName: 'auto_save.fm',
      gameDateIso: '2027-11-01',
      gameDateDmy: '01/11/2027',
      clubUid: 1,
      clubName: 'KVV Zelzate',
      managerName: 'Bobby Dean',
      balance: 150000,
      fmsaveVersion: '0.16.0',
      fastSync: false,
    },
    players: [
      {
        uid: 1,
        name: 'Player One',
        position: 'ST',
        attributes: { finishing: 12 },
      },
    ],
    playedMatches: [],
    upcomingFixtures: [],
    tactics: [],
    activeInjuries: [],
    mentoring: [],
  };

  const cacheKey = buildFingerprintSaveCacheKey(fingerprint, 'club_and_division', false);
  const storeMap = new Map<string, unknown>([
    [
      cacheKey,
      {
        key: cacheKey,
        payload: cachedPayload,
        cachedAt: '2026-11-30T10:00:00.000Z',
      },
    ],
  ]);
  const originalIndexedDb = (globalThis as { indexedDB?: unknown }).indexedDB;
  (globalThis as { indexedDB?: unknown }).indexedDB = {
    open: () => {
      const openReq: Record<string, unknown> = {
        result: {
          objectStoreNames: { contains: (name: string) => name === SAVE_CACHE_STORE },
          createObjectStore: () => {},
          close: () => {},
          transaction: () => ({
            oncomplete: null,
            onerror: null,
            onabort: null,
            objectStore: () => ({
              get: (key: string) => {
                const req: Record<string, unknown> = {
                  result: storeMap.get(key),
                  onsuccess: null as (() => void) | null,
                  onerror: null as (() => void) | null,
                };
                queueMicrotask(() => (req.onsuccess as (() => void) | null)?.());
                return req;
              },
              put: (val: unknown, key: string) => storeMap.set(key, val),
            }),
          }),
        },
        onupgradeneeded: null,
        onsuccess: null as (() => void) | null,
        onerror: null,
      };
      queueMicrotask(() => (openReq.onsuccess as (() => void) | null)?.());
      return openReq;
    },
  };

  try {
    // 1. Default ingest hits the local cache and exposes cacheHitFile for Re-decode fresh.
    const capturedHit = { errors: [] as Array<string | null>, offline: [] as Array<File | null> };
    const notices: Array<string | null> = [];
    const hitFiles: Array<File | null> = [];
    let appliedCount = 0;

    const ingestDefault = useFmFileIngest(
      makeOptions(capturedHit, {
        messageInput: 'Keep attached without auto-dispatch',
        setCacheHitNotice: (v) => {
          notices.push(typeof v === 'function' ? null : v);
        },
        setCacheHitFile: (v) => {
          hitFiles.push(typeof v === 'function' ? null : v);
        },
        onApplyDecodedFmSave: async () => {
          appliedCount += 1;
          return {
            analystPromptContext: 'ctx',
            decodedPayload: cachedPayload,
            saveDateLabel: '01 Nov 2027',
            updatedMatches: [],
            updatedSquad: [],
            updatedStaff: [],
          } as unknown as import('../utils/fmSaveHydrator.ts').HydratedSaveState;
        },
      }),
    );

    await ingestDefault([save]);
    assert.equal(appliedCount, 1);
    assert.equal(hitFiles.at(-1), save);
    assert.match(notices.at(-1) ?? '', /already decoded with the current decoder/i);

    // 2. forceRefresh skips the local cache lookup (does not set cacheHitFile or cacheHitNotice).
    const capturedRefresh = {
      errors: [] as Array<string | null>,
      offline: [] as Array<File | null>,
    };
    const refreshNotices: Array<string | null> = [];
    const refreshHitFiles: Array<File | null> = [];
    const stages: string[] = [];

    const ingestRefresh = useFmFileIngest(
      makeOptions(capturedRefresh, {
        decodeTarget: 'server',
        isDeviceOnline: true,
        setCacheHitNotice: (v) => {
          refreshNotices.push(typeof v === 'function' ? null : v);
        },
        setCacheHitFile: (v) => {
          refreshHitFiles.push(typeof v === 'function' ? null : v);
        },
        setFmDecodeStage: (v) => {
          const val = typeof v === 'function' ? null : v;
          if (val?.step) stages.push(val.step);
        },
      }),
    );

    // Server fetch will fail in unit test environment after bypassing the cache — proving cache was skipped.
    await ingestRefresh([save], { forceRefresh: true });
    assert.ok(
      stages.includes('Refreshing .fm Save'),
      'forceRefresh must enter the fresh decode path',
    );
    assert.equal(
      refreshNotices.filter(Boolean).length,
      0,
      'forceRefresh must not emit a cache-hit notice',
    );
    assert.equal(
      refreshHitFiles.filter(Boolean).length,
      0,
      'forceRefresh must not record a cache-hit file',
    );
  } finally {
    if (originalIndexedDb === undefined) {
      delete (globalThis as { indexedDB?: unknown }).indexedDB;
    } else {
      (globalThis as { indexedDB?: unknown }).indexedDB = originalIndexedDb;
    }
  }
});
