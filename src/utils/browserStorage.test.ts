import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  activateDemoSessionStorage,
  buildDemoStorageKey,
  createMemoryStorage,
  deactivateDemoSessionStorage,
  isDemoSessionStorageActive,
  isMemoryStorage,
  isQuotaExceededError,
  readJsonArrayStorage,
  removeStorageKeysByPrefix,
  resolveBrowserStorage,
  resolveDevicePreferenceStorage,
  resolveEphemeralDemoStorage,
  resolveIndexedDbFactory,
  resolvePersistentBrowserStorage,
  resolveTabSessionStorage,
  writeJsonStorage,
  writeStringStorage,
  type StorageLike,
  type TabStorageLike,
} from './browserStorage';
import {
  isDeveloperDiagnosticsEnabled,
  resetDeveloperDiagnosticsSessionForTests,
  setDeveloperDiagnosticsEnabled,
} from './developerDiagnostics';
import { hubAuthFetch, readStoredHubToken, storeHubToken } from './hubAuth';
import {
  clearCoreLocalStorageFallback,
  clearPersistedFmState,
  loadPersistedFmState,
  loadPersistedFmStateFromIndexedDb,
} from '../services/fmStorage';
import { openSaveCacheDb } from '../services/saveCacheDb';

function createFakeStorage(): StorageLike {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
    removeItem: (key: string) => {
      values.delete(key);
    },
  };
}

function restoreDescriptor(
  target: object,
  key: string,
  descriptor: PropertyDescriptor | undefined,
): void {
  if (descriptor) {
    Object.defineProperty(target, key, descriptor);
  } else {
    Reflect.deleteProperty(target, key);
  }
}

describe('resolveBrowserStorage', () => {
  let originalWindow: PropertyDescriptor | undefined;
  let originalLocalStorage: PropertyDescriptor | undefined;

  beforeEach(() => {
    originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
    originalLocalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    Reflect.deleteProperty(globalThis, 'window');
    Reflect.deleteProperty(globalThis, 'localStorage');
  });

  afterEach(() => {
    restoreDescriptor(globalThis, 'window', originalWindow);
    restoreDescriptor(globalThis, 'localStorage', originalLocalStorage);
  });

  it('returns window.localStorage when available and prefers it over globalThis.localStorage', () => {
    const windowStorage = createFakeStorage();
    const globalStorage = createFakeStorage();

    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: { localStorage: windowStorage },
    });
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: globalStorage,
    });

    assert.equal(resolveBrowserStorage(), windowStorage);
  });

  it('falls back to globalThis.localStorage when window is unavailable', () => {
    const globalStorage = createFakeStorage();

    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: globalStorage,
    });

    assert.equal(resolveBrowserStorage(), globalStorage);
  });

  it('falls back to globalThis.localStorage when window exists without localStorage', () => {
    const globalStorage = createFakeStorage();

    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: {},
    });
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: globalStorage,
    });

    assert.equal(resolveBrowserStorage(), globalStorage);
  });

  it('returns null when neither window.localStorage nor globalThis.localStorage exists', () => {
    assert.equal(resolveBrowserStorage(), null);
  });

  it('catches SecurityError from a throwing window.localStorage getter and returns null', () => {
    const globalStorage = createFakeStorage();
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: globalStorage,
    });

    const blockedWindow = {};
    Object.defineProperty(blockedWindow, 'localStorage', {
      configurable: true,
      get() {
        const err = new Error('Access is denied for this document.');
        err.name = 'SecurityError';
        throw err;
      },
    });
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: blockedWindow,
    });

    assert.equal(resolveBrowserStorage(), null);
  });

  it('catches SecurityError from a throwing globalThis.localStorage getter and returns null', () => {
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() {
        const err = new Error('Access is denied for this document.');
        err.name = 'SecurityError';
        throw err;
      },
    });

    assert.equal(resolveBrowserStorage(), null);
  });

  it('routes resolveBrowserStorage to active Demo Mode scope while resolvePersistentBrowserStorage returns real storage', () => {
    const windowStorage = createFakeStorage();
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: { localStorage: windowStorage },
    });

    const tokenA = Symbol('demo-a');
    const tokenB = Symbol('demo-b');
    const memA = createMemoryStorage();
    const memB = createMemoryStorage();

    assert.equal(isDemoSessionStorageActive(), false);
    assert.equal(resolveBrowserStorage(), windowStorage);

    activateDemoSessionStorage(tokenA, memA);
    assert.equal(isDemoSessionStorageActive(), true);
    assert.equal(resolveBrowserStorage(), memA);
    assert.equal(resolvePersistentBrowserStorage(), windowStorage);

    // Updating the same token replaces in place without duplicating entries
    activateDemoSessionStorage(tokenA, memB);
    assert.equal(resolveBrowserStorage(), memB);

    // Nested scopes pop cleanly by token
    activateDemoSessionStorage(tokenB, null);
    assert.equal(resolveBrowserStorage(), null);
    assert.equal(resolvePersistentBrowserStorage(), windowStorage);

    deactivateDemoSessionStorage(tokenB);
    assert.equal(resolveBrowserStorage(), memB);

    deactivateDemoSessionStorage(tokenA);
    assert.equal(isDemoSessionStorageActive(), false);
    assert.equal(resolveBrowserStorage(), windowStorage);
  });
});

