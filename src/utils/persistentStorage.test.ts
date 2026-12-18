import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  FM_RUNTIME_ASSETS_CACHE_NAME,
  purgeStaleDecoderRuntimeCache,
  WORKER_CACHE_BUSTER,
} from './decoderVersion';
import {
  getStoragePersistenceStatus,
  requestPersistentStorageOnce,
  resetPersistentStorageSessionForTests,
} from './persistentStorage';
import { putCachedDecodedSavePayload, putCachedSavePayload } from '../services/saveCache';

const repoRoot = path.resolve(import.meta.dirname, '..', '..');

function withMockedNavigatorStorage<T>(
  storageValue: Partial<StorageManager> | undefined,
  fn: () => Promise<T>,
): Promise<T> {
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: storageValue === undefined ? {} : { storage: storageValue },
  });
  return fn().finally(() => {
    if (originalNavigator) {
      Object.defineProperty(globalThis, 'navigator', originalNavigator);
    } else {
      Reflect.deleteProperty(globalThis, 'navigator');
    }
  });
}

function withMockedCaches<T>(cachesValue: unknown, fn: () => Promise<T>): Promise<T> {
  const originalCaches = Object.getOwnPropertyDescriptor(globalThis, 'caches');
  if (cachesValue === undefined) {
    Reflect.deleteProperty(globalThis, 'caches');
  } else {
    Object.defineProperty(globalThis, 'caches', {
      configurable: true,
      value: cachesValue,
    });
  }
  return fn().finally(() => {
    if (originalCaches) {
      Object.defineProperty(globalThis, 'caches', originalCaches);
    } else {
      Reflect.deleteProperty(globalThis, 'caches');
    }
  });
}

function createFakeIndexedDb() {
  const stores = new Map<string, Map<string, unknown>>();
  const ensureStore = (name: string) => {
    let map = stores.get(name);
    if (!map) {
      map = new Map<string, unknown>();
      stores.set(name, map);
    }
    return map;
  };
  ensureStore('parsed_saves');
  ensureStore('snapshot_history');

  const fakeDb = {
    objectStoreNames: {
      contains: (name: string) => stores.has(name),
    },
    transaction: (_names: string | string[]) => {
      const tx: Record<string, unknown> = {
        oncomplete: null,
        onerror: null,
        onabort: null,
        error: null,
        objectStore: (storeName: string) => {
          const map = ensureStore(storeName);
          return {
            indexNames: { contains: () => false },
            put: (value: unknown, key: string) => {
              map.set(key, value);
              return {};
            },
            delete: (key: string) => {
              map.delete(key);
              return {};
            },
            getAll: () => {
              const req: { result: unknown; onsuccess: (() => void) | null } = {
                result: [...map.values()],
                onsuccess: null,
              };
              queueMicrotask(() => {
                req.onsuccess?.();
                queueMicrotask(() => {
                  (tx.oncomplete as (() => void) | null)?.();
                });
              });
              return req;
            },
          };
        },
      };
      return tx;
    },
    close: () => {},
  };

  return {
    open: () => {
      const req: {
        result: unknown;
        onsuccess: (() => void) | null;
        onerror: (() => void) | null;
        onblocked: (() => void) | null;
        onupgradeneeded: (() => void) | null;
      } = {
        result: fakeDb,
        onsuccess: null,
        onerror: null,
        onblocked: null,
        onupgradeneeded: null,
      };
      queueMicrotask(() => {
        req.onsuccess?.();
      });
      return req;
    },
  };
}

