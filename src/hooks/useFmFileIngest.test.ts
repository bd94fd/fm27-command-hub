import assert from 'node:assert/strict';
import test from 'node:test';
import {
  resolveFailedFmImportFallbackModes,
  useFmFileIngest,
  type FailedFmImportState,
  type FmFileIngestOptions,
} from './useFmFileIngest.ts';
import { SAVE_IMPORT_ERROR_COPY } from '../utils/playerCopyCatalog.ts';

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
    'Unsupported file "notes.pdf". Drop a .fm save, Ctrl+P squad view (.html, .rtf, .csv), or screenshot image.',
  );
  assert.equal(captured.offline.at(-1), null);
});

test('R223: structured view export enriches FM_EXPORT badge and forwards club, date, and weekly wage metadata', async () => {
  const captured = { errors: [] as Array<string | null>, offline: [] as Array<File | null> };
  const attached: Array<{ badgeLabel: string; kind: string }> = [];
  const metaUpdates: Array<{
    clubName: string | null;
    detectedDate: string | null;
    weeklyWageTotal: number | null;
  }> = [];

  const csvContent = [
    'Name,Pos,Club,Wage p/w,Pac,Sta,Pas,Fin',
    'Alex Mercer,ST (C),KVV Zelzate,"£1,200 p/w",14,13,11,15',
    'Lukas Weber,M (C),KVV Zelzate,€52K p/a,12,15,14,10',
  ].join('\n');
  const csvFile = new File([csvContent], 'squad-view.csv', { type: 'text/csv' });

  const ingest = useFmFileIngest(
    makeOptions(captured, {
      onBulkMergePlayers: async (parsedPlayers) => {
        const { mergeParsedPlayersIntoSquad } = await import('../utils/fmFileImporter.ts');
        return mergeParsedPlayersIntoSquad([], parsedPlayers);
      },
      onApplyExportMetadata: (meta) => {
        metaUpdates.push(meta);
      },
      setAttachedFmFiles: (updater) => {
        const next = typeof updater === 'function' ? updater([]) : updater;
        for (const item of next) {
          attached.push({ badgeLabel: item.badgeLabel, kind: item.kind });
        }
      },
    }),
  );

  await ingest([csvFile]);

  assert.equal(captured.errors.filter(Boolean).length, 0);
  assert.equal(attached.length, 1);
  assert.equal(attached[0].kind, 'FM_EXPORT');
  assert.equal(attached[0].badgeLabel, 'squad-view.csv (2 players · 4/47 attrs · wages synced)');
  assert.deepEqual(metaUpdates, [
    {
      clubName: 'KVV Zelzate',
      detectedDate: null,
      weeklyWageTotal: 2200,
    },
  ]);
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

test('R214: resolveFailedFmImportFallbackModes picks contextual fallbacks by target and sync mode', () => {
  assert.deepEqual(resolveFailedFmImportFallbackModes('server', false), ['local', 'fast_sync']);
  assert.deepEqual(resolveFailedFmImportFallbackModes('server', true), ['local']);
  assert.deepEqual(resolveFailedFmImportFallbackModes('local', false), ['fast_sync']);
  assert.deepEqual(resolveFailedFmImportFallbackModes('local', true), []);
});

test('R214: server HTTP 500 or missing uploadId failure stores structured failedFmImport, maps plain copy, and triggers rollback', async () => {
  const originalFetch = globalThis.fetch;
  try {
    // 1. Simulate missing uploadId response from /api/fm27/decode-save/init
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/decode-status')) {
        return new Response(JSON.stringify({ serverDecodeAvailable: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({}), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    const captured = { errors: [] as Array<string | null>, offline: [] as Array<File | null> };
    const failedStates: Array<FailedFmImportState | null> = [];
    const rollbacks: Array<string | undefined> = [];
    const save = makeFile('Wrexham_2027.fm');

    const ingest = useFmFileIngest(
      makeOptions(captured, {
        decodeTarget: 'server',
        fastSync: false,
        setFailedFmImport: (value) => {
          failedStates.push(typeof value === 'function' ? null : value);
        },
        onRollbackInterimSave: (reason) => {
          rollbacks.push(reason);
        },
      }),
    );

    await ingest([save]);

    const finalError = captured.errors.filter((e) => e !== null).at(-1);
    const failed = failedStates.filter((s) => s !== null).at(-1);
    assert.equal(finalError, SAVE_IMPORT_ERROR_COPY.server_unreachable);
    assert.ok(failed, 'Expected structured failedFmImport state');
    assert.equal(failed?.file, save);
    assert.equal(failed?.decodeTarget, 'server');
    assert.equal(failed?.message, SAVE_IMPORT_ERROR_COPY.server_unreachable);
    assert.match(failed?.technicalDetail ?? '', /uploadId/i);
    assert.deepEqual(failed?.fallbackModes, ['local', 'fast_sync']);
    assert.deepEqual(rollbacks, ['error']);

    // 2. Simulate HTTP 500 from /api/fm27/decode-save/init
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/decode-status')) {
        return new Response(JSON.stringify({ serverDecodeAvailable: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(
        JSON.stringify({ error: 'Failed to initialize server upload (HTTP 500).' }),
        {
          status: 500,
          headers: { 'Content-Type': 'application/json' },
        },
      );
    }) as typeof fetch;

    const captured500 = { errors: [] as Array<string | null>, offline: [] as Array<File | null> };
    const failed500: Array<FailedFmImportState | null> = [];
    const rollbacks500: Array<string | undefined> = [];

    const ingest500 = useFmFileIngest(
      makeOptions(captured500, {
        decodeTarget: 'server',
        fastSync: false,
        setFailedFmImport: (value) => {
          failed500.push(typeof value === 'function' ? null : value);
        },
        onRollbackInterimSave: (reason) => {
          rollbacks500.push(reason);
        },
      }),
    );

    await ingest500([save]);
    const final500 = failed500.filter((s) => s !== null).at(-1);
    assert.ok(final500, 'Expected failedFmImport state on HTTP 500');
    assert.doesNotMatch(final500?.message ?? '', /\bHTTP\s*500\b/i);
    assert.equal(rollbacks500.at(-1), 'error');
  } finally {
    globalThis.fetch = originalFetch;
  }
});
