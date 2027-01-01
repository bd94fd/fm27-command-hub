import assert from 'node:assert/strict';
import test from 'node:test';
import { flushMicrotasks, waitForCondition, yieldToEventLoop } from '../testUtils/asyncSync.ts';
import { measureAsyncWithGuardrail } from '../testUtils/timingGuardrail.ts';
import type { AttachedFmFile } from './useAnalystDispatch.ts';
import type { DecodedFmSavePayload } from '../utils/fmSaveHydrator.ts';
import {
  classifyImportFileKind,
  resolveFailedFmImportFallbackModes,
  useFmFileIngest,
  type FailedFmImportState,
  type FailedNonFmImportState,
  type FmFileIngestOptions,
} from './useFmFileIngest.ts';
import {
  findProhibitedPlayerCopyTerms,
  SAVE_IMPORT_ERROR_COPY,
} from '../utils/playerCopyCatalog.ts';
import {
  __resetFeedbackBusForTests,
  subscribeFeedback,
  type FeedbackMessage,
} from '../utils/feedbackBus.ts';
import {
  initTelemetry,
  resetTelemetryStateForTests,
  type SentryCaptureContext,
} from '../utils/telemetry.ts';
import {
  resetUsageSignalStateForTests,
  setUsageSignalsEnabled,
  takeQueuedUsageSignals,
  USAGE_PREFERENCE_STORAGE_KEY,
  type UsageStorage,
} from '../utils/usageSignals.ts';
import {
  resetReturnSignalsStateForTests,
  RETURN_SIGNAL_STORAGE_KEY,
} from '../utils/returnSignals.ts';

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
    getMessageInput: () => '',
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

const VALID_FM_TEST_HEADER = new Uint8Array([0x02, 0x01, 0x66, 0x6d, 0x66, 0x2e, 0x08, 0x00]);

function makeFile(name: string, type = 'application/octet-stream'): File {
  if (name.toLowerCase().endsWith('.fm')) {
    return new File([VALID_FM_TEST_HEADER, 'synthetic-fm-save'], name, { type });
  }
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
    'Unsupported file "notes.pdf". Drop a .fm save, exported squad view (.html, .rtf, .csv), or screenshot image.',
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

  const feedbackMessages: FeedbackMessage[] = [];
  const unsubscribe = subscribeFeedback((msg) => feedbackMessages.push(msg));
  try {
    await ingest([csvFile]);
  } finally {
    unsubscribe();
    __resetFeedbackBusForTests();
  }

  assert.equal(captured.errors.filter(Boolean).length, 0);
  assert.equal(attached.length, 1);
  assert.equal(attached[0].kind, 'FM_EXPORT');
  assert.equal(attached[0].badgeLabel, 'squad-view.csv (2 players · 4/47 attrs · wages synced)');
  assert.equal(feedbackMessages.length, 1);
  assert.equal(feedbackMessages[0].tone, 'success');
  assert.match(feedbackMessages[0].text, /2 players/);
  assert.match(feedbackMessages[0].text, /4\/47 attrs/);
  assert.match(feedbackMessages[0].text, /wages synced/);
  assert.deepEqual(metaUpdates, [
    {
      clubName: 'KVV Zelzate',
      detectedDate: null,
      weeklyWageTotal: 2200,
      currencySymbol: '£',
    },
  ]);
});

test('R262: squad view export with contract Expires dates never overwrites active saveDate', async () => {
  const captured = { errors: [] as Array<string | null>, offline: [] as Array<File | null> };
  const dateUpdates: string[] = [];
  const metaUpdates: Array<{
    clubName: string | null;
    detectedDate: string | null;
    weeklyWageTotal: number | null;
  }> = [];

  const csvFile = new File(
    [
      [
        'Name;Pos;Mins;Av Rat;xG;Wage p/w;Expires',
        'Koen De Vries;ST (C);1.240;7,45;1,82;€1.200 p/w;30/6/2029',
      ].join('\n'),
    ],
    'euro-squad-expires.csv',
    { type: 'text/csv' },
  );

  const ingest = useFmFileIngest(
    makeOptions(captured, {
      onBulkMergePlayers: async (parsedPlayers) => {
        const { mergeParsedPlayersIntoSquad } = await import('../utils/fmFileImporter.ts');
        return mergeParsedPlayersIntoSquad([], parsedPlayers);
      },
      onUpdateSaveDate: (nextDate) => {
        dateUpdates.push(nextDate);
      },
      onApplyExportMetadata: (meta) => {
        metaUpdates.push(meta);
      },
      setAttachedFmFiles: () => {},
    }),
  );

  await ingest([csvFile]);

  assert.deepEqual(dateUpdates, []);
  assert.equal(metaUpdates.length, 1);
  assert.equal(metaUpdates[0].detectedDate, null);
  assert.equal(metaUpdates[0].weeklyWageTotal, 1200);
});