test('R263/R484: vite.config.ts aligns all three runtime decoder caches to a 30-day TTL and precaches local decoder scripts', () => {
  const viteSrc = readFileSync(path.join(repoRoot, 'vite.config.ts'), 'utf8');

  const runtimeAssetsBlock = viteSrc.match(
    /cacheName:\s*'fm-runtime-assets'[\s\S]*?expiration:\s*\{[\s\S]*?\}/,
  );
  const pyodideBlock = viteSrc.match(/cacheName:\s*'fm-pyodide'[\s\S]*?expiration:\s*\{[\s\S]*?\}/);
  const wheelsBlock = viteSrc.match(
    /cacheName:\s*'fm-python-wheels'[\s\S]*?expiration:\s*\{[\s\S]*?\}/,
  );

  assert.ok(runtimeAssetsBlock, 'fm-runtime-assets Workbox config must exist');
  assert.ok(pyodideBlock, 'fm-pyodide Workbox config must exist');
  assert.ok(wheelsBlock, 'fm-python-wheels Workbox config must exist');

  for (const [name, block] of [
    ['fm-runtime-assets', runtimeAssetsBlock[0]],
    ['fm-pyodide', pyodideBlock[0]],
    ['fm-python-wheels', wheelsBlock[0]],
  ] as const) {
    assert.match(
      block,
      /maxAgeSeconds:\s*60 \* 60 \* 24 \* 30/,
      `${name} must configure a 30-day maxAgeSeconds`,
    );
  }

  assert.match(runtimeAssetsBlock[0], /maxEntries:\s*16/);
  assert.match(viteSrc, /globPatterns:\s*\['\*\*\/\*\.\{[^}]*\bpy\b[^}]*\}'\]/);
  assert.match(viteSrc, /ignoreURLParametersMatching:\s*\[\s*\/\^v\$\/\s*\]/);
  const globIgnoresMatch = viteSrc.match(/globIgnores:\s*\[([\s\S]*?)\]/);
  assert.ok(globIgnoresMatch, 'globIgnores must still exclude Python bytecode');
  for (const script of [
    'fm-save-worker.js',
    'fm-save-mapper.py',
    'fm_fmsave_adapter.py',
    'fm_layout_patcher.py',
  ]) {
    assert.equal(
      globIgnoresMatch[1].includes(script),
      false,
      `globIgnores must not exclude ${script}`,
    );
  }

  const swPath = path.join(repoRoot, 'dist', 'sw.js');
  if (process.env.REQUIRE_DIST_BUNDLE_CHECKS === '1') {
    assert.ok(existsSync(swPath), 'dist/sw.js must exist after build');
  }
  if (existsSync(swPath)) {
    const swSrc = readFileSync(swPath, 'utf8');
    for (const cacheName of ['fm-runtime-assets', 'fm-pyodide', 'fm-python-wheels']) {
      const pattern = new RegExp(
        `cacheName:["']${cacheName}["'][\\s\\S]{0,220}maxAgeSeconds:(?:2592e3|2592000)`,
      );
      assert.match(
        swSrc,
        pattern,
        `dist/sw.js must emit a 30-day (2592e3 / 2592000s) TTL for ${cacheName}`,
      );
    }
  }
});

test('R263: getStoragePersistenceStatus reports persisted, best-effort, and unsupported safely', async () => {
  await withMockedNavigatorStorage(undefined, async () => {
    assert.equal(await getStoragePersistenceStatus(), 'unsupported');
  });

  await withMockedNavigatorStorage({ persisted: async () => true }, async () => {
    assert.equal(await getStoragePersistenceStatus(), 'persisted');
  });

  await withMockedNavigatorStorage({ persisted: async () => false }, async () => {
    assert.equal(await getStoragePersistenceStatus(), 'best-effort');
  });

  await withMockedNavigatorStorage(
    {
      persisted: async () => {
        throw new Error('SecurityError');
      },
    },
    async () => {
      assert.equal(await getStoragePersistenceStatus(), 'unsupported');
    },
  );
});

test('R263: requestPersistentStorageOnce invokes persist() at most once per session and skips when already persisted', async () => {
  resetPersistentStorageSessionForTests();

  let persistCalls = 0;
  let isPersisted = false;

  await withMockedNavigatorStorage(
    {
      persisted: async () => isPersisted,
      persist: async () => {
        persistCalls += 1;
        isPersisted = true;
        return true;
      },
    },
    async () => {
      const [first, second] = await Promise.all([
        requestPersistentStorageOnce(),
        requestPersistentStorageOnce(),
      ]);
      assert.equal(first, 'persisted');
      assert.equal(second, 'persisted');
      assert.equal(persistCalls, 1);

      const third = await requestPersistentStorageOnce();
      assert.equal(third, 'persisted');
      assert.equal(persistCalls, 1);
    },
  );

  resetPersistentStorageSessionForTests();
  persistCalls = 0;
  await withMockedNavigatorStorage(
    {
      persisted: async () => true,
      persist: async () => {
        persistCalls += 1;
        return true;
      },
    },
    async () => {
      assert.equal(await requestPersistentStorageOnce(), 'persisted');
      assert.equal(persistCalls, 0);
    },
  );
});

