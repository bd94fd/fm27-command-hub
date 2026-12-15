import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { resolveBrowserStorage, type StorageLike } from './browserStorage';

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
});