describe('isQuotaExceededError and writeJsonStorage', () => {
  it('detects browser quota errors across DOMException names, legacy codes, and messages', () => {
    const quotaByName = new Error('Storage full');
    quotaByName.name = 'QuotaExceededError';
    assert.equal(isQuotaExceededError(quotaByName), true);

    const firefoxQuota = new Error('Storage full');
    firefoxQuota.name = 'NS_ERROR_DOM_QUOTA_REACHED';
    assert.equal(isQuotaExceededError(firefoxQuota), true);

    assert.equal(isQuotaExceededError({ code: 22 }), true);
    assert.equal(isQuotaExceededError({ code: 1014 }), true);
    assert.equal(isQuotaExceededError(new Error('The quota has been exceeded.')), true);

    assert.equal(isQuotaExceededError(new Error('SecurityError')), false);
    assert.equal(isQuotaExceededError(null), false);
    assert.equal(isQuotaExceededError('quota'), false);
  });

  it('writes JSON and returns ok: true when storage accepts the payload', () => {
    const storage = createFakeStorage();
    const result = writeJsonStorage('test_key', { count: 3 }, storage);
    assert.deepEqual(result, { ok: true, quotaExceeded: false, unavailable: false });
    assert.equal(storage.getItem('test_key'), JSON.stringify({ count: 3 }));
  });

  it('returns unavailable: true when storage is null', () => {
    const result = writeJsonStorage('test_key', { count: 1 }, null);
    assert.deepEqual(result, { ok: false, quotaExceeded: false, unavailable: true });
  });

  it('returns quotaExceeded: true without throwing when setItem throws QuotaExceededError', () => {
    const quotaStorage: StorageLike = {
      getItem: () => null,
      setItem: () => {
        const err = new Error('Quota exceeded');
        err.name = 'QuotaExceededError';
        throw err;
      },
      removeItem: () => {},
    };
    const result = writeJsonStorage('test_key', { count: 1 }, quotaStorage);
    assert.deepEqual(result, { ok: false, quotaExceeded: true, unavailable: false });
  });

  it('returns ok: false and quotaExceeded: false for non-quota storage errors', () => {
    const blockedStorage: StorageLike = {
      getItem: () => null,
      setItem: () => {
        const err = new Error('Access denied');
        err.name = 'SecurityError';
        throw err;
      },
      removeItem: () => {},
    };
    const result = writeJsonStorage('test_key', { count: 1 }, blockedStorage);
    assert.deepEqual(result, { ok: false, quotaExceeded: false, unavailable: false });
  });

  it('writeStringStorage writes pre-serialized strings without invoking JSON.stringify and handles quota/unavailable states', () => {
    const storage = createFakeStorage();
    let stringifyCalls = 0;
    const origStringify = JSON.stringify;
    JSON.stringify = ((...args: Parameters<typeof JSON.stringify>) => {
      stringifyCalls += 1;
      return origStringify(...args);
    }) as typeof JSON.stringify;
    try {
      const okResult = writeStringStorage('raw_key', '{"ready":true}', storage);
      assert.deepEqual(okResult, { ok: true, quotaExceeded: false, unavailable: false });
      assert.equal(storage.getItem('raw_key'), '{"ready":true}');
      assert.equal(stringifyCalls, 0);
    } finally {
      JSON.stringify = origStringify;
    }

    assert.deepEqual(writeStringStorage('raw_key', '{}', null), {
      ok: false,
      quotaExceeded: false,
      unavailable: true,
    });
  });
});

