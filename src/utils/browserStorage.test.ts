import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  activateDemoSessionStorage,
  createMemoryStorage,
  deactivateDemoSessionStorage,
  isDemoSessionStorageActive,
  isQuotaExceededError,
  resolveBrowserStorage,
  resolvePersistentBrowserStorage,
  writeJsonStorage,
  writeStringStorage,
  type StorageLike,
} from './browserStorage';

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
