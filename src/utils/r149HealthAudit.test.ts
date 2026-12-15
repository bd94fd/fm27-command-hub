import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  isBriefingCacheKey,
  MAX_CACHED_BRIEFINGS,
  MAX_CACHED_SAVES,
  selectCacheKeysToPrune,
} from '../services/saveCacheDb.ts';
import { buildSaveCacheKey, JOURNEY_BRIEFING_CACHE_PREFIX } from '../services/saveCache.ts';
import {
  cancelFmSaveDecode,
  decodeFmSaveInBrowserWorker,
  warmBrowserDecoder,
} from '../services/fmSaveReader.ts';

test('selectCacheKeysToPrune isolates Journey briefings from cached .fm save payloads and snapshot history', () => {
  const fullSaves = Array.from({ length: MAX_CACHED_SAVES }, (_, idx) => ({
    key: buildSaveCacheKey(`zelzate_${idx + 1}.fm`, `0${idx + 1}/09/2027`),
    cachedAt: `2027-09-0${idx + 1}T10:00:00.000Z`,
  }));

  const briefings = Array.from({ length: 10 }, (_, idx) => {
    const key = buildSaveCacheKey(
      `${JOURNEY_BRIEFING_CACHE_PREFIX}zelzate_${idx}.fm`,
      `1${idx}/10/2027`,
    );
    assert.equal(isBriefingCacheKey(key), true);
    return {
      key,
      cachedAt: `2027-10-${String(idx + 10).padStart(2, '0')}T12:00:00.000Z`,
    };
  });

  // Adding a 10th briefing (under MAX_CACHED_BRIEFINGS=20) must never evict any of the 5 full saves
  const activeBriefing = briefings[briefings.length - 1].key;
  const underCapResult = selectCacheKeysToPrune([...fullSaves, ...briefings], activeBriefing);
  assert.deepEqual(underCapResult.storeKeysToDelete, []);
  assert.deepEqual(underCapResult.historyKeysToDelete, []);

  // Exceeding MAX_CACHED_BRIEFINGS only evicts oldest briefings and never touches snapshot history
  const overflowBriefings = Array.from({ length: MAX_CACHED_BRIEFINGS + 2 }, (_, idx) => ({
    key: buildSaveCacheKey(
      `${JOURNEY_BRIEFING_CACHE_PREFIX}save_a.fm`,
      `${String(idx + 1).padStart(2, '0')}/11/2027`,
    ),
    cachedAt: `2027-11-${String(idx + 1).padStart(2, '0')}T12:00:00.000Z`,
  }));
  const briefingOverflowResult = selectCacheKeysToPrune(
    [...fullSaves, ...overflowBriefings],
    overflowBriefings[overflowBriefings.length - 1].key,
  );
  assert.equal(briefingOverflowResult.storeKeysToDelete.length, 2);
  assert.equal(briefingOverflowResult.storeKeysToDelete[0], overflowBriefings[0].key);
  assert.equal(briefingOverflowResult.storeKeysToDelete[1], overflowBriefings[1].key);
  assert.deepEqual(briefingOverflowResult.historyKeysToDelete, []);

  // Adding a 6th full save only evicts the oldest full save (and its snapshot history), preserving all briefings
  const sixthSave = {
    key: buildSaveCacheKey('zelzate_6.fm', '20/11/2027'),
    cachedAt: '2027-11-20T10:00:00.000Z',
  };
  const saveOverflowResult = selectCacheKeysToPrune(
    [...fullSaves, ...overflowBriefings, sixthSave],
    sixthSave.key,
  );
  assert.deepEqual(saveOverflowResult.storeKeysToDelete, [fullSaves[0].key]);
  assert.deepEqual(saveOverflowResult.historyKeysToDelete, [fullSaves[0].key]);
});

test('decodeFmSaveInBrowserWorker terminates the Pyodide worker on result and allows fresh warmup afterwards', async () => {
  const globals = globalThis as unknown as {
    Worker?: typeof Worker;
    window?: unknown;
  };
  const originalWorker = globals.Worker;
  const originalWindow = globals.window;

  let createdCount = 0;
  let terminateCount = 0;
  const postedTypes: string[] = [];

  class FakeDecoderWorker extends EventTarget {
    postMessage(message: { type?: string; requestId?: string }) {
      postedTypes.push(String(message.type || ''));
      if (message.type === 'parse_fm') {
        queueMicrotask(() => {
          this.dispatchEvent(
            new MessageEvent('message', {
              data: {
                type: 'result',
                requestId: message.requestId,
                payload: {
                  meta: { clubName: 'KVV Zelzate', gameDateDmy: '01/09/2027' },
                  players: [{ uid: 1, name: 'Test Player', position: 'MC', age: 21 }],
                  staff: [],
                  playedMatches: [],
                  upcomingFixtures: [],
                  warnings: [],
                },
              },
            }),
          );
        });
      }
    }
    terminate() {
      terminateCount += 1;
    }
  }

  globals.Worker = class extends FakeDecoderWorker {
    constructor() {
      super();
      createdCount += 1;
    }
  } as unknown as typeof Worker;
  globals.window = { location: { origin: 'https://hub.example' } };

  try {
    const file = new Blob([new Uint8Array(16)]) as File;
    const payload = await decodeFmSaveInBrowserWorker(file, undefined, { clubHint: 'KVV Zelzate' });
    assert.equal(payload.meta.clubName, 'KVV Zelzate');
    assert.equal(terminateCount, 1, 'Pyodide Web Worker must terminate right after decode result');

    // Warmup flag must be reset so a subsequent warmup recreates a fresh worker cleanly
    warmBrowserDecoder();
    assert.equal(createdCount, 2);
    assert.equal(postedTypes.includes('warmup'), true);
  } finally {
    cancelFmSaveDecode();
    globals.Worker = originalWorker;
    globals.window = originalWindow;
  }
});

test('static preview HTTP 404 paths bypass redundant retries in useAnalystDispatch and explain static limits in MatchLogArchive', () => {
  const dispatchSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/hooks/useAnalystDispatch.ts'),
    'utf8',
  );
  assert.match(dispatchSrc, /failure\.status !== 404/);
  assert.match(dispatchSrc, /keyMissing \|\| failure\.status === 404/);
  assert.match(dispatchSrc, /appendOfflineBriefing/);

  const matchLogSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/MatchLogArchive.tsx'),
    'utf8',
  );
  assert.match(matchLogSrc, /res\.status === 404/);
});