describe('R620: Demo Mode storage helpers (resolveEphemeralDemoStorage, buildDemoStorageKey, readJsonArrayStorage)', () => {
  let originalWindow: PropertyDescriptor | undefined;
  let originalLocalStorage: PropertyDescriptor | undefined;

  beforeEach(() => {
    originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
    originalLocalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    Reflect.deleteProperty(globalThis, 'window');
    Reflect.deleteProperty(globalThis, 'localStorage');
  });

  afterEach(() => {
    restoreDescriptor(globalThis, 'window', originalWindow);
    restoreDescriptor(globalThis, 'localStorage', originalLocalStorage);
  });

  it('resolveEphemeralDemoStorage preserves memory adapters, rejects real browser storage, and falls back on null', () => {
    const browserStorage = createFakeStorage();
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: { localStorage: browserStorage },
    });

    const mem = createMemoryStorage();
    assert.equal(resolveEphemeralDemoStorage(mem), mem);

    // Even if a memory adapter is currently active as the demo session scope, it is preserved
    const token = Symbol('demo-scope');
    activateDemoSessionStorage(token, mem);
    try {
      assert.equal(resolveEphemeralDemoStorage(mem), mem);
    } finally {
      deactivateDemoSessionStorage(token);
    }

    // Passing the real browser storage falls back to a fresh in-memory adapter
    const fallbackFromBrowser = resolveEphemeralDemoStorage(browserStorage);
    assert.notEqual(fallbackFromBrowser, browserStorage);
    assert.equal(isMemoryStorage(fallbackFromBrowser), true);

    // Passing null falls back to a fresh in-memory adapter
    const fallbackFromNull = resolveEphemeralDemoStorage(null);
    assert.equal(isMemoryStorage(fallbackFromNull), true);

    // Passing an isolated custom StorageLike (distinct from browserStorage) preserves it
    const customStorage = createFakeStorage();
    assert.equal(resolveEphemeralDemoStorage(customStorage), customStorage);
  });

  it('buildDemoStorageKey appends numeric nonces including 0 and returns baseKey when undefined', () => {
    assert.equal(buildDemoStorageKey('fm27_demo_key'), 'fm27_demo_key');
    assert.equal(buildDemoStorageKey('fm27_demo_key', undefined), 'fm27_demo_key');
    assert.equal(buildDemoStorageKey('fm27_demo_key', 0), 'fm27_demo_key::0');
    assert.equal(buildDemoStorageKey('fm27_demo_key', 42), 'fm27_demo_key::42');
  });

  it('readJsonArrayStorage filters valid items and returns [] on null storage, missing key, malformed JSON, non-array JSON, or throwing getItem', () => {
    interface SampleRow {
      id: string;
    }
    const isSampleRow = (item: unknown): item is SampleRow =>
      Boolean(item) &&
      typeof item === 'object' &&
      !Array.isArray(item) &&
      typeof (item as Partial<SampleRow>).id === 'string' &&
      ((item as Partial<SampleRow>).id?.trim().length ?? 0) > 0;

    assert.deepEqual(readJsonArrayStorage(null, 'k', isSampleRow), []);

    const storage = createMemoryStorage();
    assert.deepEqual(readJsonArrayStorage(storage, 'missing', isSampleRow), []);

    storage.setItem(
      'mixed',
      JSON.stringify([{ id: 'a' }, { id: '' }, null, 42, ['nested'], { id: 'b' }]),
    );
    assert.deepEqual(readJsonArrayStorage(storage, 'mixed', isSampleRow), [
      { id: 'a' },
      { id: 'b' },
    ]);

    storage.setItem('malformed', '{not-valid-json');
    assert.deepEqual(readJsonArrayStorage(storage, 'malformed', isSampleRow), []);

    storage.setItem('object', JSON.stringify({ id: 'not-an-array' }));
    assert.deepEqual(readJsonArrayStorage(storage, 'object', isSampleRow), []);

    const throwingStorage: StorageLike = {
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => {},
      removeItem: () => {},
    };
    assert.deepEqual(readJsonArrayStorage(throwingStorage, 'k', isSampleRow), []);
  });
});

