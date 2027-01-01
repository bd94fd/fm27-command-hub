import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  FM_PYODIDE_CACHE_NAME,
  FM_PYTHON_WHEELS_CACHE_NAME,
  FM_RUNTIME_ASSETS_CACHE_NAME,
  PINNED_FMSAVE_VERSION,
  PINNED_PYODIDE_VERSION,
  purgeStaleDecoderRuntimeCache,
  purgeStalePinnedDecoderCaches,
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

test('R263/R484/R572: vite.config.ts keeps durable version-pinned Pyodide and wheel caches (no 30-day TTL, purgeOnQuotaError) and precaches local decoder scripts', () => {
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

  assert.match(
    runtimeAssetsBlock[0],
    /maxAgeSeconds:\s*60 \* 60 \* 24 \* 30/,
    'fm-runtime-assets must retain its 30-day maxAgeSeconds',
  );
  assert.match(runtimeAssetsBlock[0], /maxEntries:\s*16/);

  for (const [name, block, expectedMaxEntries] of [
    ['fm-pyodide', pyodideBlock[0], 80],
    ['fm-python-wheels', wheelsBlock[0], 16],
  ] as const) {
    assert.doesNotMatch(
      block,
      /maxAgeSeconds/,
      `${name} must not configure a time-based maxAgeSeconds TTL`,
    );
    assert.match(
      block,
      new RegExp(`maxEntries:\\s*${expectedMaxEntries}`),
      `${name} must keep maxEntries: ${expectedMaxEntries}`,
    );
    assert.match(block, /purgeOnQuotaError:\s*true/, `${name} must set purgeOnQuotaError: true`);
  }

  assert.match(viteSrc, /globPatterns:\s*\['\*\*\/\*\.\{[^}]*\bpy\b[^}]*\}'\]/);
  assert.match(viteSrc, /globPatterns:\s*\['\*\*\/\*\.\{[^}]*\bcsv\b[^}]*\}'\]/);
  assert.match(viteSrc, /navigateFallbackDenylist:\s*\[[^\]]*\/\\\.csv\$\/i[^\]]*\]/);
  assert.match(viteSrc, /ignoreURLParametersMatching:\s*\[\s*\/\^v\$\/\s*\]/);
  const globIgnoresMatch = viteSrc.match(/globIgnores:\s*\[([\s\S]*?)\]/);
  assert.ok(globIgnoresMatch, 'globIgnores must still exclude Python bytecode');
  for (const script of [
    'fm-save-worker.js',
    'fm-save-mapper.py',
    'fm_fmsave_adapter.py',
    'fm_layout_patcher.py',
    'assets/react-',
  ]) {
    assert.equal(
      globIgnoresMatch[1].includes(script),
      false,
      `globIgnores must not exclude ${script}`,
    );
  }
  for (const excluded of [
    'icons/icon-*.png',
    'sample-club-fixture.json',
    'assets/Fm27BinaryCalibrationLab-*.js',
    'assets/CalibrationGovernanceTab-*.js',
    'assets/DemoModeBanner-*.js',
    'assets/speed-insights-*.js',
    'assets/*-latin-ext-*.woff2',
  ]) {
    assert.ok(
      globIgnoresMatch[1].includes(excluded),
      `R823: globIgnores must exclude non-offline-critical asset ${excluded}`,
    );
  }
  assert.equal(
    globIgnoresMatch[1].includes('assets/sampleClubFixture-*.js'),
    false,
    'globIgnores must omit obsolete assets/sampleClubFixture-*.js pattern',
  );
  for (const warmupOnly of [
    'PwaStatusBanners-*',
    'share-table-tab-primitives-*',
    'lucide-lazy-icons-*',
    'shared-lazy-ui-primitives-*',
    'fmSaveImportRuntime-*',
    'FmUploadProgressCard-*',
  ]) {
    assert.equal(
      globIgnoresMatch[1].includes(warmupOnly),
      false,
      `globIgnores install-time precache allowlist must omit deferred chunk ${warmupOnly} (served via runtime cache / shell idle warmup)`,
    );
  }

  const swPath = path.join(repoRoot, 'dist', 'sw.js');
  if (process.env.REQUIRE_DIST_BUNDLE_CHECKS === '1') {
    assert.ok(existsSync(swPath), 'dist/sw.js must exist after build');
  }
  if (existsSync(swPath)) {
    const swSrc = readFileSync(swPath, 'utf8');
    assert.match(
      swSrc,
      /url:["']fm27-starter-squad-template\.csv["']/,
      'dist/sw.js must precache fm27-starter-squad-template.csv for offline onboarding downloads',
    );
    const reactBootChunkMatch = swSrc.match(/url:["'](assets\/(?:react|index)-[^"']+\.js)["']/);
    assert.ok(
      reactBootChunkMatch,
      'dist/sw.js must keep React core precached for offline boot (assets/react-*.js or assets/index-*.js)',
    );
    const reactBootChunkPath = path.join(repoRoot, 'dist', reactBootChunkMatch[1]);
    assert.ok(
      existsSync(reactBootChunkPath),
      `precached React boot chunk must exist on disk: ${reactBootChunkMatch[1]}`,
    );
    const reactBootChunkSrc = readFileSync(reactBootChunkPath, 'utf8');
    assert.match(
      reactBootChunkSrc,
      /react-dom/,
      `precached boot chunk ${reactBootChunkMatch[1]} must include react-dom for offline boot`,
    );
    for (const omittedPattern of [
      /url:["']icons\/icon-[^"']+\.png["']/,
      /url:["']sample-club-fixture\.json["']/,
      /url:["']assets\/Fm27BinaryCalibrationLab-[^"']+\.js["']/,
      /url:["']assets\/CalibrationGovernanceTab-[^"']+\.js["']/,
      /url:["']assets\/DemoModeBanner-[^"']+\.js["']/,
      /url:["']assets\/sampleClubFixture-[^"']+\.js["']/,
      /url:["']assets\/speed-insights-[^"']+\.js["']/,
      /url:["']assets\/PwaStatusBanners-[^"']+\.js["']/,
      /url:["']assets\/share-table-tab-primitives-[^"']+\.js["']/,
      /url:["']assets\/lucide-lazy-icons-[^"']+\.js["']/,
      /url:["']assets\/shared-lazy-ui-primitives-[^"']+\.js["']/,
      /url:["']assets\/[^"']*-latin-ext-[^"']+\.woff2["']/,
      /url:["']assets\/fmSaveImportRuntime-[^"']+\.js["']/,
      /url:["']assets\/FmUploadProgressCard-[^"']+\.js["']/,
    ]) {
      assert.doesNotMatch(
        swSrc,
        omittedPattern,
        `dist/sw.js must omit non-boot asset matching ${omittedPattern} from install precache`,
      );
    }
    assert.match(
      swSrc,
      /denylist:\[[^\]]*\\\.csv\$\/i[^\]]*\]/,
      'dist/sw.js must exclude .csv paths from navigateFallback denylist',
    );
    assert.match(
      swSrc,
      /cacheName:["']fm-app-chunks["']/,
      'R871: dist/sw.js must include CacheFirst runtime caching for lazy JS chunks under fm-app-chunks',
    );
    assert.match(
      swSrc,
      /cacheName:["']fm-fonts["']/,
      'dist/sw.js must include CacheFirst runtime caching for /assets/*.woff2 under fm-fonts',
    );
    assert.doesNotMatch(
      swSrc,
      /url:["']assets\/TacticalWarRoom-[^"']+\.js["']/,
      'R871: dist/sw.js must keep lazy workspace tab chunks out of install-time precache',
    );
    assert.match(
      swSrc,
      /cacheName:["']fm-runtime-assets["'][\s\S]{0,220}maxAgeSeconds:(?:2592e3|2592000)/,
      'dist/sw.js must emit a 30-day (2592e3 / 2592000s) TTL for fm-runtime-assets',
    );
    for (const [cacheName, maxEntries] of [
      ['fm-pyodide', 80],
      ['fm-python-wheels', 16],
    ] as const) {
      const routeMatch = swSrc.match(new RegExp(`cacheName:["']${cacheName}["'][\\s\\S]{0,220}`));
      assert.ok(routeMatch, `dist/sw.js must include ${cacheName} runtime cache`);
      assert.doesNotMatch(
        routeMatch[0],
        /maxAgeSeconds/,
        `dist/sw.js must not emit maxAgeSeconds for ${cacheName}`,
      );
      assert.match(
        routeMatch[0],
        new RegExp(`maxEntries:${maxEntries}`),
        `dist/sw.js must keep maxEntries:${maxEntries} for ${cacheName}`,
      );
      assert.match(
        routeMatch[0],
        /purgeOnQuotaError:(?:!0|true)/,
        `dist/sw.js must emit purgeOnQuotaError for ${cacheName}`,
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

test('R572: purgeStalePinnedDecoderCaches prunes older Pyodide and fmsave wheel versions only once active versions are cached online', async () => {
  const manifest = JSON.parse(
    readFileSync(path.join(repoRoot, 'config/fmsave-release.json'), 'utf8'),
  ) as { pyodideVersion: string; fmsaveVersion: string };
  assert.equal(PINNED_PYODIDE_VERSION, manifest.pyodideVersion);
  assert.equal(PINNED_FMSAVE_VERSION, manifest.fmsaveVersion);

  const deletedByCache = new Map<string, string[]>();
  const buckets: Record<string, Array<{ url: string }>> = {
    [FM_PYODIDE_CACHE_NAME]: [
      { url: 'https://cdn.jsdelivr.net/pyodide/v314.0.7/full/pyodide.mjs' },
      { url: 'https://cdn.jsdelivr.net/pyodide/v314.0.7/full/pyodide.asm.wasm' },
      { url: `https://cdn.jsdelivr.net/pyodide/v${PINNED_PYODIDE_VERSION}/full/pyodide.mjs` },
      { url: 'https://other.cdn.example/pyodide/v0.1.0/full/pyodide.mjs' },
    ],
    [FM_PYTHON_WHEELS_CACHE_NAME]: [
      { url: 'https://files.pythonhosted.org/packages/aa/fmsave-0.18.7-py3-none-any.whl' },
      {
        url: `https://files.pythonhosted.org/packages/bb/fmsave-${PINNED_FMSAVE_VERSION}-py3-none-any.whl`,
      },
      { url: 'https://files.pythonhosted.org/packages/cc/otherpkg-1.0.0-py3-none-any.whl' },
    ],
  };

  await withMockedCaches(
    {
      open: async (name: string) => ({
        keys: async () => buckets[name] ?? [],
        delete: async (req: { url: string }) => {
          const list = deletedByCache.get(name) ?? [];
          list.push(req.url);
          deletedByCache.set(name, list);
          return true;
        },
      }),
    },
    async () => {
      const removed = await purgeStalePinnedDecoderCaches();
      assert.equal(removed, 3);
      assert.deepEqual(deletedByCache.get(FM_PYODIDE_CACHE_NAME), [
        'https://cdn.jsdelivr.net/pyodide/v314.0.7/full/pyodide.mjs',
        'https://cdn.jsdelivr.net/pyodide/v314.0.7/full/pyodide.asm.wasm',
      ]);
      assert.deepEqual(deletedByCache.get(FM_PYTHON_WHEELS_CACHE_NAME), [
        'https://files.pythonhosted.org/packages/aa/fmsave-0.18.7-py3-none-any.whl',
      ]);
    },
  );

  // Must not prune stale entries if the active pinned version is not yet cached.
  const coldDeleted: string[] = [];
  await withMockedCaches(
    {
      open: async (name: string) => ({
        keys: async () =>
          name === FM_PYODIDE_CACHE_NAME
            ? [{ url: 'https://cdn.jsdelivr.net/pyodide/v314.0.7/full/pyodide.mjs' }]
            : [
                {
                  url: 'https://files.pythonhosted.org/packages/aa/fmsave-0.18.7-py3-none-any.whl',
                },
              ],
        delete: async (req: { url: string }) => {
          coldDeleted.push(req.url);
          return true;
        },
      }),
    },
    async () => {
      const removed = await purgeStalePinnedDecoderCaches();
      assert.equal(removed, 0);
      assert.deepEqual(coldDeleted, []);
    },
  );

  // Offline or missing/throwing Cache Storage returns 0 safely.
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { onLine: false },
  });
  try {
    assert.equal(await purgeStalePinnedDecoderCaches(), 0);
  } finally {
    if (originalNavigator) {
      Object.defineProperty(globalThis, 'navigator', originalNavigator);
    } else {
      Reflect.deleteProperty(globalThis, 'navigator');
    }
  }

  await withMockedCaches(undefined, async () => {
    assert.equal(await purgeStalePinnedDecoderCaches(), 0);
  });

  await withMockedCaches(
    {
      open: async () => {
        throw new Error('CacheStorage unavailable');
      },
    },
    async () => {
      assert.equal(await purgeStalePinnedDecoderCaches(), 0);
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