test('R263: requestPersistentStorageOnce handles denied, missing, or rejecting StorageManager APIs gracefully', async () => {
  resetPersistentStorageSessionForTests();
  let persistCalls = 0;
  await withMockedNavigatorStorage(
    {
      persisted: async () => false,
      persist: async () => {
        persistCalls += 1;
        return false;
      },
    },
    async () => {
      assert.equal(await requestPersistentStorageOnce(), 'best-effort');
      assert.equal(await requestPersistentStorageOnce(), 'best-effort');
      assert.equal(persistCalls, 1);
    },
  );

  resetPersistentStorageSessionForTests();
  await withMockedNavigatorStorage(undefined, async () => {
    assert.equal(await requestPersistentStorageOnce(), 'unsupported');
  });

  resetPersistentStorageSessionForTests();
  await withMockedNavigatorStorage({ persisted: async () => false }, async () => {
    assert.equal(await requestPersistentStorageOnce(), 'unsupported');
  });

  resetPersistentStorageSessionForTests();
  persistCalls = 0;
  await withMockedNavigatorStorage(
    {
      persisted: async () => false,
      persist: async () => {
        persistCalls += 1;
        throw new Error('Permission denied');
      },
    },
    async () => {
      assert.equal(await requestPersistentStorageOnce(), 'unsupported');
      assert.equal(await requestPersistentStorageOnce(), 'best-effort');
      assert.equal(persistCalls, 1);
    },
  );
});

test('R263: purgeStaleDecoderRuntimeCache removes outdated ?v= decoder scripts while preserving active ones', async () => {
  const deletedUrls: string[] = [];
  const entries = [
    { url: `https://example.com/fm-save-worker.js?v=50` },
    { url: `https://example.com/fm-save-mapper.py?v=58` },
    { url: `https://example.com/fm_fmsave_adapter.py?v=58` },
    { url: `https://example.com/fm_layout_patcher.py?v=58` },
    { url: `https://example.com/fm-save-worker.js${WORKER_CACHE_BUSTER}` },
    { url: `https://example.com/fm-save-mapper.py${WORKER_CACHE_BUSTER}` },
    { url: `https://example.com/fm_fmsave_adapter.py${WORKER_CACHE_BUSTER}` },
    { url: `https://example.com/other-asset.js?v=1` },
  ];

  let openedCacheName = '';
  await withMockedCaches(
    {
      open: async (name: string) => {
        openedCacheName = name;
        return {
          keys: async () => entries,
          delete: async (req: { url: string }) => {
            deletedUrls.push(req.url);
            return true;
          },
        };
      },
    },
    async () => {
      const removed = await purgeStaleDecoderRuntimeCache(WORKER_CACHE_BUSTER);
      assert.equal(openedCacheName, FM_RUNTIME_ASSETS_CACHE_NAME);
      assert.equal(removed, 4);
      assert.deepEqual(deletedUrls, [
        'https://example.com/fm-save-worker.js?v=50',
        'https://example.com/fm-save-mapper.py?v=58',
        'https://example.com/fm_fmsave_adapter.py?v=58',
        'https://example.com/fm_layout_patcher.py?v=58',
      ]);
    },
  );

  await withMockedCaches(undefined, async () => {
    assert.equal(await purgeStaleDecoderRuntimeCache(), 0);
  });

  await withMockedCaches(
    {
      open: async () => {
        throw new Error('CacheStorage unavailable');
      },
    },
    async () => {
      assert.equal(await purgeStaleDecoderRuntimeCache(), 0);
    },
  );
});

test('R263: saveCache write helpers trigger persistent storage once per session after successful IndexedDB writes and never fail when persist() rejects', async () => {
  const originalIndexedDb = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
  Object.defineProperty(globalThis, 'indexedDB', {
    configurable: true,
    value: createFakeIndexedDb(),
  });

  try {
    resetPersistentStorageSessionForTests();
    let persistCalls = 0;

    await withMockedNavigatorStorage(
      {
        persisted: async () => false,
        persist: async () => {
          persistCalls += 1;
          return true;
        },
      },
      async () => {
        const firstSaved = await putCachedSavePayload('KVV Zelzate', '14/02/2027', { ok: true });
        assert.equal(firstSaved, true);

        const secondSaved = await putCachedDecodedSavePayload('fp-123', 'club_only', false, {
          ok: true,
        });
        assert.equal(secondSaved, true);

        // Allow fire-and-forget microtasks to settle
        await new Promise((resolve) => setTimeout(resolve, 10));
        assert.equal(persistCalls, 1);
      },
    );

    resetPersistentStorageSessionForTests();
    await withMockedNavigatorStorage(
      {
        persisted: async () => false,
        persist: async () => {
          throw new Error('Storage persist rejected');
        },
      },
      async () => {
        const saved = await putCachedSavePayload('KVV Zelzate', '15/02/2027', { ok: true });
        assert.equal(saved, true);
        await new Promise((resolve) => setTimeout(resolve, 10));
      },
    );
  } finally {
    if (originalIndexedDb) {
      Object.defineProperty(globalThis, 'indexedDB', originalIndexedDb);
    } else {
      Reflect.deleteProperty(globalThis, 'indexedDB');
    }
  }
});