describe('resolveIndexedDbFactory', () => {
  let originalWindow: PropertyDescriptor | undefined;
  let originalIndexedDb: PropertyDescriptor | undefined;

  beforeEach(() => {
    originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
    originalIndexedDb = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
    Reflect.deleteProperty(globalThis, 'window');
    Reflect.deleteProperty(globalThis, 'indexedDB');
  });

  afterEach(() => {
    restoreDescriptor(globalThis, 'window', originalWindow);
    restoreDescriptor(globalThis, 'indexedDB', originalIndexedDb);
  });

  it('returns window.indexedDB when available and prefers it over globalThis.indexedDB', () => {
    const windowIdb = { open: () => ({}) } as unknown as IDBFactory;
    const globalIdb = { open: () => ({}) } as unknown as IDBFactory;

    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: { indexedDB: windowIdb },
    });
    Object.defineProperty(globalThis, 'indexedDB', {
      configurable: true,
      value: globalIdb,
    });

    assert.equal(resolveIndexedDbFactory(), windowIdb);
  });

  it('falls back to globalThis.indexedDB when window is unavailable or lacks indexedDB', () => {
    const globalIdb = { open: () => ({}) } as unknown as IDBFactory;

    Object.defineProperty(globalThis, 'indexedDB', {
      configurable: true,
      value: globalIdb,
    });
    assert.equal(resolveIndexedDbFactory(), globalIdb);

    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: {},
    });
    assert.equal(resolveIndexedDbFactory(), globalIdb);
  });

  it('returns null when neither window.indexedDB nor globalThis.indexedDB exists', () => {
    assert.equal(resolveIndexedDbFactory(), null);
  });

  it('catches SecurityError from throwing window.indexedDB or globalThis.indexedDB getters', () => {
    const blockedWindow = {};
    Object.defineProperty(blockedWindow, 'indexedDB', {
      configurable: true,
      get() {
        const err = new Error('Access is denied for this document.');
        err.name = 'SecurityError';
        throw err;
      },
    });
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: blockedWindow,
    });
    assert.equal(resolveIndexedDbFactory(), null);

    Reflect.deleteProperty(globalThis, 'window');
    Object.defineProperty(globalThis, 'indexedDB', {
      configurable: true,
      get() {
        const err = new Error('Access is denied for this document.');
        err.name = 'SecurityError';
        throw err;
      },
    });
    assert.equal(resolveIndexedDbFactory(), null);
  });
});