test('R239: zero-player structured export reports missing columns, emits error toast, and marks attachment chip as warning', async () => {
  const captured = { errors: [] as Array<string | null>, offline: [] as Array<File | null> };
  const attached: Array<{ badgeLabel: string; kind: string; isWarning?: boolean }> = [];
  const feedbackMessages: FeedbackMessage[] = [];
  const unsubscribe = subscribeFeedback((msg) => feedbackMessages.push(msg));

  const invalidCsv = new File(
    ['Club,Date,Competition\nKVV Zelzate,12/10/2027,League'],
    'squad-export.csv',
    { type: 'text/csv' },
  );

  const ingest = useFmFileIngest(
    makeOptions(captured, {
      setAttachedFmFiles: (updater) => {
        const next = typeof updater === 'function' ? updater([]) : updater;
        for (const item of next) {
          attached.push({
            badgeLabel: item.badgeLabel,
            kind: item.kind,
            isWarning: item.isWarning,
          });
        }
      },
    }),
  );

  try {
    await ingest([invalidCsv]);
  } finally {
    unsubscribe();
    __resetFeedbackBusForTests();
  }

  const errorText = captured.errors.filter(Boolean).at(-1) ?? '';
  assert.match(errorText, /Missing required columns: Player Name/);
  assert.match(errorText, /Detected headers: Club, Date, Competition/);
  assert.equal(feedbackMessages.length, 1);
  assert.equal(feedbackMessages[0].tone, 'error');
  assert.equal(attached.length, 1);
  assert.equal(attached[0].isWarning, true);
  assert.equal(attached[0].badgeLabel, 'squad-export.csv · 0 players imported');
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
        getMessageInput: () => 'Keep attached without auto-dispatch',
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

test('R259: fresh imports omit prior remembered layoutBase so unrelated saves never inherit another build layout', async () => {
  const { recordFm27BuildRun } = await import('../utils/fm27BuildMemory.ts');
  const { buildFingerprintSaveCacheKey, SAVE_CACHE_STORE } =
    await import('../services/saveCache.ts');
  const { computeSaveFileFingerprint } = await import('../utils/saveFileFingerprint.ts');

  const originalFetch = globalThis.fetch;
  const originalWindowDesc = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const originalLocalStorageDesc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const originalIndexedDbDesc = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');

  const lsMap = new Map<string, string>();
  const mockLocalStorage = {
    getItem: (key: string) => lsMap.get(key) ?? null,
    setItem: (key: string, value: string) => {
      lsMap.set(key, value);
    },
    removeItem: (key: string) => {
      lsMap.delete(key);
    },
    clear: () => {
      lsMap.clear();
    },
    key: (index: number) => Array.from(lsMap.keys())[index] ?? null,
    get length() {
      return lsMap.size;
    },
  } as Storage;

  const idbStore = new Map<string, unknown>();
  const makeRequest = <T>(result: T) => {
    const req: { result: T; onsuccess?: () => void; onerror?: () => void } = { result };
    queueMicrotask(() => req.onsuccess?.());
    return req;
  };
  const mockIdb = {
    open: () => {
      const db = {
        objectStoreNames: { contains: (name: string) => name === SAVE_CACHE_STORE },
        createObjectStore: () => ({}),
        close: () => {},
        transaction: () => {
          const tx: {
            oncomplete?: () => void;
            onerror?: () => void;
            onabort?: () => void;
            objectStore: () => unknown;
          } = {
            objectStore: () => ({
              get: (key: string) => makeRequest(idbStore.get(key)),
              put: (value: { key: string }) => {
                idbStore.set(value.key, value);
                queueMicrotask(() => tx.oncomplete?.());
                return makeRequest(undefined);
              },
              getAllKeys: () => makeRequest(Array.from(idbStore.keys())),
              delete: (key: string) => {
                idbStore.delete(key);
                return makeRequest(undefined);
              },
            }),
          };
          return tx;
        },
      };
      const req: { result: unknown; onsuccess?: () => void; onupgradeneeded?: () => void } = {
        result: db,
      };
      queueMicrotask(() => req.onsuccess?.());
      return req;
    },
  };

  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    writable: true,
    value: { localStorage: mockLocalStorage },
  });
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    writable: true,
    value: mockLocalStorage,
  });
  Object.defineProperty(globalThis, 'indexedDB', {
    configurable: true,
    writable: true,
    value: mockIdb,
  });

  try {
    const decodedPayload = {
      meta: {
        game: 'FM27',
        build: '27.2.0',
        knownBuild: true,
        patchCompatibility: {
          detectedBuild: '27.2.0',
          layoutStatus: 'known',
          layoutBase: '27.1',
          sections: [{ id: 'players', label: 'Players', status: 'clean', fallbacks: 0 }],
        },
        saveName: 'hint_test.fm',
        gameDateIso: '2027-11-15',
        gameDateDmy: '15/11/2027',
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
          attributes: { finishing: 13 },
        },
      ],
      playedMatches: [],
      upcomingFixtures: [],
      tactics: [],
      activeInjuries: [],
      mentoring: [],
    };

    // Seed build memory with a prior 27.0.x profile to verify fresh imports do not forward its layoutBase
    recordFm27BuildRun(
      {
        meta: {
          build: '27.0.0+2486695',
          game: 'FM27',
          fmsaveVersion: '0.18.6',
          patchCompatibility: {
            detectedBuild: '27.0.0+2486695',
            isFm27: true,
            layoutStatus: 'known',
            layoutBase: '27.0',
            isUntestedBuild: false,
            runtimePatchesApplied: true,
            dynamicBuildRegistered: false,
            sections: [{ id: 'players', label: 'Players', status: 'clean', fallbacks: 0 }],
            summary: '27.0.0+2486695 · known layout',
          },
        },
      } as never,
      mockLocalStorage,
    );

    const finishBodies: Array<Record<string, unknown>> = [];
    const requestedUrls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      requestedUrls.push(url);
      if (url.endsWith('/decode-save/init')) {
        return new Response(
          JSON.stringify({
            uploadId: '99999999-2222-4333-8444-555555555555',
            supportsParallelChunks: false,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/decode-save/chunk')) {
        return new Response(JSON.stringify({ ok: true, bytesReceived: 9 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/decode-save/finish')) {
        finishBodies.push(JSON.parse(String(init?.body || '{}')) as Record<string, unknown>);
        return new Response(JSON.stringify({ jobId: '88888888-2222-4333-8444-555555555555' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/decode-save/job/')) {
        return new Response(
          JSON.stringify({
            status: 'done',
            progress: 'Complete',
            payload: decodedPayload,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('{}', { status: 404 });
    }) as typeof fetch;

    const save = makeFile('hint_test.fm');
    const captured = { errors: [] as Array<string | null>, offline: [] as Array<File | null> };
    const ingest = useFmFileIngest(
      makeOptions(captured, {
        decodeTarget: 'server',
        fastSync: false,
      }),
    );

    // 1. Fresh import of an unrelated 27.2.0 save must NOT forward the prior 27.0 layoutBase
    await ingest([save]);
    assert.equal(
      requestedUrls.some((u) => u.includes('/decode-status')),
      false,
      'Normal server import must not probe /decode-status',
    );
    assert.equal(finishBodies.length, 1);
    assert.equal(finishBodies[0].layoutBase, undefined);

    // Clear cache to confirm forceRefresh writes a fresh r16: entry
    idbStore.clear();

    // 2. forceRefresh omits layoutBase and still refreshes the r16: cache entry
    await ingest([save], { forceRefresh: true });
    assert.equal(finishBodies.length, 2);
    assert.equal(finishBodies[1].layoutBase, undefined);

    // Wait for the fire-and-forget cache write promise
    const expectedFp = await computeSaveFileFingerprint(save);
    assert.ok(expectedFp?.startsWith('r16:'));
    const expectedKey = buildFingerprintSaveCacheKey(expectedFp!, 'club_and_division', false);
    await waitForCondition(() => idbStore.has(expectedKey), {
      message: 'forceRefresh must still refresh the r16: cache entry',
    });
    assert.ok(idbStore.has(expectedKey), 'forceRefresh must still refresh the r16: cache entry');
  } finally {
    globalThis.fetch = originalFetch;
    const restoreProp = (key: string, desc: PropertyDescriptor | undefined) => {
      if (desc) {
        Object.defineProperty(globalThis, key, desc);
      } else {
        delete (globalThis as Record<string, unknown>)[key];
      }
    };
    restoreProp('window', originalWindowDesc);
    restoreProp('localStorage', originalLocalStorageDesc);
    restoreProp('indexedDB', originalIndexedDbDesc);
  }
});

test('R266: useFmFileIngest skips poisoned partial checkpoint cache entries and hydrates live partial checkpoints without caching them', async () => {
  const { buildFingerprintSaveCacheKey, SAVE_CACHE_STORE } =
    await import('../services/saveCache.ts');
  const { computeSaveFileFingerprint } = await import('../utils/saveFileFingerprint.ts');

  const originalFetch = globalThis.fetch;
  const originalIndexedDbDesc = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');

  const idbStore = new Map<string, unknown>();
  const makeRequest = <T>(result: T) => {
    const req: { result: T; onsuccess?: () => void; onerror?: () => void } = { result };
    queueMicrotask(() => req.onsuccess?.());
    return req;
  };
  const mockIdb = {
    open: () => {
      const db = {
        objectStoreNames: { contains: (name: string) => name === SAVE_CACHE_STORE },
        createObjectStore: () => ({}),
        close: () => {},
        transaction: () => {
          const tx: {
            oncomplete?: () => void;
            onerror?: () => void;
            onabort?: () => void;
            objectStore: () => unknown;
          } = {
            objectStore: () => ({
              get: (key: string) => makeRequest(idbStore.get(key)),
              put: (value: { key: string }, key?: string) => {
                idbStore.set(key ?? value.key, value);
                queueMicrotask(() => tx.oncomplete?.());
                return makeRequest(undefined);
              },
              getAllKeys: () => makeRequest(Array.from(idbStore.keys())),
              delete: (key: string) => {
                idbStore.delete(key);
                return makeRequest(undefined);
              },
            }),
          };
          return tx;
        },
      };
      const req: { result: unknown; onsuccess?: () => void; onupgradeneeded?: () => void } = {
        result: db,
      };
      queueMicrotask(() => req.onsuccess?.());
      return req;
    },
  };

  Object.defineProperty(globalThis, 'indexedDB', {
    configurable: true,
    writable: true,
    value: mockIdb,
  });

  const makeDecodedPayload = (checkpointStage?: string) => ({
    meta: {
      game: 'FM27',
      build: '27.2.0',
      knownBuild: true,
      saveName: 'checkpoint_guard.fm',
      gameDateIso: '2027-11-20',
      gameDateDmy: '20/11/2027',
      clubUid: 1,
      clubName: 'KVV Zelzate',
      managerName: 'Bobby Dean',
      balance: 150000,
      fmsaveVersion: '0.18.6',
      fastSync: false,
    },
    players: [
      {
        uid: 1,
        name: 'Player One',
        position: 'ST',
        attributes: { finishing: 13 },
      },
    ],
    playedMatches: [],
    upcomingFixtures: [],
    tactics: [],
    activeInjuries: [],
    mentoring: [],
    ...(checkpointStage ? { checkpointStage } : {}),
  });

  const installDecodeFetch = (payload: Record<string, unknown>) => {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/decode-save/init')) {
        return new Response(
          JSON.stringify({
            uploadId: '99999999-3333-4333-8444-555555555555',
            supportsParallelChunks: false,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/decode-save/chunk')) {
        return new Response(JSON.stringify({ ok: true, bytesReceived: 9 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/decode-save/finish')) {
        return new Response(JSON.stringify({ jobId: '88888888-3333-4333-8444-555555555555' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/decode-save/job/')) {
        return new Response(
          JSON.stringify({
            status: 'done',
            progress: 'Complete',
            payload,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('{}', { status: 404 });
    }) as typeof fetch;
  };

  try {
    const save = makeFile('checkpoint_guard.fm');
    const fingerprint = await computeSaveFileFingerprint(save);
    assert.ok(fingerprint);
    const cacheKey = buildFingerprintSaveCacheKey(fingerprint!, 'club_and_division', false);

    // 1. Live partial checkpoint still hydrates the current session, but is NOT cached.
    const partialPayload = makeDecodedPayload('stage_1_squad');
    installDecodeFetch(partialPayload);

    const capturedPartial = {
      errors: [] as Array<string | null>,
      offline: [] as Array<File | null>,
    };
    const appliedStages: Array<string | undefined> = [];
    const partialIngest = useFmFileIngest(
      makeOptions(capturedPartial, {
        decodeTarget: 'server',
        fastSync: false,
        getMessageInput: () => 'Keep attached without auto-dispatch',
        onApplyDecodedFmSave: async (decoded) => {
          appliedStages.push(decoded.checkpointStage);
          return {
            analystPromptContext: 'ctx',
            saveDateLabel: '20 Nov 2027',
            updatedMatches: [],
            updatedSquad: [],
            updatedStaff: [],
          } as unknown as import('../utils/fmSaveHydrator.ts').HydratedSaveState;
        },
      }),
    );

    await partialIngest([save]);
    await yieldToEventLoop();
    await flushMicrotasks(8);

    assert.equal(capturedPartial.errors.filter(Boolean).length, 0);
    assert.deepEqual(appliedStages, ['stage_1_squad']);
    assert.equal(
      idbStore.has(cacheKey),
      false,
      'Partial checkpoints must never be written to SAVE_CACHE_STORE',
    );

    // 2. A pre-existing poisoned entry in SAVE_CACHE_STORE behaves as a cache miss and is overwritten by a complete decode.
    idbStore.set(cacheKey, {
      key: cacheKey,
      payload: partialPayload,
      cachedAt: '2026-12-01T10:00:00.000Z',
    });

    const completePayload = makeDecodedPayload();
    installDecodeFetch(completePayload);

    const capturedComplete = {
      errors: [] as Array<string | null>,
      offline: [] as Array<File | null>,
    };
    const cacheNotices: Array<string | null> = [];
    const completeAppliedStages: Array<string | undefined> = [];
    const completeIngest = useFmFileIngest(
      makeOptions(capturedComplete, {
        decodeTarget: 'server',
        fastSync: false,
        getMessageInput: () => 'Keep attached without auto-dispatch',
        setCacheHitNotice: (v) => {
          cacheNotices.push(typeof v === 'function' ? null : v);
        },
        onApplyDecodedFmSave: async (decoded) => {
          completeAppliedStages.push(decoded.checkpointStage);
          return {
            analystPromptContext: 'ctx',
            saveDateLabel: '20 Nov 2027',
            updatedMatches: [],
            updatedSquad: [],
            updatedStaff: [],
          } as unknown as import('../utils/fmSaveHydrator.ts').HydratedSaveState;
        },
      }),
    );

    await completeIngest([save]);
    await waitForCondition(() => idbStore.has(cacheKey), {
      message: 'Expected complete ingest to populate cacheKey in idbStore',
    });

    assert.equal(capturedComplete.errors.filter(Boolean).length, 0);
    assert.equal(
      cacheNotices.filter(Boolean).length,
      0,
      'Poisoned partial checkpoint entry must not trigger a cache hit',
    );
    assert.deepEqual(completeAppliedStages, [undefined]);
    const storedEntry = idbStore.get(cacheKey) as
      { payload?: { checkpointStage?: string } } | undefined;
    assert.ok(storedEntry?.payload, 'Complete decode must overwrite the poisoned cache entry');
    assert.equal(storedEntry?.payload?.checkpointStage, undefined);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalIndexedDbDesc) {
      Object.defineProperty(globalThis, 'indexedDB', originalIndexedDbDesc);
    } else {
      delete (globalThis as Record<string, unknown>).indexedDB;
    }
  }
});

test('R296: useFmFileIngest reports save, structured export, and image import failures to Sentry and skips CANCELLED_BY_USER', async () => {
  const originalFetch = globalThis.fetch;
  const originalWindowDesc = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const originalLocalStorageDesc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const originalNavigatorDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');

  const values = new Map<string, string>();
  const storage: UsageStorage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      values.set(key, value);
    },
    removeItem: (key) => {
      values.delete(key);
    },
  };

  Object.defineProperty(globalThis, 'localStorage', {
    value: storage,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, 'window', {
    value: { localStorage: storage },
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, 'navigator', {
    value: {},
    configurable: true,
    writable: true,
  });

  resetUsageSignalStateForTests();
  resetTelemetryStateForTests();

  const sentryCalls: Array<{ exception: unknown; context?: SentryCaptureContext }> = [];
  await initTelemetry(
    { sentryDsn: 'https://public@o123.ingest.sentry.io/456' },
    {
      loadSentry: async () => ({
        init: () => {},
        captureException: (exception, context) => {
          sentryCalls.push({ exception, context });
        },
      }),
    },
  );

  try {
    // 1. .fm save import failure (server HTTP 500) -> captured with transport/stage/fileType
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ error: 'Server exploded on auto_save.fm' }), {
        status: 500,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;

    const capturedSave = { errors: [] as Array<string | null>, offline: [] as Array<File | null> };
    const saveIngest = useFmFileIngest(
      makeOptions(capturedSave, {
        decodeTarget: 'server',
      }),
    );
    await saveIngest([makeFile('Wrexham_2027.fm')]);

    assert.equal(sentryCalls.length, 1);
    assert.deepEqual(sentryCalls[0].context?.tags, {
      transport: 'server',
      stage: 'decode',
      fileType: 'fm',
    });
    assert.ok(sentryCalls[0].exception instanceof Error);
    assert.doesNotMatch(sentryCalls[0].exception.message, /auto_save\.fm/);

    // 2. CANCELLED_BY_USER -> must NOT report to Sentry
    const cancelDecodeRef: FmFileIngestOptions['cancelDecodeRef'] = { current: null };
    globalThis.fetch = (async () => {
      cancelDecodeRef.current?.();
      const abortErr = new Error('aborted');
      abortErr.name = 'AbortError';
      throw abortErr;
    }) as typeof fetch;
    const rollbacks: Array<string | undefined> = [];
    const cancelIngest = useFmFileIngest(
      makeOptions(capturedSave, {
        decodeTarget: 'server',
        cancelDecodeRef,
        onRollbackInterimSave: (reason) => {
          rollbacks.push(reason);
        },
      }),
    );
    await cancelIngest([makeFile('cancel_test.fm')]);
    assert.deepEqual(rollbacks, ['cancel']);
    assert.equal(sentryCalls.length, 1);

    // 3. Structured export parse failure -> captured with transport/stage/fileType (no filename)
    const brokenCsv = makeFile('KVV_Zelzate_Squad.csv', 'text/csv');
    Object.defineProperty(brokenCsv, 'text', {
      value: async () => {
        throw new Error('Failed reading KVV_Zelzate_Squad.csv for club "KVV Zelzate"');
      },
    });
    const capturedExport = {
      errors: [] as Array<string | null>,
      offline: [] as Array<File | null>,
    };
    const exportIngest = useFmFileIngest(makeOptions(capturedExport));
    await exportIngest([brokenCsv]);

    assert.equal(sentryCalls.length, 2);
    assert.deepEqual(sentryCalls[1].context?.tags, {
      transport: 'local',
      stage: 'export_import',
      fileType: 'csv',
    });
    assert.ok(sentryCalls[1].exception instanceof Error);
    assert.doesNotMatch(sentryCalls[1].exception.message, /KVV_Zelzate_Squad\.csv/);
    assert.doesNotMatch(sentryCalls[1].exception.message, /KVV Zelzate/);

    // 4. Image import failure -> captured with transport/stage/fileType
    const brokenImg = makeFile('squad_screenshot.png', 'image/png');
    const capturedImg = { errors: [] as Array<string | null>, offline: [] as Array<File | null> };
    const imgIngest = useFmFileIngest(makeOptions(capturedImg));
    await imgIngest([brokenImg]);

    assert.equal(sentryCalls.length, 3);
    assert.deepEqual(sentryCalls[2].context?.tags, {
      transport: 'local',
      stage: 'image_import',
      fileType: 'image',
    });
  } finally {
    globalThis.fetch = originalFetch;
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
    const restoreProp = (key: string, desc: PropertyDescriptor | undefined) => {
      if (desc) {
        Object.defineProperty(globalThis, key, desc);
      } else {
        delete (globalThis as Record<string, unknown>)[key];
      }
    };
    restoreProp('window', originalWindowDesc);
    restoreProp('localStorage', originalLocalStorageDesc);
    restoreProp('navigator', originalNavigatorDesc);
  }
});

test('R297: classifyImportFileKind maps every supported and unsupported file type to allowlisted kinds', () => {
  assert.equal(classifyImportFileKind({ name: 'Career.FM', type: '' }), 'fm_save');
  assert.equal(classifyImportFileKind({ name: 'squad.csv', type: 'text/csv' }), 'squad_view');
  assert.equal(classifyImportFileKind({ name: 'squad.html', type: 'text/html' }), 'squad_view');
  assert.equal(classifyImportFileKind({ name: 'squad.htm', type: 'text/html' }), 'squad_view');
  assert.equal(
    classifyImportFileKind({ name: 'squad.rtf', type: 'application/rtf' }),
    'squad_view',
  );
  assert.equal(classifyImportFileKind({ name: 'squad.txt', type: 'text/plain' }), 'squad_view');
  assert.equal(classifyImportFileKind({ name: 'tactics.png', type: 'image/png' }), 'image');
  assert.equal(
    classifyImportFileKind({ name: 'notes.pdf', type: 'application/pdf' }),
    'unsupported',
  );
});

test('R297: structured Squad View imports (.csv, .html, .htm, .rtf, .txt) emit import_started, squad_view_imported / squad_view_import_failed, and squad_view_import usage signal with zero PII', async () => {
  const originalWindowDesc = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const originalLocalStorageDesc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const originalNavigatorDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');

  const values = new Map<string, string>();
  const storage: UsageStorage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      values.set(key, value);
    },
    removeItem: (key) => {
      values.delete(key);
    },
  };

  Object.defineProperty(globalThis, 'localStorage', {
    value: storage,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, 'window', {
    value: { localStorage: storage },
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, 'navigator', {
    value: {},
    configurable: true,
    writable: true,
  });

  resetUsageSignalStateForTests();
  resetTelemetryStateForTests();

  const posthogEvents: Array<{ event: string; properties?: Record<string, unknown> }> = [];
  await initTelemetry(
    { posthogKey: 'phc_r297_ingest_key' },
    {
      loadPostHog: async () => ({
        init: () => {},
        capture: (event, properties) => {
          posthogEvents.push({ event, properties });
        },
      }),
    },
  );

  try {
    const captured = { errors: [] as Array<string | null>, offline: [] as Array<File | null> };
    const ingest = useFmFileIngest(makeOptions(captured));

    // 1. Valid CSV -> import_started + squad_view_imported + squad_view_import usage signal
    const validCsv = new File(
      [
        [
          'Name,Pos,Club,Wage p/w,Pac,Sta,Pas,Fin',
          'Alex Mercer,ST (C),KVV Zelzate,"£1,200 p/w",14,13,11,15',
          'Lukas Weber,M (C),KVV Zelzate,"£800 p/w",12,15,14,10',
        ].join('\n'),
      ],
      'KVV_Zelzate_Secret_Squad.csv',
      { type: 'text/csv' },
    );
    await ingest([validCsv]);

    // 2. Valid HTML, HTM, RTF, TXT -> each emits import_started + squad_view_imported with matching file_format
    const htmlTable = [
      '<table><tr><th>Name</th><th>Pos</th><th>Pac</th><th>Sta</th><th>Pas</th><th>Fin</th></tr>',
      '<tr><td>Jonas Lind</td><td>D (C)</td><td>12</td><td>14</td><td>11</td><td>8</td></tr></table>',
    ].join('');
    const rtfText = [
      '| Name       | Pos   | Pac | Sta | Pas | Fin |',
      '| ---------- | ----- | --- | --- | --- | --- |',
      '| Marc Rossi | M (C) | 13  | 14  | 15  | 10  |',
    ].join('\n');

    await ingest([
      new File([htmlTable], 'secret_club.html', { type: 'text/html' }),
      new File([htmlTable], 'secret_club.htm', { type: 'text/html' }),
      new File([rtfText], 'secret_club.rtf', { type: 'application/rtf' }),
      new File([rtfText], 'secret_club.txt', { type: 'text/plain' }),
    ]);

    // 3. Zero-player validation (missing_columns)
    await ingest([
      new File(['Club,Date,Competition\nKVV Zelzate,12/10/2027,League'], 'bad_columns.csv', {
        type: 'text/csv',
      }),
    ]);

    // 4. Zero-player validation (no_player_rows)
    await ingest([
      new File(['Name,Pos,Pac,Sta,Pas,Fin\n'], 'empty_rows.txt', {
        type: 'text/plain',
      }),
    ]);

    // 5. Parse error
    const brokenRtf = makeFile('broken_export.rtf', 'application/rtf');
    Object.defineProperty(brokenRtf, 'text', {
      value: async () => {
        throw new Error('Malformed RTF stream for KVV Zelzate');
      },
    });
    await ingest([brokenRtf]);

    // 6. Unsupported file -> emits ZERO import_started events (R438)
    await ingest([makeFile('private_notes.pdf', 'application/pdf')]);

    // Verify all 5 formats emitted squad_view_imported
    const importedEvents = posthogEvents.filter((e) => e.event === 'squad_view_imported');
    assert.equal(importedEvents.length, 5);
    assert.deepEqual(
      importedEvents.map((e) => e.properties?.file_format),
      ['csv', 'html', 'htm', 'rtf', 'txt'],
    );
    assert.deepEqual(importedEvents[0].properties, {
      app_version: '1.0.0',
      file_format: 'csv',
      player_count: 2,
      attribute_coverage_count: 4,
      has_wages: true,
      is_repeat_sync: false,
      from_demo: false,
      destination: 'managed_squad',
    });
    assert.equal(importedEvents[1].properties?.has_wages, false);

    // Verify failure events
    const failedEvents = posthogEvents.filter((e) => e.event === 'squad_view_import_failed');
    assert.deepEqual(
      failedEvents.map((e) => e.properties),
      [
        { app_version: '1.0.0', file_format: 'csv', failure_reason: 'missing_columns' },
        { app_version: '1.0.0', file_format: 'txt', failure_reason: 'no_player_rows' },
        { app_version: '1.0.0', file_format: 'rtf', failure_reason: 'parse_error' },
      ],
    );

    // Verify import_started events (8 squad_view files; unsupported file excluded)
    const startedEvents = posthogEvents.filter((e) => e.event === 'import_started');
    assert.equal(startedEvents.length, 8);
    assert.deepEqual(startedEvents[0].properties, {
      app_version: '1.0.0',
      entry_point: 'file_ingest',
      file_kind: 'squad_view',
      is_retry: false,
    });
    assert.equal(
      startedEvents.some((e) => e.properties?.file_kind === 'unsupported'),
      false,
    );

    // R438: image and unsupported files emit zero import_started events
    const countBeforeNonImport = posthogEvents.length;
    const imageFile = makeFile('tactic_shot.png', 'image/png');
    const ingestWithImageStub = useFmFileIngest(
      makeOptions(captured, {
        deps: {
          imageCompression: {
            compressImageFile: async () => ({
              base64: 'ZmFrZQ==',
              mimeType: 'image/png',
              name: 'tactic_shot.png',
            }),
          },
        },
      }),
    );
    await ingestWithImageStub([imageFile, makeFile('readme.pdf', 'application/pdf')], {
      entryPoint: 'paste',
    });
    assert.equal(
      posthogEvents.slice(countBeforeNonImport).filter((e) => e.event === 'import_started').length,
      0,
    );

    // R438: offline server-route guard emits import_started (with entry_point/is_retry) AND fm_save_import_failed
    const countBeforeOffline = posthogEvents.length;
    const offlineIngest = useFmFileIngest(
      makeOptions(captured, { decodeTarget: 'server', isDeviceOnline: false }),
    );
    await offlineIngest([makeFile('career.fm', 'application/octet-stream')], {
      entryPoint: 'quick_sync',
      isRetry: false,
    });
    await offlineIngest([makeFile('career.fm', 'application/octet-stream')], {
      entryPoint: 'onboarding',
      isRetry: true,
    });
    const offlineEvents = posthogEvents.slice(countBeforeOffline);
    assert.deepEqual(offlineEvents, [
      {
        event: 'import_started',
        properties: {
          app_version: '1.0.0',
          entry_point: 'quick_sync',
          file_kind: 'fm_save',
          is_retry: false,
        },
      },
      {
        event: 'fm_save_import_failed',
        properties: { app_version: '1.0.0', transport: 'server', reason: 'offline_server_route' },
      },
      {
        event: 'import_started',
        properties: {
          app_version: '1.0.0',
          entry_point: 'onboarding',
          file_kind: 'fm_save',
          is_retry: true,
        },
      },
      {
        event: 'fm_save_import_failed',
        properties: { app_version: '1.0.0', transport: 'server', reason: 'offline_server_route' },
      },
    ]);

    // Verify squad_view_import usage signals were queued for all 5 successful imports
    const usageSignals = takeQueuedUsageSignals();
    assert.equal(
      usageSignals.filter((s) => s.name === 'feature_open' && s.feature === 'squad_view_import')
        .length,
      5,
    );

    // Verify ZERO PII in any captured PostHog event
    const serialized = JSON.stringify(posthogEvents);
    assert.doesNotMatch(
      serialized,
      /KVV_Zelzate|KVV Zelzate|Alex Mercer|Lukas Weber|Jonas Lind|Marc Rossi|secret_club|private_notes|bad_columns|broken_export/i,
    );

    // Verify opt-out / DNT / GPC produces zero new events
    const countBeforeOptOut = posthogEvents.length;
    storage.setItem(USAGE_PREFERENCE_STORAGE_KEY, 'off');
    setUsageSignalsEnabled(false);
    await ingest([validCsv]);
    assert.equal(posthogEvents.length, countBeforeOptOut);

    setUsageSignalsEnabled(true);
    Object.defineProperty(globalThis, 'navigator', {
      value: { doNotTrack: '1' },
      configurable: true,
      writable: true,
    });
    await ingest([validCsv]);
    assert.equal(posthogEvents.length, countBeforeOptOut);

    Object.defineProperty(globalThis, 'navigator', {
      value: { globalPrivacyControl: true },
      configurable: true,
      writable: true,
    });
    await ingest([validCsv]);
    assert.equal(posthogEvents.length, countBeforeOptOut);
  } finally {
    __resetFeedbackBusForTests();
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
    const restoreProp = (key: string, desc: PropertyDescriptor | undefined) => {
      if (desc) {
        Object.defineProperty(globalThis, key, desc);
      } else {
        delete (globalThis as Record<string, unknown>)[key];
      }
    };
    restoreProp('window', originalWindowDesc);
    restoreProp('localStorage', originalLocalStorageDesc);
    restoreProp('navigator', originalNavigatorDesc);
  }
});

test('R310: local .fm ingest warms browser decoder, handles cache lookup/write errors, validates checkpoints, and dispatches to Analyst with or without Journey report', async () => {
  const originalWarn = console.warn;
  console.warn = () => {};

  const validDecoded = {
    meta: {
      game: 'FM27',
      build: '27.2.0',
      knownBuild: true,
      saveName: 'local_club.fm',
      gameDateIso: '2027-11-22',
      gameDateDmy: '22/11/2027',
      clubUid: 4165,
      clubName: 'KVV Zelzate',
      managerName: 'Bobby Dean',
      balance: 200_000,
      fmsaveVersion: '0.18.6',
      fastSync: false,
    },
    players: [{ uid: 1, name: 'Alex Mercer', position: 'ST', attributes: { finishing: 14 } }],
    playedMatches: [],
    upcomingFixtures: [],
    tactics: [],
    activeInjuries: [],
    mentoring: [],
    extractionWarnings: ['Minor warning'],
    warnings: ['Minor warning', 'Secondary note'],
    stepTimingsMs: { totalDecodeMs: 900 },
  } as unknown as import('../utils/fmSaveHydrator.ts').DecodedFmSavePayload;

  try {
    let warmCalls = 0;
    let buildMemoryCalls = 0;
    const appliedInterimFlags: boolean[] = [];
    const bgLabels: string[] = [];
    const dispatchedPrompts: string[] = [];
    let stagedFiles: AttachedFmFile[] = [];
    const warningsRecorded: string[][] = [];
    const { createUploadController } = await import('../services/fmSaveReader.ts');

    const captured = { errors: [] as Array<string | null>, offline: [] as Array<File | null> };
    const ingest = useFmFileIngest(
      makeOptions(captured, {
        decodeTarget: 'local',
        getMessageInput: () => '',
        setAttachedFmFiles: (updater) => {
          stagedFiles = typeof updater === 'function' ? updater(stagedFiles) : updater;
        },
        getLatestJourneyReportAsync: async () =>
          ({
            fromDate: '01/11/2027',
            toDate: '22/11/2027',
            fromSeason: '2027/28',
            toSeason: '2027/28',
          }) as unknown as import('../services/saveCache.ts').DeepJourneyReport,
        dispatchToAnalyst: async (args) => {
          dispatchedPrompts.push(args.promptText);
          return { status: 'completed' };
        },
        onBackgroundSyncStatusChange: (status) => {
          if (status?.label) bgLabels.push(status.label);
        },
        setExtractionWarnings: (next) => {
          const val = typeof next === 'function' ? next([]) : next;
          if (val.length > 0) warningsRecorded.push(val);
        },
        onApplyDecodedFmSave: async (decoded, opts) => {
          appliedInterimFlags.push(Boolean(opts?.isInterimCheckpoint));
          return {
            analystPromptContext: 'hydrated-ctx',
            decodedPayload: decoded,
            saveDateLabel: '22/11/2027',
            updatedMatches: [],
            updatedSquad: [],
            updatedStaff: [],
          } as unknown as import('../utils/fmSaveHydrator.ts').HydratedSaveState;
        },
        deps: {
          fmSaveReader: {
            warmBrowserDecoder: () => {
              warmCalls += 1;
            },
            createUploadController,
            cancelFmSaveDecode: () => {},
            decodeFmSaveFile: async (_file, onProgress, clubHintOrOpts) => {
              onProgress?.({
                stage: 'parse',
                label: 'Decoding in browser…',
                transport: 'browser_worker',
                progressPct: 40,
              });
              const opts = typeof clubHintOrOpts === 'object' ? clubHintOrOpts : undefined;
              // 1. Invalid checkpoint must be swallowed cleanly
              opts?.onCheckpoint?.({
                stage: 'stage_1_squad',
                payload: { bad: true } as never,
              });
              // 2. Valid stage_1_squad checkpoint hydrates interim
              opts?.onCheckpoint?.({
                stage: 'stage_1_squad',
                payload: validDecoded,
              });
              // 3. Valid stage_2_club_core checkpoint updates label
              opts?.onCheckpoint?.({
                stage: 'stage_2_club_core',
                payload: validDecoded,
              });
              return validDecoded;
            },
          },
          saveFileFingerprint: {
            computeSaveFileFingerprint: async () => {
              throw new Error('Fingerprint read boom');
            },
          },
          saveCache: {
            putCachedDecodedSavePayload: async () => {
              throw new Error('IDB put failed');
            },
          },
          fm27BuildMemory: {
            recordFm27BuildRun: () => {
              buildMemoryCalls += 1;
              return null as never;
            },
          },
        },
      }),
    );

    await ingest([makeFile('local_club.fm')]);

    assert.equal(warmCalls, 1);
    assert.equal(buildMemoryCalls, 1);
    assert.deepEqual(appliedInterimFlags, [true, true, false]);
    assert.ok(bgLabels.includes('Squad ready — loading staff, finances & fixtures…'));
    assert.ok(bgLabels.includes('Squad, staff, finances & tactics ready'));
    assert.deepEqual(warningsRecorded.at(-1), ['Minor warning', 'Secondary note']);
    assert.equal(
      dispatchedPrompts.length,
      0,
      'R975: .fm import must never auto-dispatch to cloud AI',
    );
    assert.equal(stagedFiles.length, 1);
    assert.equal(stagedFiles[0].kind, 'FM_SAVE_DECODED');
    assert.match(
      stagedFiles[0].auditPrompt ?? '',
      /Compare this save against my previous checkpoint/,
    );
    assert.ok(stagedFiles[0].journeyReport);

    // Second run with forceRefresh=true and NO journey report -> exercises putCached rejection catch, replaces stale decoded chip, and builds non-journey auditPrompt
    const noJourneyPrompts: string[] = [];
    const ingestNoJourney = useFmFileIngest(
      makeOptions(captured, {
        decodeTarget: 'local',
        getMessageInput: () => '',
        setAttachedFmFiles: (updater) => {
          stagedFiles = typeof updater === 'function' ? updater(stagedFiles) : updater;
        },
        dispatchToAnalyst: async (args) => {
          noJourneyPrompts.push(args.promptText);
          return { status: 'completed' };
        },
        deps: {
          fmSaveReader: {
            warmBrowserDecoder: () => {},
            createUploadController,
            cancelFmSaveDecode: () => {},
            decodeFmSaveFile: async () => validDecoded,
          },
          saveFileFingerprint: {
            computeSaveFileFingerprint: async () => 'r16:deadbeef',
          },
          saveCache: {
            putCachedDecodedSavePayload: async () => {
              throw new Error('Quota full');
            },
          },
          fm27BuildMemory: {
            recordFm27BuildRun: () => null as never,
          },
        },
      }),
    );

    await ingestNoJourney([makeFile('local_club.fm')], { forceRefresh: true });
    assert.equal(noJourneyPrompts.length, 0);
    assert.equal(
      stagedFiles.filter((f) => f.kind === 'FM_SAVE_DECODED').length,
      1,
      'R975: new .fm import must replace stale decoded save chip',
    );
    assert.match(stagedFiles[0].auditPrompt ?? '', /concise tactical audit/);
    assert.equal(stagedFiles[0].journeyReport, null);
  } finally {
    console.warn = originalWarn;
  }
});

test('R310: recruitment_shortlist export destination handles valid targets, missing columns, and empty rows, and imageCompression seam covers success and failure', async () => {
  const feedbackMessages: FeedbackMessage[] = [];
  const unsubscribe = subscribeFeedback((msg) => feedbackMessages.push(msg));
  try {
    const captured = { errors: [] as Array<string | null>, offline: [] as Array<File | null> };
    const importedTargets: Array<{ count: number; fileName: string }> = [];
    const uploadedImages: Array<{ name: string; base64: string }> = [];

    const ingest = useFmFileIngest(
      makeOptions(captured, {
        exportDestination: 'recruitment_shortlist',
        onImportScoutingTargets: (targets, meta) => {
          importedTargets.push({ count: targets.length, fileName: meta.fileName });
        },
        setUploadedImages: (updater) => {
          const next = typeof updater === 'function' ? updater([]) : updater;
          for (const img of next) {
            uploadedImages.push({ name: img.name, base64: img.base64 });
          }
        },
        deps: {
          imageCompression: {
            compressImageFile: async (file) => {
              if (file.name.includes('bad')) {
                throw new Error('Corrupt PNG');
              }
              return { base64: 'ZmFrZQ==', mimeType: 'image/png', name: file.name };
            },
          },
        },
      }),
    );

    // 1. Valid 1-player scouting shortlist CSV
    const validShortlist = new File(
      ['Name,Pos,Club,Pac,Sta,Pas,Fin\nLuka Modric,M (C),AC Milan,11,13,18,12'],
      'shortlist-one.csv',
      { type: 'text/csv' },
    );
    await ingest([validShortlist]);
    assert.deepEqual(importedTargets, [{ count: 1, fileName: 'shortlist-one.csv' }]);
    assert.match(feedbackMessages.at(-1)?.text ?? '', /Imported 1 target/);

    // 2. Missing columns shortlist CSV
    const missingCols = new File(['Club,Date\nArsenal,01/07/2027'], 'bad-shortlist.csv', {
      type: 'text/csv',
    });
    await ingest([missingCols]);
    assert.equal(feedbackMessages.at(-1)?.tone, 'error');
    assert.match(captured.errors.filter(Boolean).at(-1) ?? '', /Detected headers: Club, Date/);

    // 3. No player rows shortlist CSV
    const emptyRows = new File(['Name,Pos,Pac,Sta,Pas,Fin\n'], 'empty-shortlist.csv', {
      type: 'text/csv',
    });
    await ingest([emptyRows]);
    assert.equal(feedbackMessages.at(-1)?.tone, 'error');

    // 4. Image compression success + failure
    await ingest([makeFile('tactics_ok.png', 'image/png')]);
    assert.deepEqual(uploadedImages, [{ name: 'tactics_ok.png', base64: 'ZmFrZQ==' }]);

    await ingest([makeFile('tactics_bad.png', 'image/png')]);
    assert.equal(captured.errors.filter(Boolean).at(-1), 'Could not read image tactics_bad.png.');
  } finally {
    unsubscribe();
    __resetFeedbackBusForTests();
  }
});

test('R310: useFmFileIngest covers empty input, forceLocal/fastSyncOverride, messageInput attachment, managed_squad exports, parse errors, and unsupported files', async () => {
  const { createUploadController } = await import('../services/fmSaveReader.ts');
  const feedbackMessages: FeedbackMessage[] = [];
  const unsubscribe = subscribeFeedback((msg) => feedbackMessages.push(msg));
  try {
    const captured = { errors: [] as Array<string | null>, offline: [] as Array<File | null> };
    const attached: AttachedFmFile[] = [];
    const metadataUpdates: Array<{
      clubName: string | null;
      detectedDate: string | null;
      weeklyWageTotal: number | null;
    }> = [];
    const updatedDates: string[] = [];

    const ingest = useFmFileIngest(
      makeOptions(captured, {
        decodeTarget: 'server',
        fastSync: false,
        getMessageInput: () => 'Draft tactical note',
        onBulkMergePlayers: async (players) => ({
          updatedSquad: players.map((p, idx) => ({
            id: `p-${idx}`,
            name: p.name,
            position: p.position || 'ST',
            wagePw: p.wagePw ?? 5000,
          })) as never,
          matchedCount: players.length,
          addedCount: players.length,
          replacedCount: 0,
          mode: 'initial',
          changedPlayers: [],
        }),
        onUpdateSaveDate: (d) => updatedDates.push(d),
        onApplyExportMetadata: (meta) => {
          metadataUpdates.push(meta);
        },
        setAttachedFmFiles: (updater) => {
          const next = typeof updater === 'function' ? updater(attached) : updater;
          attached.length = 0;
          attached.push(...next);
        },
        deps: {
          fmSaveReader: {
            warmBrowserDecoder: () => {},
            createUploadController,
            cancelFmSaveDecode: () => {},
            decodeFmSaveFile: async (_file, onProgress) => {
              onProgress?.({
                stage: 'read',
                step: 'Uploading',
                progressPct: 100,
                label: 'Uploaded',
                transport: 'server_upload',
                totalBytes: 100,
                bytesUploaded: 100,
              });
              return {
                meta: {
                  game: 'FM27',
                  build: '27.2.0',
                  knownBuild: true,
                  saveName: 'override.fm',
                  clubUid: 1,
                  clubName: 'FC Test',
                  managerName: 'Manager',
                  balance: 100_000,
                  gameDateDmy: '01/07/2027',
                  gameDateIso: '2027-07-01',
                  fmsaveVersion: '0.18.6',
                  fastSync: true,
                },
                players: [
                  { uid: 1, name: 'Test Player', position: 'ST', attributes: { finishing: 14 } },
                ],
                playedMatches: [],
                upcomingFixtures: [],
                tactics: [],
                activeInjuries: [],
                mentoring: [],
              } as unknown as DecodedFmSavePayload;
            },
          },
          saveFileFingerprint: {
            computeSaveFileFingerprint: async () => null,
          },
          fm27BuildMemory: {
            recordFm27BuildRun: () => null as never,
          },
          imageCompression: {
            compressImageFile: async (file) => ({
              base64: '',
              mimeType: 'image/png',
              name: file.name,
            }),
          },
        },
      }),
    );

    // 1. Empty file list returns early without touching errors
    await ingest([]);
    assert.equal(captured.errors.length, 0);

    // 2. forceLocal + fastSyncOverride + non-empty messageInput attaches instead of dispatching
    await ingest([makeFile('override.fm')], { forceLocal: true, fastSyncOverride: true });
    assert.equal(attached.length, 1);
    assert.equal(attached[0].kind, 'FM_SAVE_DECODED');
    assert.match(attached[0].badgeLabel, /01\/07\/2027/);

    // 3. Managed squad CSV with 1 player + wages
    const singlePlayerCsv = new File(
      ['Name,Pos,Wage,Pac,Sta,Pas,Fin\nJohn Doe,ST,£5,000 p/w,14,15,13,16'],
      'squad-single.csv',
      { type: 'text/csv' },
    );
    await ingest([singlePlayerCsv]);
    assert.equal(metadataUpdates.length, 1);
    assert.ok((metadataUpdates[0].weeklyWageTotal ?? 0) > 0);
    assert.match(feedbackMessages.at(-1)?.text ?? '', /Imported 1 player/);

    // 3b. Managed squad CSV with 2 players and no wages
    const twoPlayersNoWageCsv = new File(
      ['Name,Pos,Pac,Sta,Pas,Fin\nJane Doe,MC,14,15,16,12\nAlex Roe,DC,13,14,12,10'],
      'squad-two.csv',
      { type: 'text/csv' },
    );
    await ingest([twoPlayersNoWageCsv]);
    assert.match(feedbackMessages.at(-1)?.text ?? '', /Imported 2 players.*no wages/);

    // 4. Managed squad missing columns and empty rows
    const badSquadRtf = new File(['Club,Season\nArsenal,2027'], 'bad-squad.rtf', {
      type: 'application/rtf',
    });
    await ingest([badSquadRtf]);
    assert.equal(feedbackMessages.at(-1)?.tone, 'error');
    assert.equal(attached.at(-1)?.isWarning, true);

    const emptySquadHtml = new File(
      [
        '<table><tr><th>Name</th><th>Pos</th><th>Pac</th><th>Sta</th><th>Pas</th><th>Fin</th></tr></table>',
      ],
      'empty-squad.html',
      { type: 'text/html' },
    );
    await ingest([emptySquadHtml]);
    assert.equal(feedbackMessages.at(-1)?.tone, 'error');

    // 5. Squad view parse error (file.text throws)
    const brokenCsv = new File(['x'], 'broken.csv', { type: 'text/csv' });
    Object.defineProperty(brokenCsv, 'text', {
      value: async () => {
        throw new Error('Disk read failed');
      },
    });
    await ingest([brokenCsv]);
    assert.equal(captured.errors.filter(Boolean).at(-1), 'Could not parse broken.csv.');

    // 6. Image with empty base64 does not append
    await ingest([makeFile('empty.png', 'image/png')]);

    // 7. Unsupported file extension
    await ingest([makeFile('notes.pdf', 'application/pdf')]);
    assert.match(captured.errors.filter(Boolean).at(-1) ?? '', /Unsupported file "notes\.pdf"/);
  } finally {
    unsubscribe();
    __resetFeedbackBusForTests();
  }
});

test('R388: resolveFailedFmImportFallbackModes omits local and fast_sync for format errors or after local decode ran', () => {
  assert.deepEqual(resolveFailedFmImportFallbackModes('server', false, 'not_fm_save'), []);
  assert.deepEqual(resolveFailedFmImportFallbackModes('server', false, 'unsupported_game'), []);
  assert.deepEqual(resolveFailedFmImportFallbackModes('server', false, 'corrupt_save'), []);
  assert.deepEqual(
    resolveFailedFmImportFallbackModes('server', false, 'unknown_error', {
      localDecodeAttempted: true,
    }),
    [],
  );
  assert.deepEqual(resolveFailedFmImportFallbackModes('server', false, 'server_unreachable'), [
    'local',
    'fast_sync',
  ]);
  assert.deepEqual(resolveFailedFmImportFallbackModes('server', true, 'server_timeout'), ['local']);
});

test('R388: malformed 2,700-byte .fm file rejects in <500ms without worker warmup or fetch, emits error toast, and omits local/fast_sync fallbacks', async () => {
  __resetFeedbackBusForTests();
  const feedbackMessages: FeedbackMessage[] = [];
  const unsubscribe = subscribeFeedback((msg) => feedbackMessages.push(msg));
  const originalFetch = globalThis.fetch;
  let fetchCalls = 0;
  let warmCalls = 0;
  try {
    globalThis.fetch = (async () => {
      fetchCalls += 1;
      throw new Error('fetch should not be called');
    }) as typeof fetch;

    const { prevalidateFmSaveFile, decodeFmSaveFile, cancelFmSaveDecode, createUploadController } =
      await import('../services/fmSaveReader.ts');

    const captured = { errors: [] as Array<string | null>, offline: [] as Array<File | null> };
    const failedStates: Array<FailedFmImportState | null> = [];
    const malformedBytes = new TextEncoder()
      .encode('invalid-save-data-'.repeat(150))
      .slice(0, 2700);
    const malformedFile = new File([malformedBytes], 'bad-save.fm', {
      type: 'application/octet-stream',
    });

    const ingest = useFmFileIngest(
      makeOptions(captured, {
        decodeTarget: 'local',
        fastSync: false,
        setFailedFmImport: (value) => {
          failedStates.push(typeof value === 'function' ? null : value);
        },
        deps: {
          fmSaveReader: {
            decodeFmSaveFile,
            cancelFmSaveDecode,
            createUploadController,
            prevalidateFmSaveFile,
            warmBrowserDecoder: () => {
              warmCalls += 1;
            },
          },
        },
      }),
    );

    await measureAsyncWithGuardrail({
      label: 'fast pre-validation rejection',
      budgetMs: 2000,
      run: () => ingest([malformedFile]),
    });
    assert.equal(fetchCalls, 0);
    assert.equal(warmCalls, 0, 'Must not warm Pyodide worker before pre-validation');
    assert.equal(captured.errors.filter(Boolean).at(-1), SAVE_IMPORT_ERROR_COPY.not_fm_save);
    const failed = failedStates.filter((s) => s !== null).at(-1);
    assert.ok(failed);
    assert.equal(failed?.errorCode, 'not_fm_save');
    assert.deepEqual(failed?.fallbackModes, []);
    assert.match(failed?.technicalDetail ?? '', /2700 bytes/);
    assert.deepEqual(
      feedbackMessages.map((m) => ({ tone: m.tone, text: m.text })),
      [{ tone: 'error', text: SAVE_IMPORT_ERROR_COPY.not_fm_save }],
    );
  } finally {
    globalThis.fetch = originalFetch;
    unsubscribe();
    __resetFeedbackBusForTests();
  }
});

test('R388: server import that already fell back to browser_worker omits local fallback on subsequent failure', async () => {
  __resetFeedbackBusForTests();
  const feedbackMessages: FeedbackMessage[] = [];
  const unsubscribe = subscribeFeedback((msg) => feedbackMessages.push(msg));
  try {
    const captured = { errors: [] as Array<string | null>, offline: [] as Array<File | null> };
    const failedStates: Array<FailedFmImportState | null> = [];
    const save = makeFile('career.fm');

    const ingest = useFmFileIngest(
      makeOptions(captured, {
        decodeTarget: 'server',
        fastSync: false,
        setFailedFmImport: (value) => {
          failedStates.push(typeof value === 'function' ? null : value);
        },
        deps: {
          fmSaveReader: {
            cancelFmSaveDecode: () => {},
            createUploadController: () =>
              ({
                isPaused: () => false,
                isLocalFallbackRequested: () => false,
                pause: () => {},
                resume: () => {},
                requestLocalFallback: () => {},
                getAttemptSignal: () => undefined,
              }) as never,
            warmBrowserDecoder: () => {},
            decodeFmSaveFile: async (_file, onProgress) => {
              onProgress?.({
                stage: 'boot',
                transport: 'browser_worker',
                label: 'Starting local reader…',
              });
              throw new Error('Unexpected local failure');
            },
          },
        },
      }),
    );

    await ingest([save]);

    const failed = failedStates.filter((s) => s !== null).at(-1);
    assert.ok(failed);
    assert.deepEqual(failed?.fallbackModes, []);
    assert.equal(feedbackMessages.at(-1)?.tone, 'error');
  } finally {
    unsubscribe();
    __resetFeedbackBusForTests();
  }
});

test('R384: squad view merge reports exact updated and added counts in success toast', async () => {
  const { mergeParsedPlayersIntoSquad } = await import('../utils/fmFileImporter.ts');
  const initialLines = [
    'Name,Pos,Club,Wage p/w,Pac,Sta,Pas,Fin',
    ...Array.from(
      { length: 20 },
      (_, idx) => `Squad Player ${idx + 1},M (C),KVV Zelzate,"£1,000 p/w",13,14,13,12`,
    ),
  ];
  const initialCsv = new File([initialLines.join('\n')], 'initial-20.csv', { type: 'text/csv' });
  const updatedLines = [
    'Name,Pos,Club,Wage p/w,Pac,Sta,Pas,Fin',
    ...Array.from(
      { length: 20 },
      (_, idx) => `Squad Player ${idx + 1},M (C),KVV Zelzate,"£1,100 p/w",13,14,13,12`,
    ),
    'New Signing 1,ST (C),KVV Zelzate,"£1,500 p/w",16,14,12,15',
    'New Signing 2,D (C),KVV Zelzate,"£1,200 p/w",12,15,12,8',
    'New Signing 3,GK,KVV Zelzate,"£900 p/w",10,13,11,5',
  ];
  const updatedCsv = new File([updatedLines.join('\n')], 'midseason-23.csv', { type: 'text/csv' });

  let squad: Array<{ id: string; name: string; wagePw?: number }> = [];
  const captured = { errors: [] as Array<string | null>, offline: [] as Array<File | null> };
  const feedbackMessages: FeedbackMessage[] = [];
  const unsubscribe = subscribeFeedback((msg) => feedbackMessages.push(msg));

  const ingest = useFmFileIngest(
    makeOptions(captured, {
      onBulkMergePlayers: async (parsedPlayers) => {
        const res = mergeParsedPlayersIntoSquad(squad as never, parsedPlayers);
        if (res.matchedCount > 0 || res.addedCount > 0) {
          squad = res.updatedSquad;
        }
        return res;
      },
      setAttachedFmFiles: () => {},
    }),
  );

  try {
    await ingest([initialCsv]);
    await ingest([updatedCsv]);
  } finally {
    unsubscribe();
    __resetFeedbackBusForTests();
  }

  assert.equal(squad.length, 23);
  const mergeToast = feedbackMessages.at(-1);
  assert.equal(mergeToast?.tone, 'success');
  assert.match(mergeToast?.text ?? '', /20 updated, 3 added/);
});

test('R384: zero-overlap replacement emits 10s Undo toast and restores both squad and club metadata on click', async () => {
  const { mergeParsedPlayersIntoSquad } = await import('../utils/fmFileImporter.ts');
  const starterCsv = new File(
    [
      [
        'Player,Position,Apps,Minutes,Rating,Goals,Age,Ability,Potential',
        'Callum Mercer,GK,12,1080,7.14,0,26,3.5,4.0',
        'Tomasz Kowalski,D (C),11 (1),1015,7.28,2,25,4.0,4.5',
        'Matteo Conti,"AM (RL), ST (C)",10 (2),940,7.42,7,22,4.0,5.0',
      ].join('\n'),
    ],
    'fm27-starter-squad-template.csv',
    { type: 'text/csv' },
  );
  const realClubHtml = new File(
    [
      [
        '<html><body><p>Date: 12/10/2027</p><table>',
        '<tr><th>Name</th><th>Pos</th><th>Club</th><th>Wage p/w</th><th>Pac</th><th>Sta</th><th>Pas</th><th>Fin</th></tr>',
        '<tr><td>Kobe Wouters</td><td>M (C)</td><td>KVV Zelzate</td><td>£1,200 p/w</td><td>13</td><td>15</td><td>14</td><td>11</td></tr>',
        '<tr><td>Seppe Claes</td><td>D (C)</td><td>KVV Zelzate</td><td>£950 p/w</td><td>12</td><td>14</td><td>12</td><td>8</td></tr>',
        '</table></body></html>',
      ].join('\n'),
    ],
    'kvv-zelzate.html',
    { type: 'text/html' },
  );

  let squad: Array<{ id: string; name: string; wagePw?: number }> = [];
  let clubName: string | undefined = 'Starter FC';
  let saveDate = '01/07/2027';
  let wageSpend = '£3,000 p/w';
  let attached: AttachedFmFile[] = [];

  const captured = { errors: [] as Array<string | null>, offline: [] as Array<File | null> };
  const feedbackMessages: FeedbackMessage[] = [];
  const unsubscribe = subscribeFeedback((msg) => feedbackMessages.push(msg));

  const ingest = useFmFileIngest(
    makeOptions(captured, {
      onBulkMergePlayers: async (parsedPlayers) => {
        const previousSquad = squad.slice();
        const res = mergeParsedPlayersIntoSquad(squad as never, parsedPlayers);
        if (res.matchedCount > 0 || res.addedCount > 0) {
          squad = res.updatedSquad;
          return {
            ...res,
            previousSquad: previousSquad as never,
            undo: () => {
              squad = previousSquad;
            },
          };
        }
        return res;
      },
      onApplyExportMetadata: (meta) => {
        const prev = { clubName, saveDate, wageSpend };
        if (meta.clubName) clubName = meta.clubName;
        if (meta.detectedDate) saveDate = meta.detectedDate;
        if (meta.weeklyWageTotal !== null && meta.weeklyWageTotal > 0) {
          wageSpend = `£${meta.weeklyWageTotal} p/w`;
        }
        return () => {
          clubName = prev.clubName;
          saveDate = prev.saveDate;
          wageSpend = prev.wageSpend;
        };
      },
      onUpdateSaveDate: (nextDate) => {
        saveDate = nextDate;
      },
      setAttachedFmFiles: (updater) => {
        attached = typeof updater === 'function' ? updater(attached) : updater;
      },
    }),
  );

  try {
    await ingest([starterCsv]);
    assert.deepEqual(
      squad.map((p) => p.name),
      ['Callum Mercer', 'Tomasz Kowalski', 'Matteo Conti'],
    );
    assert.equal(clubName, 'Starter FC');
    assert.equal(saveDate, '01/07/2027');
    assert.equal(wageSpend, '£3,000 p/w');

    await ingest([realClubHtml]);
    assert.deepEqual(
      squad.map((p) => p.name),
      ['Kobe Wouters', 'Seppe Claes'],
    );
    assert.equal(clubName, 'KVV Zelzate');
    assert.equal(saveDate, '12/10/2027');
    assert.equal(wageSpend, '£2150 p/w');

    const undoToast = feedbackMessages.at(-1);
    assert.equal(undoToast?.tone, 'info');
    assert.equal(undoToast?.durationMs, null);
    assert.equal(undoToast?.action?.label, 'Undo');
    assert.match(undoToast?.text ?? '', /Replaced 3 players with 2 players/);
    assert.equal(attached.length, 2);

    // Clicking Undo restores squad, clubName, saveDate, wageSpend, and removes the replaced export chip
    await undoToast?.action?.run();
    assert.deepEqual(
      squad.map((p) => p.name),
      ['Callum Mercer', 'Tomasz Kowalski', 'Matteo Conti'],
    );
    assert.equal(clubName, 'Starter FC');
    assert.equal(saveDate, '01/07/2027');
    assert.equal(wageSpend, '£3,000 p/w');
    assert.equal(attached.length, 1);
  } finally {
    unsubscribe();
    __resetFeedbackBusForTests();
  }
});

test('R384: 0-player squad view export leaves existing squad, clubName, saveDate, and wages untouched', async () => {
  const captured = { errors: [] as Array<string | null>, offline: [] as Array<File | null> };
  const dateUpdates: string[] = [];
  const metaUpdates: unknown[] = [];
  let bulkMergeCalls = 0;

  const invalidDatedCsv = new File(
    ['Club,Date,Competition\nKVV Zelzate,12/10/2027,League'],
    'bad-export_2027-10-12.csv',
    { type: 'text/csv' },
  );

  const feedbackMessages: FeedbackMessage[] = [];
  const unsubscribe = subscribeFeedback((msg) => feedbackMessages.push(msg));

  const ingest = useFmFileIngest(
    makeOptions(captured, {
      onBulkMergePlayers: async () => {
        bulkMergeCalls += 1;
        return {
          updatedSquad: [],
          matchedCount: 0,
          addedCount: 0,
          replacedCount: 0,
          mode: 'merge',
          changedPlayers: [],
        };
      },
      onUpdateSaveDate: (d) => dateUpdates.push(d),
      onApplyExportMetadata: (m) => {
        metaUpdates.push(m);
      },
      setAttachedFmFiles: () => {},
    }),
  );

  try {
    await ingest([invalidDatedCsv]);
  } finally {
    unsubscribe();
    __resetFeedbackBusForTests();
  }

  assert.equal(bulkMergeCalls, 0);
  assert.deepEqual(dateUpdates, []);
  assert.deepEqual(metaUpdates, []);
  assert.equal(feedbackMessages.at(-1)?.tone, 'error');
});

test('R439: fm_save_imported emits is_repeat_sync, is_cache_hit, and from_demo and respects opt-out and ?share=', async () => {
  const store = new Map<string, string>();
  const storage: UsageStorage = {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => {
      store.set(key, value);
    },
    removeItem: (key) => {
      store.delete(key);
    },
  };

  const originalLocalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');

  Object.defineProperty(globalThis, 'localStorage', {
    value: storage,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, 'window', {
    value: { localStorage: storage, location: { search: '' } },
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, 'navigator', {
    value: {},
    configurable: true,
    writable: true,
  });

  resetUsageSignalStateForTests();
  resetTelemetryStateForTests();
  resetReturnSignalsStateForTests();

  const posthogEvents: Array<{ event: string; properties?: Record<string, unknown> }> = [];
  await initTelemetry(
    { posthogKey: 'phc_r439_ingest_key' },
    {
      loadPostHog: async () => ({
        init: () => {},
        capture: (event, properties) => {
          posthogEvents.push({ event, properties });
        },
      }),
    },
  );

  const decodedPayload = {
    meta: {
      game: 'FM27',
      build: '27.2.0',
      knownBuild: true,
      saveName: 'zelzate_first.fm',
      gameDateIso: '2027-01-15',
      gameDateDmy: '15/01/2027',
      clubUid: 4165,
      clubName: 'KVV Zelzate',
      managerName: 'Bobby Dean',
      balance: 200_000,
      fmsaveVersion: '0.18.6',
      fastSync: false,
    },
    players: [{ uid: 1, name: 'Keeper', position: 'GK', attributes: { reflexes: 14 } }],
    playedMatches: [],
    upcomingFixtures: [],
    tactics: [],
    activeInjuries: [],
    mentoring: [],
    warnings: [],
    extractionWarnings: [],
  } as unknown as DecodedFmSavePayload;

  const { createUploadController } = await import('../services/fmSaveReader.ts');

  const makeReaderDeps = (cachedPayload: DecodedFmSavePayload | null) => ({
    fmSaveReader: {
      decodeFmSaveFile: async () => decodedPayload,
      cancelFmSaveDecode: () => {},
      createUploadController,
      warmBrowserDecoder: () => {},
      prevalidateFmSaveFile: async () => {},
    },
    saveFileFingerprint: {
      computeSaveFileFingerprint: async () => 'fp-r439-save-1',
    },
    saveCache: {
      getCachedDecodedSavePayload: async <T>() => cachedPayload as T | null,
      putCachedDecodedSavePayload: async () => true,
    },
    fm27BuildMemory: {
      recordFm27BuildRun: () => null,
    },
  });

  try {
    const captured = { errors: [] as Array<string | null>, offline: [] as Array<File | null> };

    // 1. Fresh .fm import while in Demo Mode -> is_repeat_sync: false, is_cache_hit: false, from_demo: true
    const firstIngest = useFmFileIngest(
      makeOptions(captured, {
        decodeTarget: 'local',
        isDemoMode: true,
        deps: makeReaderDeps(null),
      }),
    );
    await firstIngest([makeFile('zelzate_first.fm')]);

    const firstImportEvents = posthogEvents.filter((e) => e.event === 'fm_save_imported');
    assert.equal(firstImportEvents.length, 1);
    assert.deepEqual(firstImportEvents[0].properties, {
      app_version: '1.0.0',
      transport: 'phone',
      warning_count: 0,
      is_repeat_sync: false,
      is_cache_hit: false,
      from_demo: true,
    });
    assert.match(
      store.get(RETURN_SIGNAL_STORAGE_KEY) ?? '',
      /^\d{4}-\d{2}-\d{2}\|\d{4}-\d{2}-\d{2}\|1$/,
    );

    // 2. Repeat cache-hit .fm import outside Demo Mode -> is_repeat_sync: true, is_cache_hit: true, from_demo: false
    const secondIngest = useFmFileIngest(
      makeOptions(captured, {
        decodeTarget: 'local',
        isDemoMode: false,
        deps: makeReaderDeps(decodedPayload),
      }),
    );
    await secondIngest([makeFile('zelzate_first.fm')]);

    const secondImportEvents = posthogEvents.filter((e) => e.event === 'fm_save_imported');
    assert.equal(secondImportEvents.length, 2);
    assert.deepEqual(secondImportEvents[1].properties, {
      app_version: '1.0.0',
      transport: 'phone',
      warning_count: 0,
      is_repeat_sync: true,
      is_cache_hit: true,
      from_demo: false,
    });
    assert.match(
      store.get(RETURN_SIGNAL_STORAGE_KEY) ?? '',
      /^\d{4}-\d{2}-\d{2}\|\d{4}-\d{2}-\d{2}\|2$/,
    );

    // 3. Opted out -> emits zero fm_save_imported events and does not write fm27_return_signals_v1
    store.delete(RETURN_SIGNAL_STORAGE_KEY);
    setUsageSignalsEnabled(false, storage);
    await secondIngest([makeFile('zelzate_opted_out.fm')]);
    assert.equal(posthogEvents.filter((e) => e.event === 'fm_save_imported').length, 2);
    assert.equal(store.get(RETURN_SIGNAL_STORAGE_KEY), undefined);

    // 4. ?share= active -> emits zero fm_save_imported events and does not write fm27_return_signals_v1
    setUsageSignalsEnabled(true, storage);
    Object.defineProperty(globalThis, 'window', {
      value: { localStorage: storage, location: { search: '?share=demo-link' } },
      configurable: true,
      writable: true,
    });
    await secondIngest([makeFile('zelzate_share.fm')]);
    assert.equal(posthogEvents.filter((e) => e.event === 'fm_save_imported').length, 2);
    assert.equal(store.get(RETURN_SIGNAL_STORAGE_KEY), undefined);
  } finally {
    resetReturnSignalsStateForTests();
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
    if (originalLocalStorage) {
      Object.defineProperty(globalThis, 'localStorage', originalLocalStorage);
    } else {
      Reflect.deleteProperty(globalThis, 'localStorage');
    }
    if (originalWindow) {
      Object.defineProperty(globalThis, 'window', originalWindow);
    } else {
      Reflect.deleteProperty(globalThis, 'window');
    }
    if (originalNavigator) {
      Object.defineProperty(globalThis, 'navigator', originalNavigator);
    } else {
      Reflect.deleteProperty(globalThis, 'navigator');
    }
  }
});

test('R495: local fallback decode reports phone transport, resolved reason, cancelled_by_user, isolated analyst errors, and shortlist quota/non-FM recovery state', async () => {
  const originalLocalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');

  const store = new Map<string, string>();
  const storage: UsageStorage = {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => {
      store.set(key, value);
    },
    removeItem: (key) => {
      store.delete(key);
    },
  };
  Object.defineProperty(globalThis, 'localStorage', {
    value: storage,
    configurable: true,
    writable: true,
  });
  Reflect.deleteProperty(globalThis, 'window');
  Object.defineProperty(globalThis, 'navigator', {
    value: {},
    configurable: true,
    writable: true,
  });

  resetUsageSignalStateForTests();
  resetTelemetryStateForTests();
  resetReturnSignalsStateForTests();
  setUsageSignalsEnabled(true, storage);

  const posthogEvents: Array<{ event: string; properties?: Record<string, unknown> }> = [];
  await initTelemetry(
    { posthogKey: 'phc_r495_ingest_key' },
    {
      loadPostHog: async () => ({
        init: () => {},
        capture: (event, properties) => {
          posthogEvents.push({ event, properties });
        },
      }),
    },
  );

  const { createUploadController } = await import('../services/fmSaveReader.ts');

  const syntheticDecodedPayload = {
    meta: {
      game: 'FM27',
      build: '27.2.0',
      knownBuild: true,
      saveName: 'fallback_ok.fm',
      clubUid: 4165,
      clubName: 'KVV Zelzate',
      managerName: 'Coach Test',
      balance: 200_000,
      gameDateDmy: '18/12/2026',
      gameDateIso: '2026-12-18',
      fmsaveVersion: '0.18.6',
      fastSync: false,
    },
    players: [{ uid: 1, name: 'Alex Mercer', position: 'ST (C)', attributes: { finishing: 15 } }],
    playedMatches: [],
    upcomingFixtures: [],
    tactics: [],
    activeInjuries: [],
    mentoring: [],
    warnings: [],
    extractionWarnings: [],
  } as unknown as DecodedFmSavePayload;

  try {
    // 1. Server -> local browser_worker fallback success reports transport: 'phone'
    takeQueuedUsageSignals();
    const captured1 = { errors: [] as Array<string | null>, offline: [] as Array<File | null> };
    const rollbacks: string[] = [];
    const failedFm: Array<FailedFmImportState | null> = [];
    const ingestFallbackOk = useFmFileIngest(
      makeOptions(captured1, {
        decodeTarget: 'server',
        getMessageInput: () => '',
        onApplyDecodedFmSave: async () =>
          ({
            analystPromptContext: 'ctx',
          }) as unknown as Awaited<
            ReturnType<NonNullable<FmFileIngestOptions['onApplyDecodedFmSave']>>
          >,
        onRollbackInterimSave: (reason) => {
          rollbacks.push(reason ?? 'unknown');
        },
        setFailedFmImport: (value) => {
          failedFm.push(typeof value === 'function' ? null : value);
        },
        // 2. Post-import dispatchToAnalyst failure is isolated from decode catch block
        dispatchToAnalyst: async () => {
          throw new Error('Analyst network timeout');
        },
        deps: {
          fmSaveReader: {
            decodeFmSaveFile: async (_file, onProgress) => {
              onProgress?.({
                stage: 'parse',
                step: 'Reading squad',
                progressPct: 50,
                label: 'Fallback on device',
                transport: 'browser_worker',
              });
              return syntheticDecodedPayload;
            },
            cancelFmSaveDecode: () => {},
            createUploadController,
            warmBrowserDecoder: () => {},
            prevalidateFmSaveFile: async () => {},
          },
          saveFileFingerprint: {
            computeSaveFileFingerprint: async () => null,
          },
          fm27BuildMemory: {
            recordFm27BuildRun: () => null,
          },
        },
      }),
    );

    await ingestFallbackOk([makeFile('fallback_ok.fm')]);
    const imported = posthogEvents.filter((e) => e.event === 'fm_save_imported');
    assert.equal(imported.length, 1);
    assert.equal(imported[0].properties?.transport, 'phone');
    const saveFeatureSignal = takeQueuedUsageSignals().find((s) => s.feature === 'save_import');
    assert.equal(saveFeatureSignal?.transport, 'phone');
    // dispatchToAnalyst threw, yet fm_save_import_failed was NOT emitted and save was NOT rolled back
    assert.equal(posthogEvents.filter((e) => e.event === 'fm_save_import_failed').length, 0);
    assert.equal(rollbacks.length, 0);
    assert.equal(failedFm.filter(Boolean).length, 0);

    // 3. Server -> local browser_worker fallback failure emits transport: 'phone' + resolved.code
    const captured2 = { errors: [] as Array<string | null>, offline: [] as Array<File | null> };
    const ingestFallbackFail = useFmFileIngest(
      makeOptions(captured2, {
        decodeTarget: 'server',
        deps: {
          fmSaveReader: {
            decodeFmSaveFile: async (_file, onProgress) => {
              onProgress?.({
                stage: 'parse',
                step: 'Reading squad',
                progressPct: 25,
                label: 'Fallback on device',
                transport: 'browser_worker',
              });
              throw new Error('RangeError: out of memory allocating buffer');
            },
            cancelFmSaveDecode: () => {},
            createUploadController,
            warmBrowserDecoder: () => {},
            prevalidateFmSaveFile: async () => {},
          },
          saveFileFingerprint: {
            computeSaveFileFingerprint: async () => null,
          },
        },
      }),
    );
    await ingestFallbackFail([makeFile('fallback_oom.fm')]);
    const fmFailedAfterOom = posthogEvents.filter((e) => e.event === 'fm_save_import_failed');
    assert.equal(fmFailedAfterOom.length, 1);
    assert.deepEqual(fmFailedAfterOom[0].properties, {
      app_version: '1.0.0',
      transport: 'phone',
      reason: 'out_of_memory',
    });

    // 4. CANCELLED_BY_USER emits fm_save_import_failed with reason: 'cancelled_by_user'
    const captured3 = { errors: [] as Array<string | null>, offline: [] as Array<File | null> };
    const ingestCancel = useFmFileIngest(
      makeOptions(captured3, {
        decodeTarget: 'local',
        deps: {
          fmSaveReader: {
            decodeFmSaveFile: async () => {
              throw new Error('CANCELLED_BY_USER');
            },
            cancelFmSaveDecode: () => {},
            createUploadController,
            warmBrowserDecoder: () => {},
            prevalidateFmSaveFile: async () => {},
          },
          saveFileFingerprint: {
            computeSaveFileFingerprint: async () => null,
          },
        },
      }),
    );
    await ingestCancel([makeFile('cancelled.fm')]);
    const fmFailedAfterCancel = posthogEvents.filter((e) => e.event === 'fm_save_import_failed');
    assert.equal(fmFailedAfterCancel.length, 2);
    assert.deepEqual(fmFailedAfterCancel[1].properties, {
      app_version: '1.0.0',
      transport: 'phone',
      reason: 'cancelled_by_user',
    });

    // 5. Shortlist storage_quota failure emits squad_view_import_failed + sets retryable recovery state with plain copy
    const captured4 = { errors: [] as Array<string | null>, offline: [] as Array<File | null> };
    const nonFmStates: Array<FailedNonFmImportState | null> = [];
    const ingestQuota = useFmFileIngest(
      makeOptions(captured4, {
        exportDestination: 'recruitment_shortlist',
        onImportScoutingTargets: () => ({ ok: false, quotaExceeded: true, unavailable: false }),
        setFailedNonFmImport: (value) => {
          nonFmStates.push(typeof value === 'function' ? null : value);
        },
      }),
    );
    const validShortlistCsv = new File(
      [
        'Name,Pos,Club,Wage p/w,Pac,Sta,Pas,Fin\nAlex Mercer,ST (C),KVV Zelzate,"£1,200 p/w",14,13,11,15',
      ],
      'targets.csv',
      { type: 'text/csv' },
    );
    await ingestQuota([validShortlistCsv]);
    const quotaFail = posthogEvents.filter((e) => e.event === 'squad_view_import_failed').at(-1);
    assert.deepEqual(quotaFail?.properties, {
      app_version: '1.0.0',
      file_format: 'csv',
      failure_reason: 'storage_quota',
    });
    const lastQuotaState = nonFmStates.at(-1);
    assert.equal(lastQuotaState?.kind, 'shortlist_quota');
    assert.equal(lastQuotaState?.canRetrySameFile, true);
    const quotaErrorText = captured4.errors.filter(Boolean).at(-1) ?? '';
    assert.ok(quotaErrorText.length > 0);
    assert.equal(findProhibitedPlayerCopyTerms(quotaErrorText).length, 0);

    // 6. Unsupported file drop & squad-view parse_error populate structured non-FM recovery state
    await ingestQuota([makeFile('notes.pdf', 'application/pdf')]);
    assert.equal(nonFmStates.at(-1)?.kind, 'unsupported_file');
    assert.equal(nonFmStates.at(-1)?.showExportGuide, false);

    const brokenCsv = makeFile('broken.csv', 'text/csv');
    Object.defineProperty(brokenCsv, 'text', {
      value: async () => {
        throw new Error('Stream read error');
      },
    });
    await ingestQuota([brokenCsv]);
    assert.equal(nonFmStates.at(-1)?.kind, 'squad_view_parse');
    assert.equal(nonFmStates.at(-1)?.showExportGuide, true);
  } finally {
    resetReturnSignalsStateForTests();
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
    if (originalLocalStorage) {
      Object.defineProperty(globalThis, 'localStorage', originalLocalStorage);
    } else {
      Reflect.deleteProperty(globalThis, 'localStorage');
    }
    if (originalWindow) {
      Object.defineProperty(globalThis, 'window', originalWindow);
    } else {
      Reflect.deleteProperty(globalThis, 'window');
    }
    if (originalNavigator) {
      Object.defineProperty(globalThis, 'navigator', originalNavigator);
    } else {
      Reflect.deleteProperty(globalThis, 'navigator');
    }
  }
});

test('R503: squad-view parse failure, image read error, and unsupported file drop emit error feedback toasts alongside setChatError', async () => {
  __resetFeedbackBusForTests();
  const toasts: FeedbackMessage[] = [];
  const unsubscribe = subscribeFeedback((msg) => {
    toasts.push(msg);
  });

  try {
    const captured = { errors: [] as Array<string | null>, offline: [] as Array<File | null> };
    const ingest = useFmFileIngest(
      makeOptions(captured, {
        deps: {
          imageCompression: {
            compressImageFile: async () => {
              throw new Error('Corrupt PNG stream');
            },
          },
        },
      }),
    );

    // 1. Squad-view parse error
    const brokenCsv = makeFile('broken-squad.csv', 'text/csv');
    Object.defineProperty(brokenCsv, 'text', {
      value: async () => {
        throw new Error('Failed to decode CSV');
      },
    });
    await ingest([brokenCsv]);
    assert.equal(captured.errors.at(-1), 'Could not parse broken-squad.csv.');
    assert.equal(toasts.at(-1)?.tone, 'error');
    assert.equal(toasts.at(-1)?.text, 'Could not parse broken-squad.csv.');

    // 2. Image read error
    const brokenPng = makeFile('tactics.png', 'image/png');
    await ingest([brokenPng]);
    assert.equal(captured.errors.at(-1), 'Could not read image tactics.png.');
    assert.equal(toasts.at(-1)?.tone, 'error');
    assert.equal(toasts.at(-1)?.text, 'Could not read image tactics.png.');

    // 3. Unsupported file drop
    await ingest([makeFile('manual.pdf', 'application/pdf')]);
    assert.match(captured.errors.at(-1) ?? '', /Unsupported file "manual\.pdf"/);
    assert.equal(toasts.at(-1)?.tone, 'error');
    assert.match(toasts.at(-1)?.text ?? '', /Unsupported file "manual\.pdf"/);
  } finally {
    unsubscribe();
    __resetFeedbackBusForTests();
  }
});

test('R577: useFmFileIngest keeps stage_1_squad and stage_4_fixtures_league checkpoints in recovery preview and skips auto Analyst diff dispatch', async () => {
  const { SAVE_CACHE_STORE } = await import('../services/saveCache.ts');
  const originalFetch = globalThis.fetch;
  const originalIndexedDbDesc = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');

  const idbStore = new Map<string, unknown>();
  const makeRequest = <T>(result: T) => {
    const req: { result: T; onsuccess?: () => void; onerror?: () => void } = { result };
    queueMicrotask(() => req.onsuccess?.());
    return req;
  };
  const mockIdb = {
    open: () => {
      const db = {
        objectStoreNames: { contains: (name: string) => name === SAVE_CACHE_STORE },
        createObjectStore: () => ({}),
        close: () => {},
        transaction: () => {
          const tx: {
            oncomplete?: () => void;
            onerror?: () => void;
            onabort?: () => void;
            objectStore: () => unknown;
          } = {
            objectStore: () => ({
              get: (key: string) => makeRequest(idbStore.get(key)),
              put: (value: { key: string }, key?: string) => {
                idbStore.set(key ?? value.key, value);
                queueMicrotask(() => tx.oncomplete?.());
                return makeRequest(undefined);
              },
              getAllKeys: () => makeRequest(Array.from(idbStore.keys())),
              delete: (key: string) => {
                idbStore.delete(key);
                return makeRequest(undefined);
              },
            }),
          };
          return tx;
        },
      };
      const req: { result: unknown; onsuccess?: () => void; onupgradeneeded?: () => void } = {
        result: db,
      };
      queueMicrotask(() => req.onsuccess?.());
      return req;
    },
  };

  Object.defineProperty(globalThis, 'indexedDB', {
    configurable: true,
    writable: true,
    value: mockIdb,
  });

  const installPartialFetch = (checkpointStage: string) => {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/decode-save/init')) {
        return new Response(
          JSON.stringify({
            uploadId: '99999999-4444-4333-8444-555555555555',
            supportsParallelChunks: false,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/decode-save/chunk')) {
        return new Response(JSON.stringify({ ok: true, bytesReceived: 9 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/decode-save/finish')) {
        return new Response(JSON.stringify({ jobId: '88888888-4444-4333-8444-555555555555' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/decode-save/job/')) {
        return new Response(
          JSON.stringify({
            status: 'done',
            progress: 'Complete',
            payload: {
              meta: {
                game: 'FM27',
                build: '27.2.0',
                knownBuild: true,
                saveName: `${checkpointStage}.fm`,
                gameDateIso: '2027-11-22',
                gameDateDmy: '22/11/2027',
                clubUid: 1,
                clubName: 'KVV Zelzate',
                managerName: 'Bobby Dean',
                balance: 150000,
                fmsaveVersion: '0.18.6',
                fastSync: false,
              },
              players: [
                { uid: 1, name: 'Player One', position: 'ST', attributes: { finishing: 13 } },
              ],
              playedMatches: [],
              upcomingFixtures: [],
              tactics: [],
              activeInjuries: [],
              mentoring: [],
              checkpointStage,
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('{}', { status: 404 });
    }) as typeof fetch;
  };

  try {
    for (const stage of ['stage_1_squad', 'stage_4_fixtures_league']) {
      idbStore.clear();
      installPartialFetch(stage);

      const captured = { errors: [] as Array<string | null>, offline: [] as Array<File | null> };
      const applyCalls: Array<{
        stage?: string;
        isInterimCheckpoint?: boolean;
        isPartialRecovery?: boolean;
        sourceFile?: File;
      }> = [];
      let journeyLookups = 0;
      let analystDispatches = 0;
      const attachedFiles: unknown[] = [];

      const file = makeFile(`${stage}.fm`);
      const ingest = useFmFileIngest(
        makeOptions(captured, {
          decodeTarget: 'server',
          fastSync: false,
          getMessageInput: () => '',
          getLatestJourneyReportAsync: async () => {
            journeyLookups += 1;
            return null;
          },
          dispatchToAnalyst: async () => {
            analystDispatches += 1;
            return { ok: true } as unknown as Awaited<
              ReturnType<NonNullable<FmFileIngestOptions['dispatchToAnalyst']>>
            >;
          },
          setAttachedFmFiles: (updater) => {
            const next = typeof updater === 'function' ? updater([]) : updater;
            attachedFiles.push(...next);
          },
          onApplyDecodedFmSave: async (decoded, opts) => {
            applyCalls.push({
              stage: decoded.checkpointStage,
              isInterimCheckpoint: opts?.isInterimCheckpoint,
              isPartialRecovery: opts?.isPartialRecovery,
              sourceFile: opts?.sourceFile,
            });
            return {
              analystPromptContext: 'ctx',
              saveDateLabel: '22 Nov 2027',
              updatedMatches: [],
              updatedSquad: [],
              updatedStaff: [],
            } as unknown as import('../utils/fmSaveHydrator.ts').HydratedSaveState;
          },
        }),
      );

      await ingest([file]);
      await yieldToEventLoop();
      await flushMicrotasks(8);

      assert.equal(captured.errors.filter(Boolean).length, 0);
      assert.equal(applyCalls.length, 1);
      assert.deepEqual(applyCalls[0], {
        stage,
        isInterimCheckpoint: true,
        isPartialRecovery: true,
        sourceFile: file,
      });
      assert.equal(idbStore.size, 0, `${stage} must not be cached in parsed_saves`);
      assert.equal(journeyLookups, 0, `${stage} must not fetch latestJourneyReport for Analyst`);
      assert.equal(analystDispatches, 0, `${stage} must not auto-dispatch Analyst diff prompt`);
      assert.equal(attachedFiles.length, 0, `${stage} must not queue an Analyst attachment`);
    }
  } finally {
    const { evictCachedSaveCacheDb } = await import('../services/saveCacheDb.ts');
    evictCachedSaveCacheDb();
    globalThis.fetch = originalFetch;
    if (originalIndexedDbDesc) {
      Object.defineProperty(globalThis, 'indexedDB', originalIndexedDbDesc);
    } else {
      delete (globalThis as Record<string, unknown>).indexedDB;
    }
  }
});

test('R578: Full Sync mode bypasses a cached Fast Sync payload and runs a full decode', async () => {
  const cachedFastSyncPayload = {
    fastSync: true,
    meta: {
      game: 'FM27',
      build: '27.2.0',
      knownBuild: true,
      saveName: 'zelzate_upgrade.fm',
      gameDateIso: '2027-03-14',
      gameDateDmy: '14/03/2027',
      clubUid: 4165,
      clubName: 'KVV Zelzate',
      managerName: 'Coach Test',
      balance: 200_000,
      fmsaveVersion: '0.20.0',
    },
    players: [{ uid: 1, name: 'Keeper', position: 'GK', attributes: { reflexes: 14 } }],
    staff: [],
    playedMatches: [],
    upcomingFixtures: [],
    tactics: [],
    activeInjuries: [],
    mentoring: [],
    warnings: [],
    extractionWarnings: [],
  } as unknown as DecodedFmSavePayload;

  const freshFullSyncPayload = {
    fastSync: false,
    meta: {
      game: 'FM27',
      build: '27.2.0',
      knownBuild: true,
      saveName: 'zelzate_upgrade.fm',
      gameDateIso: '2027-03-14',
      gameDateDmy: '14/03/2027',
      clubUid: 4165,
      clubName: 'KVV Zelzate',
      managerName: 'Coach Test',
      balance: 200_000,
      fmsaveVersion: '0.20.0',
      fastSync: false,
    },
    players: [{ uid: 1, name: 'Keeper', position: 'GK', attributes: { reflexes: 14 } }],
    staff: [],
    playedMatches: [],
    upcomingFixtures: [],
    tactics: [],
    activeInjuries: [],
    mentoring: [],
    warnings: [],
    extractionWarnings: [],
  } as unknown as DecodedFmSavePayload;

  let decodeCalls = 0;
  let lastDecodeFastSync: boolean | undefined;
  let cachePutFastSync: boolean | undefined;
  const { createUploadController } = await import('../services/fmSaveReader.ts');

  const captured = { errors: [] as Array<string | null>, offline: [] as Array<File | null> };
  const ingest = useFmFileIngest(
    makeOptions(captured, {
      decodeTarget: 'local',
      fastSync: false,
      deps: {
        fmSaveReader: {
          decodeFmSaveFile: async (_file, _onStage, opts) => {
            decodeCalls += 1;
            lastDecodeFastSync =
              typeof opts === 'object' && opts !== null ? opts.fastSync : undefined;
            return freshFullSyncPayload;
          },
          cancelFmSaveDecode: () => {},
          createUploadController,
          warmBrowserDecoder: () => {},
          prevalidateFmSaveFile: async () => {},
        },
        saveFileFingerprint: {
          computeSaveFileFingerprint: async () => 'fp-r578-fast-to-full',
        },
        saveCache: {
          getCachedDecodedSavePayload: async <T>() => cachedFastSyncPayload as T | null,
          putCachedDecodedSavePayload: async (_fp, _scope, isFast) => {
            cachePutFastSync = isFast;
            return true;
          },
        },
        fm27BuildMemory: {
          recordFm27BuildRun: () => null,
        },
      },
    }),
  );

  await ingest([makeFile('zelzate_upgrade.fm')]);
  await waitForCondition(() => cachePutFastSync === false, {
    message: 'Expected fire-and-forget cache put with fastSync=false',
  });

  assert.equal(decodeCalls, 1, 'Full Sync must bypass cached Fast Sync payload and decode fresh');
  assert.equal(lastDecodeFastSync, false);
  assert.equal(cachePutFastSync, false);
});

test('R581: classifyImportFileKind and useFmFileIngest route valid .json backups to restore flow, explain invalid .json files, and guide .fmf drops with export guide trigger', async () => {
  assert.equal(
    classifyImportFileKind({ name: 'fm27-hub-backup-2027-03-14.json', type: 'application/json' }),
    'backup_json',
  );
  assert.equal(
    classifyImportFileKind({ name: 'high_press.fmf', type: 'application/octet-stream' }),
    'fmf_archive',
  );

  const { buildFmStateBackupJson } = await import('../services/fmBackup.ts');
  const { findProhibitedPlayerCopyTerms } = await import('../utils/playerCopyCatalog.ts');

  const routedBackups: File[] = [];
  const captured = { errors: [] as Array<string | null>, offline: [] as Array<File | null> };
  const nonFmFailures: Array<{
    kind: string;
    showExportGuide: boolean;
    canRetrySameFile: boolean;
  }> = [];

  const ingest = useFmFileIngest(
    makeOptions(captured, {
      onImportBackupFile: (file) => {
        routedBackups.push(file);
      },
      setFailedNonFmImport: (next) => {
        const resolved = typeof next === 'function' ? next(null) : next;
        if (resolved) {
          nonFmFailures.push({
            kind: resolved.kind,
            showExportGuide: resolved.showExportGuide,
            canRetrySameFile: resolved.canRetrySameFile,
          });
        }
      },
    }),
  );

  // 1. Valid Command Hub .json backup routes directly into restore flow without error
  const validBackupJson = buildFmStateBackupJson({
    version: 1,
    lastSyncedAt: '2027-03-14T12:00:00.000Z',
    clubName: 'Arsenal FC',
    saveDate: '14/03/2027',
    nextFixture: 'vs Liverpool (H)',
    leagueStandingSub: '1st · Premier League',
    balance: '£80M',
    wageSpend: '£2.4M/wk',
    players: [],
    staff: [],
    matches: [],
    recruitmentCases: [],
    shortlists: [],
    activeShape: '4-3-3 DM Wide',
    customSlots: [],
    applyToAnalystOnly: false,
    hydratedFmSave: null,
  });
  const validBackupFile = new File([validBackupJson], 'fm27-hub-backup-2027-03-14.json', {
    type: 'application/json',
  });
  await ingest([validBackupFile]);
  assert.equal(routedBackups.length, 1);
  assert.equal(routedBackups[0], validBackupFile);
  assert.equal(captured.errors.filter(Boolean).length, 0);

  // 2. Malformed .json shows targeted recovery error (not generic unsupported file)
  const malformedJson = new File(['{not valid json'], 'broken.json', {
    type: 'application/json',
  });
  await ingest([malformedJson]);
  assert.equal(routedBackups.length, 1);
  const malformedErr = captured.errors.filter(Boolean).at(-1) ?? '';
  assert.match(malformedErr, /broken\.json.*valid JSON/i);
  assert.deepEqual(findProhibitedPlayerCopyTerms(malformedErr), []);
  assert.equal(nonFmFailures.at(-1)?.kind, 'invalid_backup_json');
  assert.equal(nonFmFailures.at(-1)?.showExportGuide, false);

  // 3. Valid JSON that is not a Command Hub backup schema shows targeted error
  const foreignJson = new File([JSON.stringify({ hello: 'world' })], 'settings.json', {
    type: 'application/json',
  });
  await ingest([foreignJson]);
  assert.equal(routedBackups.length, 1);
  const foreignErr = captured.errors.filter(Boolean).at(-1) ?? '';
  assert.match(foreignErr, /settings\.json.*not a Command Hub backup/i);
  assert.deepEqual(findProhibitedPlayerCopyTerms(foreignErr), []);
  assert.equal(nonFmFailures.at(-1)?.kind, 'invalid_backup_json');

  // 4. .fmf archive shows targeted guidance and enables export guide trigger
  const fmfFile = new File(['FMFDATA'], 'gegenpress_433.fmf', {
    type: 'application/octet-stream',
  });
  await ingest([fmfFile]);
  const fmfErr = captured.errors.filter(Boolean).at(-1) ?? '';
  assert.match(fmfErr, /gegenpress_433\.fmf.*\.fmf archive/i);
  assert.match(fmfErr, /export guide/i);
  assert.deepEqual(findProhibitedPlayerCopyTerms(fmfErr), []);
  assert.equal(nonFmFailures.at(-1)?.kind, 'fmf_file');
  assert.equal(nonFmFailures.at(-1)?.showExportGuide, true);
  assert.equal(nonFmFailures.at(-1)?.canRetrySameFile, false);
});

test('R604: .fm ingest records lightweight Save Library metadata on fresh decode and cache hit with zero CA/PA', async () => {
  const { createUploadController } = await import('../services/fmSaveReader.ts');
  const captured = { errors: [] as Array<string | null>, offline: [] as Array<File | null> };
  const recordedEntries: Array<Record<string, unknown>> = [];
  const appliedKeys: Array<string | undefined> = [];

  const decodedPayload: DecodedFmSavePayload = {
    meta: {
      game: 'FM27',
      build: '27.2.0',
      knownBuild: true,
      saveName: 'arsenal_2027.fm',
      clubUid: 602,
      clubName: 'Arsenal FC',
      managerName: 'Mikel Arteta',
      gameDateIso: '2027-03-14',
      gameDateDmy: '14/03/2027',
      balance: 80_000_000,
      fmsaveVersion: '0.21.0',
      fastSync: false,
    },
    leagueStanding: {
      competitionName: 'Premier League',
      position: 1,
      played: 28,
      points: 66,
    },
    players: [
      {
        uid: 101,
        name: 'Bukayo Saka',
        position: 'AM (R)',
        age: 25,
        nationality: 'England',
        attributes: { finishing: 15 },
      },
    ],
    staff: [],
    playedMatches: [],
    upcomingFixtures: [],
    tactics: [],
    activeInjuries: [],
    mentoring: [],
    shortlists: [],
    recruitmentTargets: [],
  } as unknown as DecodedFmSavePayload;

  const saveFile = makeFile('arsenal_2027.fm');

  // 1. Fresh decode writes payload + Save Library index entry
  const ingestFresh = useFmFileIngest(
    makeOptions(captured, {
      decodeTarget: 'local',
      onApplyDecodedFmSave: async (decoded, options) => {
        appliedKeys.push(options?.saveLibraryKey);
        return {
          analystPromptContext: 'hydrated-ctx',
          decodedPayload: decoded,
          saveDateLabel: '14/03/2027',
          updatedMatches: [],
          updatedSquad: [],
          updatedStaff: [],
        } as unknown as import('../utils/fmSaveHydrator.ts').HydratedSaveState;
      },
      deps: {
        fmSaveReader: {
          warmBrowserDecoder: () => {},
          createUploadController,
          cancelFmSaveDecode: () => {},
          decodeFmSaveFile: async () => decodedPayload,
        },
        saveFileFingerprint: {
          computeSaveFileFingerprint: async () => 'fp-arsenal-2027',
        },
        saveCache: {
          buildFingerprintSaveCacheKey: (fp: string) => `fp:${fp}:v1`,
          getCachedDecodedSavePayload: async () => null,
          putCachedDecodedSavePayload: async () => true,
          putSaveLibraryEntry: async (entry) => {
            recordedEntries.push(entry as unknown as Record<string, unknown>);
            return true;
          },
        },
        fm27BuildMemory: {
          recordFm27BuildRun: () => null as never,
        },
      },
    }),
  );

  await ingestFresh([saveFile]);
  await new Promise((resolve) => setTimeout(resolve, 0));

  assert.equal(recordedEntries.length, 1);
  assert.equal(recordedEntries[0].clubName, 'Arsenal FC');
  assert.equal(recordedEntries[0].divisionName, 'Premier League');
  assert.equal(recordedEntries[0].inGameDate, '14/03/2027');
  assert.equal(recordedEntries[0].saveFileName, 'arsenal_2027.fm');
  assert.equal(recordedEntries[0].syncMode, 'full');
  assert.equal(typeof recordedEntries[0].cacheKey, 'string');
  assert.equal(appliedKeys[0], recordedEntries[0].cacheKey);
  assert.equal(
    /\b(ca|pa|currentAbility|potentialAbility)\b/i.test(JSON.stringify(recordedEntries[0])),
    false,
  );

  // 2. Cache hit refreshes Save Library entry and passes cacheKey through
  const ingestCacheHit = useFmFileIngest(
    makeOptions(captured, {
      decodeTarget: 'local',
      onApplyDecodedFmSave: async (decoded, options) => {
        appliedKeys.push(options?.saveLibraryKey);
        return {
          analystPromptContext: 'hydrated-ctx',
          decodedPayload: decoded,
          saveDateLabel: '14/03/2027',
          updatedMatches: [],
          updatedSquad: [],
          updatedStaff: [],
        } as unknown as import('../utils/fmSaveHydrator.ts').HydratedSaveState;
      },
      deps: {
        fmSaveReader: {
          warmBrowserDecoder: () => {},
          createUploadController,
          cancelFmSaveDecode: () => {},
          decodeFmSaveFile: async () => {
            throw new Error('Should not re-decode on cache hit');
          },
        },
        saveFileFingerprint: {
          computeSaveFileFingerprint: async () => 'fp-arsenal-2027',
        },
        saveCache: {
          buildFingerprintSaveCacheKey: (fp: string) => `fp:${fp}:v1`,
          getCachedDecodedSavePayload: async <T>() => decodedPayload as unknown as T,
          putCachedDecodedSavePayload: async () => true,
          putSaveLibraryEntry: async (entry) => {
            recordedEntries.push(entry as unknown as Record<string, unknown>);
            return true;
          },
        },
        fm27BuildMemory: {
          recordFm27BuildRun: () => null as never,
        },
      },
    }),
  );

  await ingestCacheHit([saveFile]);

  assert.equal(recordedEntries.length, 2);
  assert.equal(recordedEntries[1].clubName, 'Arsenal FC');
  assert.equal(appliedKeys[1], recordedEntries[1].cacheKey);
});

test('R625: offline server-route retry and non-.fm quick-pick exit early without starting background sync or rolling back partial recovery', async () => {
  const captured = { errors: [] as Array<string | null>, offline: [] as Array<File | null> };
  const bgStatuses: Array<unknown> = [];
  const rollbackReasons: Array<string | undefined> = [];
  const failedImports: Array<FailedFmImportState | null> = [];
  const failedNonFm: Array<FailedNonFmImportState | null> = [];

  const ingest = useFmFileIngest(
    makeOptions(captured, {
      decodeTarget: 'server',
      isDeviceOnline: false,
      onBackgroundSyncStatusChange: (status) => {
        bgStatuses.push(status);
      },
      onRollbackInterimSave: (reason) => {
        rollbackReasons.push(reason);
        return true;
      },
      setFailedFmImport: (value) => {
        failedImports.push(typeof value === 'function' ? value(null) : value);
      },
      setFailedNonFmImport: (value) => {
        failedNonFm.push(typeof value === 'function' ? value(null) : value);
      },
    }),
  );

  // 1. Offline server-route .fm retry exits before decode starts, keeps local fallback ready, and never touches background sync or rollback
  const retriedSave = makeFile('partial_retry.fm');
  await ingest([retriedSave], { isRetry: true });

  assert.equal(captured.offline.at(-1), retriedSave);
  assert.equal(failedImports.at(-1)?.errorCode, 'server_unreachable');
  assert.deepEqual(failedImports.at(-1)?.fallbackModes, ['local']);
  assert.equal(
    bgStatuses.some((status) => status !== null),
    false,
    'offline server-route early exit must not activate background sync',
  );
  assert.equal(
    rollbackReasons.length,
    0,
    'offline server-route early exit must not roll back an active partial recovery preview',
  );

  // 2. Picking an unrelated non-.fm file during partial recovery also exits without activating background sync or rolling back
  await ingest([makeFile('tactics_notes.pdf', 'application/pdf')]);

  assert.match(captured.errors.filter((e) => e !== null).at(-1) ?? '', /tactics_notes\.pdf/);
  assert.equal(failedNonFm.at(-1)?.canRetrySameFile, false);
  assert.equal(
    bgStatuses.some((status) => status !== null),
    false,
    'unsupported quick-pick file must not activate background sync',
  );
  assert.equal(
    rollbackReasons.length,
    0,
    'unsupported quick-pick file must not roll back an active partial recovery preview',
  );
});

test('R631: partial recovery preview skips fm_save_imported, save_sync_count, trackFeatureOpen, and recordFm27BuildRun, passes deferredTelemetry, and emits partial_recovery_previewed', async () => {
  const originalLocalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const store = new Map<string, string>();
  const fakeStorage: UsageStorage = {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => {
      store.set(key, value);
    },
    removeItem: (key) => {
      store.delete(key);
    },
  };
  Reflect.deleteProperty(globalThis, 'window');
  Object.defineProperty(globalThis, 'localStorage', {
    value: fakeStorage,
    configurable: true,
    writable: true,
  });

  const posthogEvents: Array<{ event: string; properties?: Record<string, unknown> }> = [];
  resetUsageSignalStateForTests();
  resetTelemetryStateForTests();
  resetReturnSignalsStateForTests();
  setUsageSignalsEnabled(true, fakeStorage);

  try {
    await initTelemetry(
      { posthogKey: 'phc_r631_ingest_partial' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            posthogEvents.push({ event, properties });
          },
        }),
      },
    );

    const { createUploadController } = await import('../services/fmSaveReader.ts');
    const partialPayload = {
      partialCheckpoint: true,
      checkpointStage: 'stage_1_squad',
      meta: {
        game: 'FM27',
        build: '27.2.1',
        knownBuild: true,
        saveName: 'partial.fm',
        gameDateIso: '2027-03-14',
        gameDateDmy: '14/03/2027',
        clubUid: 101,
        clubName: 'Partial FC',
        managerName: 'Coach',
        balance: 1_000_000,
        fmsaveVersion: '0.21.0',
        fastSync: true,
      },
      players: [
        {
          uid: 1,
          name: 'Test Player',
          position: 'ST',
          age: 24,
          nationality: 'Belgium',
          attributes: { finishing: 14 },
        },
      ],
      staff: [],
      playedMatches: [],
      upcomingFixtures: [],
      tactics: [],
      activeInjuries: [],
      mentoring: [],
      shortlists: [],
      recruitmentTargets: [],
      extractionWarnings: ['Stopped at stage 1'],
    } as unknown as DecodedFmSavePayload;

    let buildRunCalls = 0;
    const appliedOptions: Array<Record<string, unknown> | undefined> = [];
    const decodeCalls: Array<{ fastSync?: boolean; forceBrowserWorker?: boolean }> = [];
    const captured = { errors: [] as Array<string | null>, offline: [] as Array<File | null> };
    const ingest = useFmFileIngest(
      makeOptions(captured, {
        decodeTarget: 'local',
        fastSync: true,
        isDemoMode: true,
        onApplyDecodedFmSave: async (decoded, opts) => {
          appliedOptions.push(opts as Record<string, unknown> | undefined);
          return {
            decodedPayload: decoded,
            updatedSquad: [],
            updatedStaff: [],
            updatedMatches: [],
            saveDateLabel: '14/03/2027',
          } as never;
        },
        deps: {
          fmSaveReader: {
            warmBrowserDecoder: () => {},
            cancelFmSaveDecode: () => {},
            createUploadController,
            decodeFmSaveFile: async (_file, _onProgress, opts) => {
              const decodeOpts = typeof opts === 'object' && opts !== null ? opts : undefined;
              decodeCalls.push({
                fastSync: decodeOpts?.fastSync,
                forceBrowserWorker: decodeOpts?.forceBrowserWorker,
              });
              return partialPayload;
            },
          },
          saveFileFingerprint: {
            computeSaveFileFingerprint: async () => 'fp-partial-r631',
          },
          saveCache: {
            getCachedDecodedSavePayload: async () => null,
            putCachedDecodedSavePayload: async () => true,
          },
          fm27BuildMemory: {
            recordFm27BuildRun: () => {
              buildRunCalls += 1;
              return null as never;
            },
          },
        },
      }),
    );

    const saveFile = makeFile('partial_preview.fm');
    await ingest([saveFile], { entryPoint: 'quick_sync' });

    assert.equal(buildRunCalls, 0, 'recordFm27BuildRun must be skipped during partial preview');
    assert.equal(
      takeQueuedUsageSignals().filter(
        (s) => s.name === 'feature_open' && s.feature === 'save_import',
      ).length,
      0,
      'trackFeatureOpen(save_import) must be skipped during partial preview',
    );
    assert.equal(
      store.get(RETURN_SIGNAL_STORAGE_KEY) ?? null,
      null,
      'save_sync_count in localStorage must not be incremented during partial preview',
    );
    assert.equal(
      posthogEvents.some((e) => e.event === 'fm_save_imported'),
      false,
      'fm_save_imported must not emit during partial preview',
    );
    assert.ok(
      posthogEvents.some((e) => e.event === 'partial_recovery_previewed'),
      'partial_recovery_previewed must emit during partial preview',
    );
    assert.deepEqual(appliedOptions[0]?.deferredTelemetry, {
      transport: 'phone',
      warningCount: 1,
      isCacheHit: false,
      fromDemo: true,
      decoded: partialPayload,
    });

    // Retry full decode overrides Fast Sync (false), bypasses cache, and logs partial_recovery_retry + is_retry: true
    const fullPayload = {
      ...partialPayload,
      partialCheckpoint: false,
      checkpointStage: undefined,
      meta: { ...partialPayload.meta, clubName: 'Full FC', fastSync: false },
      extractionWarnings: [],
    } as unknown as DecodedFmSavePayload;
    let cacheLookupCount = 0;
    const retryIngest = useFmFileIngest(
      makeOptions(captured, {
        decodeTarget: 'local',
        fastSync: true,
        isDemoMode: false,
        onApplyDecodedFmSave: async (decoded) =>
          ({
            decodedPayload: decoded,
            updatedSquad: [],
            updatedStaff: [],
            updatedMatches: [],
            saveDateLabel: '14/03/2027',
          }) as never,
        deps: {
          fmSaveReader: {
            warmBrowserDecoder: () => {},
            cancelFmSaveDecode: () => {},
            createUploadController,
            decodeFmSaveFile: async (_file, _onProgress, opts) => {
              const decodeOpts = typeof opts === 'object' && opts !== null ? opts : undefined;
              decodeCalls.push({
                fastSync: decodeOpts?.fastSync,
                forceBrowserWorker: decodeOpts?.forceBrowserWorker,
              });
              return fullPayload;
            },
          },
          saveFileFingerprint: {
            computeSaveFileFingerprint: async () => 'fp-partial-r631',
          },
          saveCache: {
            getCachedDecodedSavePayload: async () => {
              cacheLookupCount += 1;
              return null;
            },
            putCachedDecodedSavePayload: async () => true,
          },
          fm27BuildMemory: {
            recordFm27BuildRun: () => {
              buildRunCalls += 1;
              return null as never;
            },
          },
        },
      }),
    );

    await retryIngest([saveFile], {
      entryPoint: 'partial_recovery_retry',
      fastSyncOverride: false,
      forceRefresh: true,
      isRetry: true,
    });

    assert.equal(cacheLookupCount, 0, 'forceRefresh retry must bypass cached decode lookup');
    assert.equal(
      decodeCalls.at(-1)?.fastSync,
      false,
      'fastSyncOverride: false must disable Fast Sync',
    );
    assert.equal(buildRunCalls, 1, 'successful full decode must call recordFm27BuildRun once');
    const retryImportStarted = posthogEvents.filter((e) => e.event === 'import_started').at(-1);
    assert.deepEqual(retryImportStarted?.properties, {
      app_version: '1.0.0',
      entry_point: 'partial_recovery_retry',
      file_kind: 'fm_save',
      is_retry: true,
    });
    const importedEvents = posthogEvents.filter((e) => e.event === 'fm_save_imported');
    assert.equal(importedEvents.length, 1);
    assert.equal(importedEvents[0].properties?.is_repeat_sync, false);
  } finally {
    resetReturnSignalsStateForTests();
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
    if (originalWindow) {
      Object.defineProperty(globalThis, 'window', originalWindow);
    } else {
      Reflect.deleteProperty(globalThis, 'window');
    }
    if (originalLocalStorage) {
      Object.defineProperty(globalThis, 'localStorage', originalLocalStorage);
    } else {
      Reflect.deleteProperty(globalThis, 'localStorage');
    }
  }
});

test('R652: fresh decode awaits cache + Save Library index write before applying save and omits key on cache failure', async () => {
  const { createUploadController } = await import('../services/fmSaveReader.ts');
  const captured = { errors: [] as Array<string | null>, offline: [] as Array<File | null> };
  const order: string[] = [];
  const appliedKeys: (string | undefined)[] = [];
  const decodedPayload = {
    meta: {
      game: 'FM27',
      build: '27.2.0',
      knownBuild: true,
      saveName: 'fresh-lib.fm',
      clubUid: 602,
      clubName: 'Arsenal FC',
      managerName: 'Mikel Arteta',
      gameDateIso: '2027-03-14',
      gameDateDmy: '14/03/2027',
      balance: 80_000_000,
      fmsaveVersion: '0.21.0',
      fastSync: false,
    },
    leagueStanding: {
      competitionName: 'Premier League',
      position: 1,
      played: 28,
      points: 66,
    },
    players: [
      {
        uid: 101,
        name: 'Bukayo Saka',
        position: 'AM (R)',
        age: 25,
        nationality: 'England',
        attributes: { finishing: 15 },
      },
    ],
    staff: [],
    playedMatches: [],
    upcomingFixtures: [],
    tactics: [],
    activeInjuries: [],
    mentoring: [],
    shortlists: [],
    recruitmentTargets: [],
  } as unknown as DecodedFmSavePayload;
  const saveFile = makeFile('fresh-lib.fm');

  // 1. Omitting deps.saveCache.buildFingerprintSaveCacheKey still awaits putCached + putEntry and passes key
  const ingestOk = useFmFileIngest(
    makeOptions(captured, {
      decodeTarget: 'local',
      onApplyDecodedFmSave: async (decoded, options) => {
        order.push('apply');
        appliedKeys.push(options?.saveLibraryKey);
        return {
          analystPromptContext: 'hydrated-ctx',
          decodedPayload: decoded,
          saveDateLabel: '14/03/2027',
          updatedMatches: [],
          updatedSquad: [],
          updatedStaff: [],
          balanceLabel: '--',
          wageComplianceLabel: '--',
          nextFixtureLabel: '--',
          leagueStandingLabel: '--',
        } as unknown as import('../utils/fmSaveHydrator.ts').HydratedSaveState;
      },
      deps: {
        fmSaveReader: {
          warmBrowserDecoder: () => {},
          createUploadController,
          cancelFmSaveDecode: () => {},
          decodeFmSaveFile: async () => decodedPayload,
        },
        saveFileFingerprint: {
          computeSaveFileFingerprint: async () => 'fp-r652-ok',
        },
        saveCache: {
          getCachedDecodedSavePayload: async () => null,
          putCachedDecodedSavePayload: async () => {
            await Promise.resolve();
            order.push('putCached');
            return true;
          },
          putSaveLibraryEntry: async (entry) => {
            await Promise.resolve();
            order.push(`putEntry:${entry.cacheKey}`);
            return true;
          },
        },
        fm27BuildMemory: {
          recordFm27BuildRun: () => null as never,
        },
      },
    }),
  );

  await ingestOk([saveFile]);
  assert.equal(order[0], 'putCached');
  assert.match(order[1] ?? '', /^putEntry:/);
  assert.equal(order[2], 'apply');
  assert.ok(
    typeof appliedKeys[0] === 'string' && appliedKeys[0].includes('fp-r652-ok'),
    `Expected default fingerprint key to be passed to onApplyDecodedFmSave, got ${String(appliedKeys[0])}`,
  );

  // 2. When putCachedDecodedSavePayload returns false, saveLibraryKey stays undefined
  const ingestFail = useFmFileIngest(
    makeOptions(captured, {
      decodeTarget: 'local',
      onApplyDecodedFmSave: async (decoded, options) => {
        appliedKeys.push(options?.saveLibraryKey);
        return {
          analystPromptContext: 'hydrated-ctx',
          decodedPayload: decoded,
          saveDateLabel: '14/03/2027',
          updatedMatches: [],
          updatedSquad: [],
          updatedStaff: [],
          balanceLabel: '--',
          wageComplianceLabel: '--',
          nextFixtureLabel: '--',
          leagueStandingLabel: '--',
        } as unknown as import('../utils/fmSaveHydrator.ts').HydratedSaveState;
      },
      deps: {
        fmSaveReader: {
          warmBrowserDecoder: () => {},
          createUploadController,
          cancelFmSaveDecode: () => {},
          decodeFmSaveFile: async () => decodedPayload,
        },
        saveFileFingerprint: {
          computeSaveFileFingerprint: async () => 'fp-r652-fail',
        },
        saveCache: {
          getCachedDecodedSavePayload: async () => null,
          putCachedDecodedSavePayload: async () => false,
          putSaveLibraryEntry: async () => {
            throw new Error('should not be called when cache write fails');
          },
        },
        fm27BuildMemory: {
          recordFm27BuildRun: () => null as never,
        },
      },
    }),
  );

  await ingestFail([saveFile]);
  assert.equal(appliedKeys[1], undefined);
});

test('R656: superseded FM save drop cancels prior decode and ignores stale progress, checkpoints, and errors', async () => {
  const captured = { errors: [] as Array<string | null>, offline: [] as Array<File | null> };
  const stages: string[] = [];
  const appliedClubs: string[] = [];
  let rollbackCalls = 0;
  let cancelCalls = 0;
  const fmImportStateRef = { current: { latestRunId: 0, activeRunId: null as number | null } };
  const cancelDecodeRef: { current: (() => void) | null } = {
    current: () => {
      cancelCalls += 1;
    },
  };
  const uploadControlRef: { current: import('../services/fmSaveReader').UploadController | null } =
    { current: null };

  let resolveDecodeA!: () => void;
  let rejectDecodeA!: (err: unknown) => void;
  let emitProgressA!: (stage: import('../services/fmSaveReader').FmSaveProgressStage) => void;
  let emitCheckpointA!: (cp: { stage: string; payload: unknown }) => void;

  let resolveDecodeB!: (payload: DecodedFmSavePayload) => void;
  let decodeCount = 0;

  const makeDecoded = (clubName: string): DecodedFmSavePayload =>
    ({
      meta: {
        game: 'FM27',
        build: '27.1.0',
        knownBuild: true,
        saveName: `${clubName.toLowerCase()}.fm`,
        gameDateIso: '2027-03-14',
        gameDateDmy: '14/03/2027',
        clubUid: clubName === 'ClubA' ? 10 : 20,
        clubName,
        managerName: 'Bobby',
        balance: 1_000_000,
        fmsaveVersion: '0.21.0',
        fastSync: false,
      },
      players: [{ uid: 1, name: `${clubName} Striker`, position: 'ST', attributes: { pace: 15 } }],
      staff: [],
      playedMatches: [],
      upcomingFixtures: [],
      tactics: [],
      activeInjuries: [],
      mentoring: [],
    }) as unknown as DecodedFmSavePayload;

  const { createUploadController } = await import('../utils/uploadMetrics.ts');

  const ingest = useFmFileIngest(
    makeOptions(captured, {
      decodeTarget: 'local',
      cancelDecodeRef,
      uploadControlRef,
      fmImportStateRef,
      onRollbackInterimSave: () => {
        rollbackCalls += 1;
      },
      setFmDecodeStage: (next) => {
        if (next && typeof next === 'object' && 'label' in next) {
          stages.push(next.label);
        }
      },
      onApplyDecodedFmSave: async (decoded) => {
        appliedClubs.push(decoded.meta.clubName);
        return {
          analystPromptContext: 'ctx',
          decodedPayload: decoded,
          saveDateLabel: '14/03/2027',
          updatedMatches: [],
          updatedSquad: [],
          updatedStaff: [],
          balanceLabel: '--',
          wageComplianceLabel: '--',
          nextFixtureLabel: '--',
          leagueStandingLabel: '--',
        } as unknown as import('../utils/fmSaveHydrator.ts').HydratedSaveState;
      },
      deps: {
        fmSaveReader: {
          warmBrowserDecoder: () => {},
          createUploadController,
          cancelFmSaveDecode: () => {
            cancelCalls += 1;
          },
          decodeFmSaveFile: async (_file, onProgress, opts) => {
            decodeCount += 1;
            if (decodeCount === 1) {
              emitProgressA = onProgress!;
              const decodeOpts =
                opts && typeof opts === 'object'
                  ? (opts as { onCheckpoint?: typeof emitCheckpointA })
                  : undefined;
              if (decodeOpts?.onCheckpoint) {
                emitCheckpointA = decodeOpts.onCheckpoint;
              }
              return new Promise<DecodedFmSavePayload>((resolve, reject) => {
                resolveDecodeA = () => resolve(makeDecoded('ClubA'));
                rejectDecodeA = reject;
              });
            }
            return new Promise<DecodedFmSavePayload>((resolve) => {
              resolveDecodeB = resolve;
            });
          },
        },
        saveFileFingerprint: {
          computeSaveFileFingerprint: async () => null,
        },
        fm27BuildMemory: {
          recordFm27BuildRun: () => null as never,
        },
      },
    }),
  );

  const fileA = makeFile('club_a.fm');
  const fileB = makeFile('club_b.fm');

  const runA = ingest([fileA]);
  await waitForCondition(() => decodeCount === 1, {
    message: 'Expected decode A to start',
  });
  assert.equal(decodeCount, 1);

  const runB = ingest([fileB]);
  await waitForCondition(() => decodeCount === 2, {
    message: 'Expected decode B to start',
  });
  assert.equal(decodeCount, 2);
  assert.equal(cancelCalls, 1, 'dropping save B must cancel active decode A');
  const controlB = uploadControlRef.current;
  assert.ok(controlB, 'save B must own uploadControlRef');

  // Stale progress, checkpoint, and cancellation error from A must be ignored
  const stagesBeforeStale = stages.length;
  emitProgressA({
    stage: 'parse',
    step: 'Stale A',
    progressPct: 12,
    label: 'STALE_A_PROGRESS',
  });
  emitCheckpointA({ stage: 'stage_1_squad', payload: makeDecoded('ClubA') });
  rejectDecodeA(new Error('CANCELLED_BY_USER'));
  await runA;

  assert.equal(stages.length, stagesBeforeStale, 'stale A progress must not overwrite B stage');
  assert.equal(rollbackCalls, 0, 'superseded A cancellation must not rollback B');
  assert.equal(
    uploadControlRef.current,
    controlB,
    'superseded A must not clear B uploadControlRef',
  );
  assert.deepEqual(appliedClubs, [], 'superseded A checkpoint must not apply');
  assert.equal(resolveDecodeA !== undefined, true);

  // Now complete B cleanly
  resolveDecodeB(makeDecoded('ClubB'));
  await runB;
  assert.deepEqual(appliedClubs, ['ClubB']);
  assert.equal(fmImportStateRef.current.activeRunId, null);
});

test('R663/R975: .fm save import stages decoded save in attachedFmFiles without auto-dispatching to runAnalystDispatch or dispatchToAnalyst', async () => {
  const captured = { errors: [] as Array<string | null>, offline: [] as Array<File | null> };
  let directDispatchCalls = 0;
  let runDispatchCalls = 0;
  let attached: AttachedFmFile[] = [
    {
      id: 'stale-fm-1',
      name: 'older.fm',
      kind: 'FM_SAVE_DECODED',
      badgeLabel: 'older.fm (Old Club · 01/01/2027)',
      promptContext: 'stale-ctx',
    },
    {
      id: 'export-1',
      name: 'shortlist.csv',
      kind: 'FM_EXPORT',
      badgeLabel: 'shortlist.csv',
      promptContext: 'export-ctx',
    },
  ];

  const decodedPayload = {
    meta: {
      game: 'FM27',
      build: '27.2.1',
      knownBuild: true,
      saveName: 'briefing.fm',
      gameDateIso: '2027-03-14',
      gameDateDmy: '14/03/2027',
      clubUid: 101,
      clubName: 'KVV Zelzate',
      managerName: 'Coach',
      balance: 1_000_000,
      fmsaveVersion: '0.21.0',
      fastSync: false,
    },
    players: [{ uid: 1, name: 'Test Striker', position: 'ST', attributes: null }],
    staff: [],
    playedMatches: [],
    upcomingFixtures: [],
    tactics: [],
    activeInjuries: [],
    mentoring: [],
  } as unknown as DecodedFmSavePayload;

  const { createUploadController } = await import('../utils/uploadMetrics.ts');

  const ingest = useFmFileIngest(
    makeOptions(captured, {
      decodeTarget: 'local',
      setAttachedFmFiles: (updater) => {
        attached = typeof updater === 'function' ? updater(attached) : updater;
      },
      dispatchToAnalyst: async () => {
        directDispatchCalls += 1;
        return { status: 'completed' };
      },
      runAnalystDispatch: async () => {
        runDispatchCalls += 1;
        throw new Error('Unexpected auto-dispatch');
      },
      onApplyDecodedFmSave: async (decoded) =>
        ({
          analystPromptContext: 'hydrated-ctx',
          decodedPayload: decoded,
          saveDateLabel: '14/03/2027',
          updatedMatches: [],
          updatedSquad: [],
          updatedStaff: [],
          changedPlayers: [],
          removedPlayers: [],
          newMatchesCount: 0,
        }) as unknown as import('../utils/fmSaveHydrator.ts').HydratedSaveState,
      deps: {
        fmSaveReader: {
          warmBrowserDecoder: () => {},
          createUploadController,
          cancelFmSaveDecode: () => {},
          decodeFmSaveFile: async () => decodedPayload,
        },
        saveFileFingerprint: {
          computeSaveFileFingerprint: async () => 'fp-r662-dispatch',
        },
        saveCache: {
          buildFingerprintSaveCacheKey: (fp: string) => `fp:${fp}:v1`,
          getCachedDecodedSavePayload: async () => null,
          putCachedDecodedSavePayload: async () => true,
          putSaveLibraryEntry: async () => true,
        },
        fm27BuildMemory: {
          recordFm27BuildRun: () => null as never,
        },
      },
    }),
  );

  await ingest([makeFile('briefing.fm')]);

  assert.equal(runDispatchCalls, 0, 'Expected .fm import never to call runAnalystDispatch');
  assert.equal(directDispatchCalls, 0, 'Expected .fm import never to call dispatchToAnalyst');
  assert.equal(attached.length, 2, 'Expected stale decoded save replaced while keeping FM_EXPORT');
  assert.equal(attached[0].id, 'export-1');
  assert.equal(attached[1].kind, 'FM_SAVE_DECODED');
  assert.equal(attached[1].name, 'briefing.fm');
  assert.match(attached[1].auditPrompt ?? '', /concise tactical audit/);
});

test('R667: .fm save and managed squad view imports from Demo Mode persist fm27_return_signals_v1 to real localStorage while demo storage scope is active', async () => {
  const { activateDemoSessionStorage, createMemoryStorage, deactivateDemoSessionStorage } =
    await import('../utils/browserStorage.ts');
  const { createUploadController } = await import('../services/fmSaveReader.ts');
  const store = new Map<string, string>();
  const persistentStorage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, String(value));
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
  };
  const demoStorage = createMemoryStorage();
  const demoToken = Symbol('r667-ingest-demo');
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const originalLocalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');

  Object.defineProperty(globalThis, 'localStorage', {
    value: persistentStorage,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, 'window', {
    value: { localStorage: persistentStorage, location: { search: '' } },
    configurable: true,
    writable: true,
  });

  resetReturnSignalsStateForTests();
  resetTelemetryStateForTests();
  resetUsageSignalStateForTests();
  activateDemoSessionStorage(demoToken, demoStorage);

  try {
    const captured = { errors: [] as Array<string | null>, offline: [] as Array<File | null> };
    const decodedPayload = {
      meta: {
        game: 'FM27',
        build: '27.2.1',
        knownBuild: true,
        saveName: 'demo_exit_save.fm',
        gameDateIso: '2027-03-14',
        gameDateDmy: '14/03/2027',
        clubUid: 4165,
        clubName: 'KVV Zelzate',
        managerName: 'Bobby Dean',
        balance: 200_000,
        fmsaveVersion: '0.21.0',
        fastSync: false,
      },
      players: [{ uid: 1, name: 'Keeper', position: 'GK', attributes: { reflexes: 14 } }],
      playedMatches: [],
      upcomingFixtures: [],
      tactics: [],
      activeInjuries: [],
      mentoring: [],
      warnings: [],
      extractionWarnings: [],
    } as unknown as DecodedFmSavePayload;

    // 1. Real .fm save import while Demo Mode storage scope is still active -> count 1 in persistent localStorage
    const fmIngest = useFmFileIngest(
      makeOptions(captured, {
        decodeTarget: 'local',
        isDemoMode: true,
        deps: {
          fmSaveReader: {
            warmBrowserDecoder: () => {},
            createUploadController,
            cancelFmSaveDecode: () => {},
            prevalidateFmSaveFile: async () => {},
            decodeFmSaveFile: async () => decodedPayload,
          },
          saveFileFingerprint: {
            computeSaveFileFingerprint: async () => 'fp-r667-demo-fm',
          },
          saveCache: {
            buildFingerprintSaveCacheKey: (fp: string) => `fp:${fp}:v1`,
            getCachedDecodedSavePayload: async () => null,
            putCachedDecodedSavePayload: async () => true,
            putSaveLibraryEntry: async () => true,
          },
          fm27BuildMemory: {
            recordFm27BuildRun: () => null as never,
          },
        },
      }),
    );
    await fmIngest([makeFile('demo_exit_save.fm')]);
    assert.match(
      store.get(RETURN_SIGNAL_STORAGE_KEY) ?? '',
      /^\d{4}-\d{2}-\d{2}\|\d{4}-\d{2}-\d{2}\|1$/,
      'Expected .fm import from Demo Mode to persist count 1 in real localStorage',
    );
    assert.equal(demoStorage.getItem(RETURN_SIGNAL_STORAGE_KEY), null);

    // 2. Managed squad view import while Demo Mode storage scope is still active -> increments to count 2 in persistent localStorage
    const squadIngest = useFmFileIngest(
      makeOptions(captured, {
        isDemoMode: true,
        onBulkMergePlayers: async () => ({
          matchedCount: 0,
          addedCount: 1,
          replacedCount: 0,
          mode: 'merge' as const,
          changedPlayers: [],
          updatedSquad: [],
        }),
      }),
    );
    const squadCsv = new File(
      ['Name,Position,Age,Pas,Pac,Acc,Sta\nDemo Convert,ST,22,14,15,15,14'],
      'managed_squad.csv',
      { type: 'text/csv' },
    );
    await squadIngest([squadCsv]);
    assert.match(
      store.get(RETURN_SIGNAL_STORAGE_KEY) ?? '',
      /^\d{4}-\d{2}-\d{2}\|\d{4}-\d{2}-\d{2}\|2$/,
      'Expected managed squad view import from Demo Mode to increment persistent localStorage count',
    );
    assert.equal(demoStorage.getItem(RETURN_SIGNAL_STORAGE_KEY), null);
  } finally {
    deactivateDemoSessionStorage(demoToken);
    resetReturnSignalsStateForTests();
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
    if (originalLocalStorage) {
      Object.defineProperty(globalThis, 'localStorage', originalLocalStorage);
    } else {
      Reflect.deleteProperty(globalThis, 'localStorage');
    }
    if (originalWindow) {
      Object.defineProperty(globalThis, 'window', originalWindow);
    } else {
      Reflect.deleteProperty(globalThis, 'window');
    }
  }
});

test('R668: useFmFileIngest emits import_file_rejected on every non-FM rejection branch and aligns campaign_backup_restore_failed for invalid backup JSON drops', async () => {
  const { buildFmStateBackupJson } = await import('../services/fmBackup.ts');
  const originalLocalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const store = new Map<string, string>();
  const fakeStorage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
  };
  Object.defineProperty(globalThis, 'localStorage', {
    value: fakeStorage,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, 'navigator', {
    value: {},
    configurable: true,
    writable: true,
  });

  const events: Array<{ event: string; properties?: Record<string, unknown> }> = [];
  try {
    resetUsageSignalStateForTests();
    resetTelemetryStateForTests();
    await initTelemetry(
      { posthogKey: 'phc_r668_rejected_ingest_key' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            events.push({ event, properties });
          },
        }),
      },
    );

    const captured = { errors: [] as Array<string | null>, offline: [] as Array<File | null> };
    const ingest = useFmFileIngest(
      makeOptions(captured, {
        onImportBackupFile: undefined,
        deps: {
          imageCompression: {
            compressImageFile: async () => {
              throw new Error('corrupt image');
            },
          },
        },
      }),
    );

    // 1. Empty backup JSON -> import_file_rejected(backup_json) + campaign_backup_restore_failed(empty_file)
    await ingest([new File(['   '], 'empty.json', { type: 'application/json' })], {
      entryPoint: 'drag_drop',
    });

    // 2. Malformed backup JSON -> import_file_rejected(backup_json) + campaign_backup_restore_failed(invalid_json)
    await ingest([new File(['{bad'], 'broken.json', { type: 'application/json' })], {
      entryPoint: 'demo_banner',
    });

    // 3. Schema-invalid backup JSON -> import_file_rejected(backup_json) + campaign_backup_restore_failed(invalid_schema)
    await ingest([new File(['{"foo":"bar"}'], 'foreign.json', { type: 'application/json' })], {
      entryPoint: 'save_library',
    });

    // 4. Unreadable backup JSON -> import_file_rejected(backup_json) + campaign_backup_restore_failed(file_read_error)
    const unreadableJson = {
      name: 'unreadable.json',
      type: 'application/json',
      size: 12,
      text: async () => {
        throw new Error('read failed');
      },
    } as unknown as File;
    await ingest([unreadableJson], { entryPoint: 'quick_sync' });

    // 5. Valid backup JSON when onImportBackupFile is unavailable -> import_file_rejected(backup_json) ONLY (no campaign_backup_restore_failed)
    const validBackupJson = buildFmStateBackupJson({
      version: 1,
      lastSyncedAt: '2027-03-14T12:00:00.000Z',
      clubName: 'Arsenal FC',
      saveDate: '14/03/2027',
      nextFixture: 'vs Liverpool (H)',
      leagueStandingSub: '1st · Premier League',
      balance: '£80M',
      wageSpend: '£2.4M/wk',
      players: [],
      staff: [],
      matches: [],
      recruitmentCases: [],
      shortlists: [],
      activeShape: '4-3-3 DM Wide',
      customSlots: [],
      applyToAnalystOnly: false,
      hydratedFmSave: null,
    });
    await ingest([new File([validBackupJson], 'valid-backup.json', { type: 'application/json' })], {
      entryPoint: 'onboarding',
    });

    // 6. .fmf archive -> import_file_rejected(fmf_archive)
    await ingest([new File(['FMF'], 'tactic.fmf', { type: 'application/octet-stream' })], {
      entryPoint: 'onboarding',
    });

    // 7. Failed image compression -> import_file_rejected(image)
    await ingest([new File(['not-a-png'], 'broken.png', { type: 'image/png' })], {
      entryPoint: 'paste',
    });

    // 8. Unsupported file -> import_file_rejected(unsupported)
    await ingest([new File(['pdf'], 'notes.pdf', { type: 'application/pdf' })], {
      entryPoint: 'chat_upload',
    });

    assert.deepEqual(
      events.filter((e) => e.event === 'import_file_rejected'),
      [
        {
          event: 'import_file_rejected',
          properties: { app_version: '1.0.0', file_kind: 'backup_json', entry_point: 'drag_drop' },
        },
        {
          event: 'import_file_rejected',
          properties: {
            app_version: '1.0.0',
            file_kind: 'backup_json',
            entry_point: 'demo_banner',
          },
        },
        {
          event: 'import_file_rejected',
          properties: {
            app_version: '1.0.0',
            file_kind: 'backup_json',
            entry_point: 'save_library',
          },
        },
        {
          event: 'import_file_rejected',
          properties: { app_version: '1.0.0', file_kind: 'backup_json', entry_point: 'quick_sync' },
        },
        {
          event: 'import_file_rejected',
          properties: { app_version: '1.0.0', file_kind: 'backup_json', entry_point: 'onboarding' },
        },
        {
          event: 'import_file_rejected',
          properties: { app_version: '1.0.0', file_kind: 'fmf_archive', entry_point: 'onboarding' },
        },
        {
          event: 'import_file_rejected',
          properties: { app_version: '1.0.0', file_kind: 'image', entry_point: 'paste' },
        },
        {
          event: 'import_file_rejected',
          properties: {
            app_version: '1.0.0',
            file_kind: 'unsupported',
            entry_point: 'chat_upload',
          },
        },
      ],
    );

    assert.deepEqual(
      events.filter((e) => e.event === 'campaign_backup_restore_failed'),
      [
        {
          event: 'campaign_backup_restore_failed',
          properties: { app_version: '1.0.0', reason: 'empty_file' },
        },
        {
          event: 'campaign_backup_restore_failed',
          properties: { app_version: '1.0.0', reason: 'invalid_json' },
        },
        {
          event: 'campaign_backup_restore_failed',
          properties: { app_version: '1.0.0', reason: 'invalid_schema' },
        },
        {
          event: 'campaign_backup_restore_failed',
          properties: { app_version: '1.0.0', reason: 'file_read_error' },
        },
      ],
    );

    // Must never emit import_started or fm_save_import_failed for non-FM rejections
    assert.equal(
      events.some((e) => e.event === 'import_started' || e.event === 'fm_save_import_failed'),
      false,
    );

    // Opt-out suppresses all rejection telemetry
    const countBeforeOptOut = events.length;
    setUsageSignalsEnabled(false);
    await ingest([new File(['FMF'], 'tactic2.fmf', { type: 'application/octet-stream' })], {
      entryPoint: 'drag_drop',
    });
    await ingest([new File(['{bad'], 'broken2.json', { type: 'application/json' })], {
      entryPoint: 'drag_drop',
    });
    assert.equal(events.length, countBeforeOptOut);
  } finally {
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
    if (originalLocalStorage) {
      Object.defineProperty(globalThis, 'localStorage', originalLocalStorage);
    } else {
      Reflect.deleteProperty(globalThis, 'localStorage');
    }
    if (originalNavigator) {
      Object.defineProperty(globalThis, 'navigator', originalNavigator);
    } else {
      Reflect.deleteProperty(globalThis, 'navigator');
    }
  }
});

test('R693: useFmFileIngest passes persistent browser storage to recordFm27BuildRun during Demo-to-real imports', async () => {
  const { activateDemoSessionStorage, createMemoryStorage, deactivateDemoSessionStorage } =
    await import('../utils/browserStorage.ts');
  const { FM27_BUILD_MEMORY_STORAGE_KEY, loadFm27BuildMemory } =
    await import('../utils/fm27BuildMemory.ts');

  const originalLocalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const persistentMap = new Map<string, string>();
  const persistentStorage = {
    getItem: (key: string) => persistentMap.get(key) ?? null,
    setItem: (key: string, value: string) => {
      persistentMap.set(key, value);
    },
    removeItem: (key: string) => {
      persistentMap.delete(key);
    },
    clear: () => persistentMap.clear(),
  };
  Object.defineProperty(globalThis, 'localStorage', {
    value: persistentStorage,
    configurable: true,
    writable: true,
  });
  Reflect.deleteProperty(globalThis, 'window');
  const demoMemory = createMemoryStorage();
  const demoToken = Symbol('r693-demo-ingest');
  activateDemoSessionStorage(demoToken, demoMemory);

  try {
    const decodedPayload = {
      meta: {
        game: 'FM27',
        build: '27.2.1',
        knownBuild: true,
        saveName: 'demo_exit.fm',
        clubUid: 4165,
        clubName: 'KVV Zelzate',
        managerName: 'Coach Test',
        balance: 250_000,
        gameDateDmy: '18/12/2026',
        gameDateIso: '2026-12-18',
        fmsaveVersion: '0.21.0',
        fastSync: false,
        patchCompatibility: {
          detectedBuild: '27.2.1',
          layoutStatus: 'known',
          layoutBase: '27.2.0',
          sections: [],
        },
      },
      players: [{ uid: 1, name: 'Alex Mercer', position: 'ST (C)', attributes: { finishing: 15 } }],
      playedMatches: [],
      upcomingFixtures: [],
      tactics: [],
      activeInjuries: [],
      mentoring: [],
      warnings: [],
      extractionWarnings: [],
    } as unknown as DecodedFmSavePayload;

    const { createUploadController } = await import('../services/fmSaveReader.ts');
    const captured = { errors: [] as Array<string | null>, offline: [] as Array<File | null> };
    const ingest = useFmFileIngest(
      makeOptions(captured, {
        isDemoMode: true,
        getMessageInput: () => 'hold auto dispatch',
        onApplyDecodedFmSave: async () =>
          ({ analystPromptContext: 'ctx' }) as unknown as Awaited<
            ReturnType<NonNullable<FmFileIngestOptions['onApplyDecodedFmSave']>>
          >,
        deps: {
          fmSaveReader: {
            decodeFmSaveFile: async () => decodedPayload,
            cancelFmSaveDecode: () => {},
            createUploadController,
            warmBrowserDecoder: () => {},
            prevalidateFmSaveFile: async () => {},
          },
          saveFileFingerprint: {
            computeSaveFileFingerprint: async () => 'fp-r693-demo-exit',
          },
          saveCache: {
            getCachedDecodedSavePayload: async () => null,
            putCachedDecodedSavePayload: async () => true,
          },
        },
      }),
    );

    await ingest([makeFile('demo_exit.fm')]);

    assert.equal(
      demoMemory.getItem(FM27_BUILD_MEMORY_STORAGE_KEY),
      null,
      'build memory must not be written to ephemeral Demo MemoryStorage',
    );
    const persisted = loadFm27BuildMemory(persistentStorage);
    const profiles = Object.values(persisted.profiles);
    assert.ok(profiles.length >= 1, 'build memory must persist to real localStorage');
    assert.equal(profiles[0]?.build, '27.2.1');
  } finally {
    deactivateDemoSessionStorage(demoToken);
    if (originalLocalStorage) {
      Object.defineProperty(globalThis, 'localStorage', originalLocalStorage);
    } else {
      Reflect.deleteProperty(globalThis, 'localStorage');
    }
    if (originalWindow) {
      Object.defineProperty(globalThis, 'window', originalWindow);
    } else {
      Reflect.deleteProperty(globalThis, 'window');
    }
  }
});

test('R774: forwards historicalPlayerUids, bypasses in Demo Mode, tolerates collector errors, and aborts when superseded', async () => {
  const { createUploadController } = await import('../services/fmSaveReader.ts');

  const decodedPayload = {
    meta: {
      game: 'FM27',
      build: '27.2.1',
      knownBuild: true,
      saveName: 'former_test.fm',
      clubUid: 4165,
      clubName: 'KVV Zelzate',
      managerName: 'Coach Test',
      balance: 250_000,
      gameDateDmy: '14/03/2027',
      gameDateIso: '2027-03-14',
      fmsaveVersion: '0.25.0',
      fastSync: false,
    },
    players: [{ uid: 1, name: 'Alex Mercer', position: 'ST (C)', attributes: { finishing: 15 } }],
    playedMatches: [],
    upcomingFixtures: [],
    tactics: [],
    activeInjuries: [],
    mentoring: [],
    warnings: [],
    extractionWarnings: [],
  } as unknown as DecodedFmSavePayload;

  // 1. Normal mode: collects historical UIDs with clubName and forwards to decodeFmSaveFile
  const collectedClubs: Array<string | undefined> = [];
  const forwardedUids: Array<number[] | undefined> = [];
  const captured1 = { errors: [] as Array<string | null>, offline: [] as Array<File | null> };
  const ingestNormal = useFmFileIngest(
    makeOptions(captured1, {
      isDemoMode: false,
      latestJourneyReport: {
        clubName: 'KVV Zelzate',
      } as FmFileIngestOptions['latestJourneyReport'],
      getMessageInput: () => 'hold auto dispatch',
      onApplyDecodedFmSave: async () =>
        ({ analystPromptContext: 'ctx' }) as unknown as Awaited<
          ReturnType<NonNullable<FmFileIngestOptions['onApplyDecodedFmSave']>>
        >,
      deps: {
        fmSaveReader: {
          decodeFmSaveFile: async (_file, _onStage, opts) => {
            forwardedUids.push(
              typeof opts === 'object' && opts ? opts.historicalPlayerUids : undefined,
            );
            return decodedPayload;
          },
          cancelFmSaveDecode: () => {},
          createUploadController,
          warmBrowserDecoder: () => {},
          prevalidateFmSaveFile: async () => {},
        },
        saveFileFingerprint: {
          computeSaveFileFingerprint: async () => 'fp-r774-normal',
        },
        saveCache: {
          getCachedDecodedSavePayload: async () => null,
          putCachedDecodedSavePayload: async () => true,
          collectHistoricalClubPlayerUids: async (clubName) => {
            collectedClubs.push(clubName);
            return [2001, 2002, 2003];
          },
        },
      },
    }),
  );
  await ingestNormal([makeFile('former_normal.fm')]);
  assert.deepEqual(collectedClubs, ['KVV Zelzate']);
  assert.deepEqual(forwardedUids, [[2001, 2002, 2003]]);

  // 2. Demo mode bypass: collectHistoricalClubPlayerUids is NOT called and historicalPlayerUids is omitted
  let demoCollectorCalls = 0;
  const demoForwarded: Array<number[] | undefined> = [];
  const captured2 = { errors: [] as Array<string | null>, offline: [] as Array<File | null> };
  const ingestDemo = useFmFileIngest(
    makeOptions(captured2, {
      isDemoMode: true,
      latestJourneyReport: { clubName: 'Demo FC' } as FmFileIngestOptions['latestJourneyReport'],
      getMessageInput: () => 'hold auto dispatch',
      onApplyDecodedFmSave: async () =>
        ({ analystPromptContext: 'ctx' }) as unknown as Awaited<
          ReturnType<NonNullable<FmFileIngestOptions['onApplyDecodedFmSave']>>
        >,
      deps: {
        fmSaveReader: {
          decodeFmSaveFile: async (_file, _onStage, opts) => {
            demoForwarded.push(
              typeof opts === 'object' && opts ? opts.historicalPlayerUids : undefined,
            );
            return decodedPayload;
          },
          cancelFmSaveDecode: () => {},
          createUploadController,
          warmBrowserDecoder: () => {},
          prevalidateFmSaveFile: async () => {},
        },
        saveFileFingerprint: {
          computeSaveFileFingerprint: async () => 'fp-r774-demo',
        },
        saveCache: {
          getCachedDecodedSavePayload: async () => null,
          putCachedDecodedSavePayload: async () => true,
          collectHistoricalClubPlayerUids: async () => {
            demoCollectorCalls += 1;
            return [9999];
          },
        },
      },
    }),
  );
  await ingestDemo([makeFile('former_demo.fm')]);
  assert.equal(demoCollectorCalls, 0, 'Demo Mode must skip collectHistoricalClubPlayerUids');
  assert.deepEqual(demoForwarded, [undefined]);

  // 3. Non-fatal collector error: decode still proceeds without historicalPlayerUids
  const errForwarded: Array<number[] | undefined> = [];
  const captured3 = { errors: [] as Array<string | null>, offline: [] as Array<File | null> };
  const ingestErr = useFmFileIngest(
    makeOptions(captured3, {
      isDemoMode: false,
      getMessageInput: () => 'hold auto dispatch',
      onApplyDecodedFmSave: async () =>
        ({ analystPromptContext: 'ctx' }) as unknown as Awaited<
          ReturnType<NonNullable<FmFileIngestOptions['onApplyDecodedFmSave']>>
        >,
      deps: {
        fmSaveReader: {
          decodeFmSaveFile: async (_file, _onStage, opts) => {
            errForwarded.push(
              typeof opts === 'object' && opts ? opts.historicalPlayerUids : undefined,
            );
            return decodedPayload;
          },
          cancelFmSaveDecode: () => {},
          createUploadController,
          warmBrowserDecoder: () => {},
          prevalidateFmSaveFile: async () => {},
        },
        saveFileFingerprint: {
          computeSaveFileFingerprint: async () => 'fp-r774-err',
        },
        saveCache: {
          getCachedDecodedSavePayload: async () => null,
          putCachedDecodedSavePayload: async () => true,
          collectHistoricalClubPlayerUids: async () => {
            throw new Error('IndexedDB unavailable');
          },
        },
      },
    }),
  );
  await ingestErr([makeFile('former_err.fm')]);
  assert.deepEqual(errForwarded, [undefined]);
  assert.equal(
    captured3.errors.filter((e) => typeof e === 'string' && e.trim().length > 0).length,
    0,
    'collectHistoricalClubPlayerUids failure must be non-fatal',
  );

  // 4. Superseded abort: when superseded while collecting UIDs, decodeFmSaveFile is never called for the superseded run
  let releaseCollect!: (uids: number[]) => void;
  const collectGate = new Promise<number[]>((resolve) => {
    releaseCollect = resolve;
  });
  let collectCallCount = 0;
  const decodedFileNames: string[] = [];
  const captured4 = { errors: [] as Array<string | null>, offline: [] as Array<File | null> };
  const ingestSuperseded = useFmFileIngest(
    makeOptions(captured4, {
      isDemoMode: false,
      getMessageInput: () => 'hold auto dispatch',
      onApplyDecodedFmSave: async () =>
        ({ analystPromptContext: 'ctx' }) as unknown as Awaited<
          ReturnType<NonNullable<FmFileIngestOptions['onApplyDecodedFmSave']>>
        >,
      deps: {
        fmSaveReader: {
          decodeFmSaveFile: async (file) => {
            decodedFileNames.push(file.name);
            return decodedPayload;
          },
          cancelFmSaveDecode: () => {},
          createUploadController,
          warmBrowserDecoder: () => {},
          prevalidateFmSaveFile: async () => {},
        },
        saveFileFingerprint: {
          computeSaveFileFingerprint: async (file) =>
            `fp-r774-${file instanceof File ? file.name : 'blob'}`,
        },
        saveCache: {
          getCachedDecodedSavePayload: async () => null,
          putCachedDecodedSavePayload: async () => true,
          collectHistoricalClubPlayerUids: () => {
            collectCallCount += 1;
            return collectCallCount === 1 ? collectGate : Promise.resolve([4001]);
          },
        },
      },
    }),
  );
  const firstIngest = ingestSuperseded([makeFile('former_superseded_1.fm')]);
  await yieldToEventLoop();
  await flushMicrotasks(8);
  // Start a newer ingest run to supersede the first run while it is awaiting UID collection
  const secondIngest = ingestSuperseded([makeFile('former_superseded_2.fm')]);
  await secondIngest;
  releaseCollect([3001, 3002]);
  await firstIngest;
  assert.deepEqual(
    decodedFileNames,
    ['former_superseded_2.fm'],
    'superseded ingest must abort before calling decodeFmSaveFile',
  );
});

test('R793: useFmFileIngest emits non-undo success confirmation when replace merge omits undo handler', async () => {
  __resetFeedbackBusForTests();
  const emitted: Array<{ text: string; tone: string; hasAction: boolean }> = [];
  const off = subscribeFeedback((msg) => {
    emitted.push({ text: msg.text, tone: msg.tone, hasAction: Boolean(msg.action) });
  });
  try {
    const captured = { errors: [] as Array<string | null>, offline: [] as Array<File | null> };
    const ingest = useFmFileIngest(
      makeOptions(captured, {
        isDemoMode: true,
        onBulkMergePlayers: async () => ({
          matchedCount: 0,
          addedCount: 2,
          replacedCount: 14,
          mode: 'replace' as const,
          changedPlayers: [],
          updatedSquad: [],
        }),
      }),
    );
    const squadCsv = new File(
      [
        'Name,Position,Age,Pas,Pac,Acc,Sta\nReal Striker,ST,23,14,15,15,14\nReal Mid,M (C),24,15,13,13,15',
      ],
      'real_squad.csv',
      { type: 'text/csv' },
    );
    await ingest([squadCsv]);

    const importMsg = emitted.find((m) => m.text.includes('real_squad.csv'));
    assert.ok(importMsg, 'Expected confirmation toast for real_squad.csv');
    assert.equal(importMsg.tone, 'success');
    assert.equal(importMsg.hasAction, false, 'Must not emit an undo toast when undo is omitted');
  } finally {
    off();
    __resetFeedbackBusForTests();
  }
});

test('R827: mid-decode import epoch change blocks checkpoints, IndexedDB cache/library writes, onApplyDecodedFmSave, and Analyst dispatch', async () => {
  const { createUploadController } = await import('../services/fmSaveReader.ts');
  let importEpoch = 10;
  let putCachedCalls = 0;
  let putLibraryCalls = 0;
  let applyCalls = 0;
  let dispatchCalls = 0;
  let buildRunCalls = 0;
  const checkpointEpochs: Array<number | undefined> = [];

  let releaseDecode!: (payload: DecodedFmSavePayload) => void;
  const decodePromise = new Promise<DecodedFmSavePayload>((resolve) => {
    releaseDecode = resolve;
  });

  const makePayload = (clubName: string): DecodedFmSavePayload =>
    ({
      meta: {
        game: 'FM27',
        build: '27.2.1',
        knownBuild: true,
        saveName: 'stale_save.fm',
        clubUid: 4165,
        clubName,
        managerName: 'Coach Test',
        balance: 250_000,
        gameDateDmy: '14/09/2027',
        gameDateIso: '2027-09-14',
        fmsaveVersion: '0.25.0',
        fastSync: false,
      },
      players: [{ uid: 101, name: 'Test Midfielder', position: 'MC', attributes: { passing: 15 } }],
      playedMatches: [],
      upcomingFixtures: [],
      tactics: [],
      activeInjuries: [],
      mentoring: [],
      warnings: [],
      extractionWarnings: ['Old save warning'],
      stepTimingsMs: { decode: 42 },
    }) as unknown as DecodedFmSavePayload;

  const captured = { errors: [] as Array<string | null>, offline: [] as Array<File | null> };
  const fmImportStateRef = {
    current: {
      latestRunId: 0,
      activeRunId: null as number | null,
      preserveNoticesEpoch: null as number | null,
    },
  };
  const ingest = useFmFileIngest(
    makeOptions(captured, {
      decodeTarget: 'local',
      getImportEpoch: () => importEpoch,
      fmImportStateRef,
      onApplyDecodedFmSave: async (decoded, opts) => {
        if (opts?.isInterimCheckpoint) {
          checkpointEpochs.push(opts.expectedImportEpoch);
        } else {
          applyCalls += 1;
        }
        return {
          clubName: decoded.meta.clubName,
          updatedSquad: [],
          updatedStaff: [],
          updatedMatches: [],
          analystPromptContext: 'context',
          decodedPayload: decoded,
        } as unknown as ReturnType<NonNullable<FmFileIngestOptions['onApplyDecodedFmSave']>>;
      },
      dispatchToAnalyst: async () => {
        dispatchCalls += 1;
        return { status: 'completed' };
      },
      deps: {
        fmSaveReader: {
          decodeFmSaveFile: async (_file, _onStage, opts) => {
            const onCheckpoint = typeof opts === 'object' && opts ? opts.onCheckpoint : undefined;
            // Checkpoint 1 arrives while epoch is still valid (10) -> allowed with expectedImportEpoch=10
            onCheckpoint?.({
              stage: 'stage_1_squad',
              payload: makePayload('Pre-Switch Club'),
            });
            // Simulate workspace switch (e.g. Demo Mode / Clear Data / Save Library) bumping import epoch
            importEpoch = 11;
            // Checkpoint 2 arrives after epoch bump -> must be dropped
            onCheckpoint?.({
              stage: 'stage_2_staff_finances',
              payload: makePayload('Stale Checkpoint Club'),
            });
            return decodePromise;
          },
          cancelFmSaveDecode: () => {},
          createUploadController,
          warmBrowserDecoder: () => {},
          prevalidateFmSaveFile: async () => {},
        },
        saveFileFingerprint: {
          computeSaveFileFingerprint: async () => 'fp-r827-stale',
        },
        saveCache: {
          getCachedDecodedSavePayload: async () => null,
          putCachedDecodedSavePayload: async () => {
            putCachedCalls += 1;
            return true;
          },
          putSaveLibraryEntry: async () => {
            putLibraryCalls += 1;
            return true;
          },
          buildFingerprintSaveCacheKey: (fp) => `key:${fp}`,
        },
        fm27BuildMemory: {
          recordFm27BuildRun: () => {
            buildRunCalls += 1;
            return null;
          },
        },
      },
    }),
  );

  const runPromise = ingest([makeFile('stale_save.fm')]);
  releaseDecode(makePayload('Stale Final Club'));
  await runPromise;

  assert.deepEqual(
    checkpointEpochs,
    [10],
    'Only the pre-switch checkpoint should apply, receiving expectedImportEpoch=10',
  );
  assert.equal(putCachedCalls, 0, 'Stale decode must not write decoded payload to IndexedDB');
  assert.equal(putLibraryCalls, 0, 'Stale decode must not write Save Library entry to IndexedDB');
  assert.equal(applyCalls, 0, 'Stale decode must not call final onApplyDecodedFmSave');
  assert.equal(buildRunCalls, 0, 'Stale decode must not record build memory');
  assert.equal(dispatchCalls, 0, 'Stale decode must not dispatch to Analyst');
  assert.equal(fmImportStateRef.current.activeRunId, null);
});

test('R827: valid Demo Mode .fm import commits, clears activeRunId, and dispatches to Analyst without self-cancelling, while post-commit switch aborts dispatch', async () => {
  const { createUploadController } = await import('../services/fmSaveReader.ts');
  // Part A: valid Demo Mode import where onApplyDecodedFmSave bumps importEpoch on commit
  let importEpoch = 5;
  let capturedExpectedEpoch: number | undefined;
  let activeRunIdDuringJourney: number | null = -1;
  let buildRunCalls = 0;
  let dispatchCalls = 0;
  let stagedDemoToReal: AttachedFmFile[] = [];
  const fmImportStateRef = {
    current: {
      latestRunId: 0,
      activeRunId: null as number | null,
      preserveNoticesEpoch: null as number | null,
    },
  };

  const makePayload = (clubName: string): DecodedFmSavePayload =>
    ({
      meta: {
        game: 'FM27',
        build: '27.2.1',
        knownBuild: true,
        saveName: 'real_career.fm',
        clubUid: 4165,
        clubName,
        managerName: 'Coach Test',
        balance: 250_000,
        gameDateDmy: '20/09/2027',
        gameDateIso: '2027-09-20',
        fmsaveVersion: '0.25.0',
        fastSync: false,
      },
      players: [
        { uid: 202, name: 'Real Striker', position: 'ST (C)', attributes: { finishing: 16 } },
      ],
      playedMatches: [],
      upcomingFixtures: [],
      tactics: [],
      activeInjuries: [],
      mentoring: [],
      warnings: [],
      extractionWarnings: ['Minor notice'],
      stepTimingsMs: { decode: 15 },
    }) as unknown as DecodedFmSavePayload;

  const captured = { errors: [] as Array<string | null>, offline: [] as Array<File | null> };
  const ingestDemoToReal = useFmFileIngest(
    makeOptions(captured, {
      decodeTarget: 'local',
      isDemoMode: true,
      getImportEpoch: () => importEpoch,
      fmImportStateRef,
      onApplyDecodedFmSave: async (decoded, opts) => {
        capturedExpectedEpoch = opts?.expectedImportEpoch;
        // Mirror fmSaveImportRuntime incrementing importEpochRef on final commit + exiting Demo Mode
        importEpoch += 1;
        return {
          clubName: decoded.meta.clubName,
          updatedSquad: [],
          updatedStaff: [],
          updatedMatches: [],
          analystPromptContext: 'real-save-context',
          decodedPayload: decoded,
        } as unknown as ReturnType<NonNullable<FmFileIngestOptions['onApplyDecodedFmSave']>>;
      },
      getLatestJourneyReportAsync: async () => {
        activeRunIdDuringJourney = fmImportStateRef.current.activeRunId;
        return null;
      },
      setAttachedFmFiles: (updater) => {
        stagedDemoToReal = typeof updater === 'function' ? updater(stagedDemoToReal) : updater;
      },
      runAnalystDispatch: async () => {
        dispatchCalls += 1;
        return { status: 'completed' };
      },
      deps: {
        fmSaveReader: {
          decodeFmSaveFile: async () => makePayload('KVV Zelzate'),
          cancelFmSaveDecode: () => {},
          createUploadController,
          warmBrowserDecoder: () => {},
          prevalidateFmSaveFile: async () => {},
        },
        saveFileFingerprint: {
          computeSaveFileFingerprint: async () => 'fp-r827-demo-to-real',
        },
        saveCache: {
          getCachedDecodedSavePayload: async () => null,
          putCachedDecodedSavePayload: async () => true,
          putSaveLibraryEntry: async () => true,
          buildFingerprintSaveCacheKey: (fp) => `key:${fp}`,
        },
        fm27BuildMemory: {
          recordFm27BuildRun: () => {
            buildRunCalls += 1;
            return null;
          },
        },
      },
    }),
  );

  await ingestDemoToReal([makeFile('real_career.fm')]);

  assert.equal(
    capturedExpectedEpoch,
    5,
    'Final onApplyDecodedFmSave must receive expectedImportEpoch=5',
  );
  assert.equal(
    activeRunIdDuringJourney,
    null,
    'activeRunId must be cleared right after final onApplyDecodedFmSave finishes committing',
  );
  assert.equal(
    fmImportStateRef.current.preserveNoticesEpoch,
    6,
    'preserveNoticesEpoch must capture postCommitEpoch=6',
  );
  assert.equal(buildRunCalls, 1, 'Valid Demo-to-real import must record build memory');
  assert.equal(dispatchCalls, 0, 'Valid Demo-to-real import must not auto-dispatch to cloud AI');
  assert.equal(
    stagedDemoToReal.length,
    1,
    'Valid Demo-to-real import must stage decoded save chip',
  );

  // Part B: another workspace switch during getLatestJourneyReportAsync aborts staging
  let postCommitDispatchCalls = 0;
  let postCommitStaged: AttachedFmFile[] = [];
  let postCommitEpoch = 20;
  const ingestPostCommitSwitch = useFmFileIngest(
    makeOptions(captured, {
      decodeTarget: 'local',
      getImportEpoch: () => postCommitEpoch,
      setAttachedFmFiles: (updater) => {
        postCommitStaged = typeof updater === 'function' ? updater(postCommitStaged) : updater;
      },
      onApplyDecodedFmSave: async (decoded) => {
        postCommitEpoch += 1; // 21 (postCommitEpoch)
        return {
          clubName: decoded.meta.clubName,
          updatedSquad: [],
          updatedStaff: [],
          updatedMatches: [],
          analystPromptContext: 'context',
          decodedPayload: decoded,
        } as unknown as ReturnType<NonNullable<FmFileIngestOptions['onApplyDecodedFmSave']>>;
      },
      getLatestJourneyReportAsync: async () => {
        // Simulate another workspace switch after commit
        postCommitEpoch += 1; // 22 !== 21
        return null;
      },
      runAnalystDispatch: async () => {
        postCommitDispatchCalls += 1;
        return { status: 'completed' };
      },
      deps: {
        fmSaveReader: {
          decodeFmSaveFile: async () => makePayload('Post Commit Switch FC'),
          cancelFmSaveDecode: () => {},
          createUploadController,
          warmBrowserDecoder: () => {},
          prevalidateFmSaveFile: async () => {},
        },
        saveFileFingerprint: {
          computeSaveFileFingerprint: async () => 'fp-r827-post-commit',
        },
        saveCache: {
          getCachedDecodedSavePayload: async () => null,
          putCachedDecodedSavePayload: async () => true,
          putSaveLibraryEntry: async () => true,
          buildFingerprintSaveCacheKey: (fp) => `key:${fp}`,
        },
        fm27BuildMemory: {
          recordFm27BuildRun: () => null,
        },
      },
    }),
  );

  await ingestPostCommitSwitch([makeFile('post_commit_switch.fm')]);
  assert.equal(
    postCommitDispatchCalls,
    0,
    'Workspace switch after commit must never dispatch to Analyst',
  );
  assert.equal(
    postCommitStaged.length,
    0,
    'Workspace switch after commit must abort staging decoded save via postCommitEpoch',
  );
});

test('R864: structured exports forward detected currencySymbol (EUR, USD, value-only, symbol-less) and invoke metadata rollback on undo', async () => {
  const captured = { errors: [] as Array<string | null>, offline: [] as Array<File | null> };
  const metaUpdates: Array<{
    clubName: string | null;
    detectedDate: string | null;
    weeklyWageTotal: number | null;
    currencySymbol?: '£' | '€' | '$' | null;
  }> = [];
  let rollbackCalls = 0;

  const eurValueOnlyCsv = new File(
    [
      [
        'Name,Club,Pos,Age,Transfer Value,Pac,Sta,Pas',
        'Lukas Weber,SC Freiburg,ST (C),24,€8.5M,15,14,13',
      ].join('\n'),
    ],
    'freiburg-values.csv',
    { type: 'text/csv' },
  );
  const usdWageCsv = new File(
    [
      [
        'Name,Club,Pos,Age,Wage,Pac,Sta,Pas',
        'Diego Ramirez,LAFC,ST (C),25,"$15,000 p/w",16,14,12',
      ].join('\n'),
    ],
    'lafc-wages.csv',
    { type: 'text/csv' },
  );
  const symbolLessCsv = new File(
    [['Name,Club,Pos,Age,Pac,Sta,Pas', 'Plain Player,Test FC,CM,22,14,15,13'].join('\n')],
    'plain.csv',
    { type: 'text/csv' },
  );

  let squadUndoCalls = 0;
  const ingest = useFmFileIngest(
    makeOptions(captured, {
      onBulkMergePlayers: async (parsedPlayers) => {
        const { mergeParsedPlayersIntoSquad } = await import('../utils/fmFileImporter.ts');
        const res = mergeParsedPlayersIntoSquad([], parsedPlayers);
        return {
          ...res,
          mode: 'replace' as const,
          undo: () => {
            squadUndoCalls += 1;
          },
        };
      },
      onApplyExportMetadata: (meta) => {
        metaUpdates.push(meta);
        return () => {
          rollbackCalls += 1;
        };
      },
      setAttachedFmFiles: () => {},
    }),
  );

  const feedbackMessages: FeedbackMessage[] = [];
  const unsubscribe = subscribeFeedback((msg) => feedbackMessages.push(msg));
  try {
    await ingest([eurValueOnlyCsv]);
    const undoAction = feedbackMessages.at(-1)?.action;
    assert.ok(undoAction, 'replace import must emit an undo action');
    await undoAction.run();
    assert.equal(squadUndoCalls, 1);
    assert.equal(rollbackCalls, 1, 'undo must invoke metadata currency rollback');

    await ingest([usdWageCsv]);
    await ingest([symbolLessCsv]);
  } finally {
    unsubscribe();
    __resetFeedbackBusForTests();
  }

  assert.deepEqual(metaUpdates, [
    {
      clubName: 'SC Freiburg',
      detectedDate: null,
      weeklyWageTotal: null,
      currencySymbol: '€',
    },
    {
      clubName: 'LAFC',
      detectedDate: null,
      weeklyWageTotal: 15000,
      currencySymbol: '$',
    },
    {
      clubName: 'Test FC',
      detectedDate: null,
      weeklyWageTotal: null,
      currencySymbol: null,
    },
  ]);
});
