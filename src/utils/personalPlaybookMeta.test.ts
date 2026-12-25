import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BUILT_IN_PLAYBOOK_NAMES,
  DEFAULT_PLAYBOOK_ID,
  getActivePlaybookMeta,
  PERSONAL_PLAYBOOK_STORAGE_KEY,
  readPersonalPlaybookStore,
  subscribePersonalPlaybookUpdates,
} from './personalPlaybookMeta';
import { BUILT_IN_PLAYBOOK_TEMPLATES } from './personalPlaybook';

test('R360: BUILT_IN_PLAYBOOK_NAMES matches BUILT_IN_PLAYBOOK_TEMPLATES exactly', () => {
  for (const template of BUILT_IN_PLAYBOOK_TEMPLATES) {
    assert.equal(BUILT_IN_PLAYBOOK_NAMES[template.id], template.name);
  }
  assert.equal(Object.keys(BUILT_IN_PLAYBOOK_NAMES).length, BUILT_IN_PLAYBOOK_TEMPLATES.length);
});

test('R360: getActivePlaybookMeta resolves custom, built-in, and fallback playbooks without heavy imports', () => {
  const defaultMeta = getActivePlaybookMeta({
    activePlaybookId: DEFAULT_PLAYBOOK_ID,
    customPlaybooks: [],
  });
  assert.deepEqual(defaultMeta, {
    id: DEFAULT_PLAYBOOK_ID,
    name: BUILT_IN_PLAYBOOK_NAMES[DEFAULT_PLAYBOOK_ID],
    source: 'template',
  });

  const builtInMeta = getActivePlaybookMeta({
    activePlaybookId: 'high-press-youth',
    customPlaybooks: [],
  });
  assert.deepEqual(builtInMeta, {
    id: 'high-press-youth',
    name: 'High-Press Youth Developer',
    source: 'template',
  });

  const customMeta = getActivePlaybookMeta({
    activePlaybookId: 'custom-1',
    customPlaybooks: [
      {
        id: 'custom-1',
        name: 'Anderlecht 4-2-3-1',
        subtitle: 'Custom',
        source: 'custom',
        preferredShape: '4-2-3-1',
        playingStyle: '',
        clubAims: '',
        recruitmentPhilosophy: '',
        nonNegotiables: [],
        rules: [],
        updatedAt: '2026-12-01',
      },
    ],
  });
  assert.deepEqual(customMeta, {
    id: 'custom-1',
    name: 'Anderlecht 4-2-3-1',
    source: 'custom',
  });

  const unknownMeta = getActivePlaybookMeta({
    activePlaybookId: 'non-existent-id',
    customPlaybooks: [],
  });
  assert.deepEqual(unknownMeta, defaultMeta);
});

test('R360: readPersonalPlaybookStore handles null storage, missing key, corrupt JSON, and valid JSON', () => {
  assert.deepEqual(readPersonalPlaybookStore(null), {
    activePlaybookId: DEFAULT_PLAYBOOK_ID,
    customPlaybooks: [],
  });
  assert.deepEqual(
    readPersonalPlaybookStore({
      getItem: () => null,
    }),
    {
      activePlaybookId: DEFAULT_PLAYBOOK_ID,
      customPlaybooks: [],
    },
  );
  assert.deepEqual(
    readPersonalPlaybookStore({
      getItem: () => '{invalid json',
    }),
    {
      activePlaybookId: DEFAULT_PLAYBOOK_ID,
      customPlaybooks: [],
    },
  );
  const validStore = readPersonalPlaybookStore({
    getItem: (key) =>
      key === PERSONAL_PLAYBOOK_STORAGE_KEY
        ? JSON.stringify({ activePlaybookId: 'pragmatic-counter', customPlaybooks: [] })
        : null,
  });
  assert.equal(validStore.activePlaybookId, 'pragmatic-counter');
});

test('R360: subscribePersonalPlaybookUpdates works safely without window', () => {
  const unsubscribe = subscribePersonalPlaybookUpdates(() => {});
  assert.equal(typeof unsubscribe, 'function');
  unsubscribe();
});

test('R794: subscribePersonalPlaybookUpdates passes local vs cross-tab source argument', async () => {
  const { PERSONAL_PLAYBOOK_UPDATED_EVENT } = await import('./personalPlaybookMeta');
  const { resetCrossTabSyncForTests } = await import('../services/crossTabSync');
  resetCrossTabSyncForTests('tab-playbook-meta');

  const listeners = new Map<string, Set<(event?: unknown) => void>>();
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      addEventListener: (type: string, fn: (event?: unknown) => void) => {
        let set = listeners.get(type);
        if (!set) {
          set = new Set();
          listeners.set(type, set);
        }
        set.add(fn);
      },
      removeEventListener: (type: string, fn: (event?: unknown) => void) => {
        listeners.get(type)?.delete(fn);
      },
    },
  });

  try {
    const receivedSources: Array<string | undefined> = [];
    const unsubscribe = subscribePersonalPlaybookUpdates((source) => {
      receivedSources.push(source);
    });

    // Fire local window event
    for (const fn of listeners.get(PERSONAL_PLAYBOOK_UPDATED_EVENT) ?? []) {
      fn();
    }
    assert.deepEqual(receivedSources, ['local']);

    // Fire cross-tab storage event on PERSONAL_PLAYBOOK_STORAGE_KEY
    for (const fn of listeners.get('storage') ?? []) {
      fn({
        key: PERSONAL_PLAYBOOK_STORAGE_KEY,
        newValue: JSON.stringify({ activePlaybookId: 'pragmatic-counter', customPlaybooks: [] }),
      });
    }
    assert.deepEqual(receivedSources, ['local', 'cross-tab']);

    unsubscribe();
  } finally {
    resetCrossTabSyncForTests();
    if (originalWindow) {
      Object.defineProperty(globalThis, 'window', originalWindow);
    } else {
      Reflect.deleteProperty(globalThis, 'window');
    }
  }
});