describe('R575: restricted storage SecurityError resilience across all entry points', () => {
  let originalWindow: PropertyDescriptor | undefined;
  let originalLocalStorage: PropertyDescriptor | undefined;
  let originalIndexedDb: PropertyDescriptor | undefined;

  beforeEach(() => {
    originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
    originalLocalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    originalIndexedDb = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
    resetDeveloperDiagnosticsSessionForTests();

    const makeThrowingGetter = () => {
      const err = new Error('The operation is insecure.');
      err.name = 'SecurityError';
      throw err;
    };
    const blockedWindow = {};
    Object.defineProperty(blockedWindow, 'localStorage', {
      configurable: true,
      get: makeThrowingGetter,
    });
    Object.defineProperty(blockedWindow, 'indexedDB', {
      configurable: true,
      get: makeThrowingGetter,
    });
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: blockedWindow,
    });
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get: makeThrowingGetter,
    });
    Object.defineProperty(globalThis, 'indexedDB', {
      configurable: true,
      get: makeThrowingGetter,
    });
  });

  afterEach(() => {
    resetDeveloperDiagnosticsSessionForTests();
    restoreDescriptor(globalThis, 'window', originalWindow);
    restoreDescriptor(globalThis, 'localStorage', originalLocalStorage);
    restoreDescriptor(globalThis, 'indexedDB', originalIndexedDb);
  });

  it('runs all 9 guarded storage entry points without throwing when getters throw SecurityError', async () => {
    assert.equal(resolveDevicePreferenceStorage(), null);
    assert.equal(isDeveloperDiagnosticsEnabled(), false);
    setDeveloperDiagnosticsEnabled(true);
    assert.equal(isDeveloperDiagnosticsEnabled(), true);

    assert.equal(loadPersistedFmState(), null);
    await clearPersistedFmState();
    assert.equal(await loadPersistedFmStateFromIndexedDb(), null);
    clearCoreLocalStorageFallback();

    assert.equal(readStoredHubToken(), null);
    storeHubToken('secret-token');
    const seenAuth: Array<string | null> = [];
    const response = await hubAuthFetch(
      '/api/health',
      {},
      {
        fetchImpl: (async (_input: RequestInfo | URL, init: RequestInit = {}) => {
          seenAuth.push(new Headers(init.headers).get('x-hub-access-token'));
          return new Response('{}', { status: 200 });
        }) as typeof fetch,
      },
    );
    assert.equal(response.status, 200);
    assert.deepEqual(seenAuth, [null]);

    assert.equal(await openSaveCacheDb(), null);
  });
});

describe('R626: resolveDevicePreferenceStorage bypasses Demo Mode scope', () => {
  let originalWindow: PropertyDescriptor | undefined;
  let originalLocalStorage: PropertyDescriptor | undefined;

  beforeEach(() => {
    originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
    originalLocalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    Reflect.deleteProperty(globalThis, 'window');
    Reflect.deleteProperty(globalThis, 'localStorage');
  });

  afterEach(() => {
    restoreDescriptor(globalThis, 'window', originalWindow);
    restoreDescriptor(globalThis, 'localStorage', originalLocalStorage);
  });

  it('returns real persistent localStorage while Demo Mode isolates resolveBrowserStorage', () => {
    const persistent = createFakeStorage();
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: { localStorage: persistent },
    });

    const demoMemory = createMemoryStorage();
    const token = Symbol('r626-demo-scope');
    activateDemoSessionStorage(token, demoMemory);
    try {
      assert.equal(isDemoSessionStorageActive(), true);
      assert.equal(resolveBrowserStorage(), demoMemory);
      assert.equal(resolveDevicePreferenceStorage(), persistent);
      assert.equal(resolveDevicePreferenceStorage(), resolvePersistentBrowserStorage());
    } finally {
      deactivateDemoSessionStorage(token);
    }

    assert.equal(isDemoSessionStorageActive(), false);
    assert.equal(resolveBrowserStorage(), persistent);
    assert.equal(resolveDevicePreferenceStorage(), persistent);
  });
});

function hasDirectStorageReference(source: string): boolean {
  const stripped = source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1')
    .replace(/'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`/g, "''");
  return (
    /\b(?:localStorage|indexedDB)\b/.test(stripped) ||
    /\b(?:window|globalThis)\.sessionStorage\b/.test(stripped)
  );
}

describe('R575: static browser storage boundary guard', () => {
  it('detects direct localStorage, indexedDB, and sessionStorage references in sample snippets', () => {
    assert.equal(hasDirectStorageReference('const s = window.localStorage.getItem("k");'), true);
    assert.equal(hasDirectStorageReference('if (typeof localStorage !== "undefined") {}'), true);
    assert.equal(hasDirectStorageReference('const idb = window.indexedDB;'), true);
    assert.equal(hasDirectStorageReference('if (typeof indexedDB !== "undefined") {}'), true);
    assert.equal(hasDirectStorageReference('window.sessionStorage.setItem("a", "b");'), true);
    assert.equal(
      hasDirectStorageReference(
        '// localStorage and indexedDB comments are allowed\nconst x = "localStorage";',
      ),
      false,
    );
  });

  it('forbids direct localStorage, indexedDB, and window/globalThis.sessionStorage in production src/ files outside src/utils/browserStorage.ts', () => {
    const srcDir = path.resolve(import.meta.dirname, '..');
    const repoRoot = path.resolve(srcDir, '..');
    const violations: string[] = [];

    const walk = (dir: string): void => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (entry.name === 'test' || entry.name === 'testUtils') continue;
          walk(fullPath);
          continue;
        }
        if (!/\.(?:ts|tsx)$/.test(entry.name)) continue;
        if (/\.test\.(?:ts|tsx)$/.test(entry.name)) continue;
        const relPath = path.relative(repoRoot, fullPath).replaceAll(path.sep, '/');
        if (relPath === 'src/utils/browserStorage.ts') continue;
        if (hasDirectStorageReference(fs.readFileSync(fullPath, 'utf8'))) {
          violations.push(relPath);
        }
      }
    };

    walk(srcDir);
    assert.deepEqual(
      violations,
      [],
      `Direct localStorage / indexedDB / sessionStorage access is forbidden outside src/utils/browserStorage.ts: ${violations.join(', ')}`,
    );
  });

  it('R667: resolveTabSessionStorage resolves window.sessionStorage safely, returns null on SecurityError, and removeStorageKeysByPrefix clears matching keys without throwing', () => {
    const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
    const originalSessionStorage = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
    try {
      const entries = new Map<string, string>([
        ['ph_phc_abc_posthog', '{"distinct_id":"anon-1"}'],
        ['__ph_opt_in_out_phc_abc', '1'],
        ['fm27_session_started_v1', '1'],
        ['unrelated_key', 'keep'],
      ]);
      const fakeTabStorage: TabStorageLike = {
        get length() {
          return entries.size;
        },
        key: (index: number) => Array.from(entries.keys())[index] ?? null,
        getItem: (key: string) => entries.get(key) ?? null,
        setItem: (key: string, value: string) => {
          entries.set(key, String(value));
        },
        removeItem: (key: string) => {
          entries.delete(key);
        },
      };

      Object.defineProperty(globalThis, 'window', {
        value: { sessionStorage: fakeTabStorage },
        configurable: true,
        writable: true,
      });
      assert.equal(resolveTabSessionStorage(), fakeTabStorage);

      removeStorageKeysByPrefix(fakeTabStorage, ['ph_', '__ph_']);
      assert.equal(entries.has('ph_phc_abc_posthog'), false);
      assert.equal(entries.has('__ph_opt_in_out_phc_abc'), false);
      assert.equal(entries.get('fm27_session_started_v1'), '1');
      assert.equal(entries.get('unrelated_key'), 'keep');

      // Throwing getter returns null instead of throwing
      Object.defineProperty(globalThis, 'window', {
        value: {
          get sessionStorage() {
            throw new DOMException('Blocked', 'SecurityError');
          },
        },
        configurable: true,
        writable: true,
      });
      Reflect.deleteProperty(globalThis, 'sessionStorage');
      assert.equal(resolveTabSessionStorage(), null);

      // Throwing removeItem / null / minimal storage never throws
      removeStorageKeysByPrefix(null, ['ph_']);
      removeStorageKeysByPrefix(createMemoryStorage({ ph_test: '1' }), ['ph_']);
      removeStorageKeysByPrefix(
        {
          length: 1,
          key: () => 'ph_bad',
          getItem: () => '1',
          setItem: () => {},
          removeItem: () => {
            throw new Error('blocked');
          },
        },
        ['ph_'],
      );
    } finally {
      if (originalWindow) {
        Object.defineProperty(globalThis, 'window', originalWindow);
      } else {
        Reflect.deleteProperty(globalThis, 'window');
      }
      if (originalSessionStorage) {
        Object.defineProperty(globalThis, 'sessionStorage', originalSessionStorage);
      } else {
        Reflect.deleteProperty(globalThis, 'sessionStorage');
      }
    }
  });
});
