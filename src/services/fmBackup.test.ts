import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BACKUP_FORMAT_VERSION,
  commitFmStateBackup,
  exportFmStateBackupJson,
  parseFmStateBackupJson,
} from './fmBackup';
import { resetCrossTabSyncForTests } from './crossTabSync';
import {
  CURRENT_SCHEMA_VERSION,
  FM27_STORAGE_KEY,
  FM27_TRACKED_TARGETS_KEY,
  savePersistedFmState,
} from './fmStorage';
import {
  activateDemoSessionStorage,
  createMemoryStorage,
  deactivateDemoSessionStorage,
} from '../utils/browserStorage';
import {
  CHRONICLE_CHAPTERS_STORE,
  SAVE_CACHE_DB_NAME,
  SNAPSHOT_HISTORY_STORE,
} from './saveCacheDb';

test('R574: commitFmStateBackup broadcasts the committed IndexedDB revision even when localStorage writes fail', async () => {
  const hubStore = new Map<string, unknown>();
  const cacheStores = new Map<string, Map<string, unknown>>([
    [SNAPSHOT_HISTORY_STORE, new Map()],
    [CHRONICLE_CHAPTERS_STORE, new Map()],
  ]);
  const posted: Array<{ storeId?: string; revision?: number; syncedAt?: string }> = [];

  class FakeBroadcastChannel {
    onmessage: ((ev: { data: unknown }) => void) | null = null;
    postMessage(data: { storeId?: string; revision?: number; syncedAt?: string }) {
      posted.push(data);
    }
    close() {}
  }

  const prevWindow = (globalThis as { window?: unknown }).window;
  const prevIndexedDb = (globalThis as { indexedDB?: unknown }).indexedDB;

  const mockIndexedDb = {
    open: (name: string) => {
      const isSaveCache = name === SAVE_CACHE_DB_NAME;
      const req: Record<string, unknown> = {
        result: {
          objectStoreNames: {
            contains: (storeName: string) =>
              isSaveCache ? cacheStores.has(storeName) : storeName === 'hub_state',
          },
          close: () => {},
          transaction: () => {
            const tx: Record<string, unknown> = {};
            let scheduled = false;
            const scheduleComplete = () => {
              if (scheduled) return;
              scheduled = true;
              queueMicrotask(() => {
                if (typeof tx.oncomplete === 'function') (tx.oncomplete as () => void)();
              });
            };
            tx.objectStore = (storeName: string) => {
              const target = isSaveCache
                ? (cacheStores.get(storeName) ?? new Map<string, unknown>())
                : hubStore;
              return {
                get: (key: string) => {
                  const getReq: Record<string, unknown> = {};
                  queueMicrotask(() => {
                    getReq.result = target.get(key);
                    if (typeof getReq.onsuccess === 'function') (getReq.onsuccess as () => void)();
                  });
                  return getReq;
                },
                put: (val: unknown, key: string) => {
                  target.set(key, val);
                  scheduleComplete();
                },
                delete: (key: string) => {
                  target.delete(key);
                  scheduleComplete();
                },
                clear: () => {
                  target.clear();
                  scheduleComplete();
                },
              };
            };
            return tx;
          },
        },
      };
      queueMicrotask(() => {
        if (typeof req.onsuccess === 'function') (req.onsuccess as () => void)();
      });
      return req;
    },
  };

  // Seed IndexedDB at revision 4 while localStorage is unavailable (null) so backup commits to IndexedDB only
  hubStore.set(FM27_STORAGE_KEY, {
    version: 1,
    schemaVersion: CURRENT_SCHEMA_VERSION,
    lastSyncedAt: '2027-09-18T09:00:00.000Z',
    syncRevision: 4,
    saveDate: '18/09/2027',
    nextFixture: 'Old Fixture',
    leagueStandingSub: '#5',
    wageSpend: '£9K',
    balance: '£400K',
    players: [],
    matches: [],
    hydratedFmSave: null,
  });

  (globalThis as { indexedDB: unknown }).indexedDB = mockIndexedDb;
  (globalThis as { window: unknown }).window = {
    localStorage: null,
    indexedDB: mockIndexedDb,
    BroadcastChannel: FakeBroadcastChannel,
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  resetCrossTabSyncForTests('tab-fmbackup-r574');

  try {
    const result = await commitFmStateBackup({
      state: {
        version: 1,
        schemaVersion: CURRENT_SCHEMA_VERSION,
        lastSyncedAt: '2027-10-01T00:00:00.000Z',
        saveDate: '01/10/2027',
        nextFixture: 'Restored IDB Only Fixture',
        leagueStandingSub: '#1',
        wageSpend: '£10K',
        balance: '£500K',
        players: [],
        matches: [],
        hydratedFmSave: null,
      },
      trackedScoutTargets: [],
      saveHistory: [],
      chronicleChapters: [],
      companionStores: {},
      backupFormatVersion: BACKUP_FORMAT_VERSION,
    });

    assert.equal(result.ok, true);
    assert.equal(
      result.committedRevision,
      5,
      'must expose committed IndexedDB revision 5 on CommitFmStateBackupResult',
    );
    const campaignBroadcast = posted.find((m) => m.storeId === 'campaign');
    assert.ok(campaignBroadcast, 'must publish post-commit campaign cross-tab update');
    assert.equal(
      campaignBroadcast.revision,
      5,
      'must broadcast committed IndexedDB revision 5 even when localStorage is unavailable',
    );
    assert.ok(campaignBroadcast.syncedAt, 'must include committed IndexedDB syncedAt');

    const conflicts: unknown[] = [];
    const followUpSaved = await savePersistedFmState(
      {
        ...result.state,
        nextFixture: 'Post-Restore Edit Fixture',
      },
      {
        expectedRevision: result.committedRevision,
        onConflict: (conflict) => conflicts.push(conflict),
      },
    );
    assert.equal(
      followUpSaved,
      true,
      'subsequent savePersistedFmState using result.committedRevision must succeed without conflict',
    );
    assert.deepEqual(conflicts, []);
  } finally {
    resetCrossTabSyncForTests();
    if (prevWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = prevWindow;
    }
    if (prevIndexedDb === undefined) {
      delete (globalThis as { indexedDB?: unknown }).indexedDB;
    } else {
      (globalThis as { indexedDB?: unknown }).indexedDB = prevIndexedDb;
    }
  }
});

test('R622: exportFmStateBackupJson reads real persistent tracked targets and companion stores during Demo Mode', async () => {
  const persistentStorage = createMemoryStorage();
  persistentStorage.setItem(
    FM27_STORAGE_KEY,
    JSON.stringify({
      version: 1,
      schemaVersion: CURRENT_SCHEMA_VERSION,
      lastSyncedAt: '2027-10-05T12:00:00.000Z',
      saveDate: '05/10/2027',
      clubName: 'Real Saved FC',
      nextFixture: 'Derby Day',
      leagueStandingSub: '#2',
      wageSpend: '£50K',
      balance: '£2.4M',
      players: [],
      matches: [],
      hydratedFmSave: null,
    }),
  );
  persistentStorage.setItem(
    FM27_TRACKED_TARGETS_KEY,
    JSON.stringify([
      {
        uid: 42,
        name: 'Persistent Target',
        club: 'Gent',
        position: 'ST',
        age: 21,
      },
    ]),
  );
  persistentStorage.setItem(
    'fm27_shortlist_agent_quotes_v1',
    JSON.stringify({
      '42': {
        targetUid: 42,
        interest: 'interested',
        dealType: 'permanent',
        quotedWagePw: 5000,
        quotedFee: 500000,
        updatedAt: '2027-10-05T12:00:00.000Z',
      },
    }),
  );

  const prevWindow = (globalThis as { window?: unknown }).window;
  const prevIndexedDb = (globalThis as { indexedDB?: unknown }).indexedDB;
  (globalThis as { window: unknown }).window = {
    localStorage: persistentStorage,
    indexedDB: undefined,
  };
  delete (globalThis as { indexedDB?: unknown }).indexedDB;

  const demoToken = Symbol('r622-demo-session');
  activateDemoSessionStorage(demoToken, createMemoryStorage());
  try {
    const json = await exportFmStateBackupJson();
    assert.ok(json, 'must export real persisted backup JSON while Demo Mode is active');
    const parsed = JSON.parse(json) as {
      backupFormatVersion: number;
      clubName: string;
      trackedScoutTargets: Array<{ name: string }>;
      companionStores: { shortlistAgentQuotes?: Record<string, { targetUid: number }> };
    };
    assert.equal(parsed.backupFormatVersion, BACKUP_FORMAT_VERSION);
    assert.equal(parsed.clubName, 'Real Saved FC');
    assert.equal(parsed.trackedScoutTargets.length, 1);
    assert.equal(parsed.trackedScoutTargets[0]?.name, 'Persistent Target');
    assert.equal(parsed.companionStores.shortlistAgentQuotes?.['42']?.targetUid, 42);
  } finally {
    deactivateDemoSessionStorage(demoToken);
    if (prevWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = prevWindow;
    }
    if (prevIndexedDb === undefined) {
      delete (globalThis as { indexedDB?: unknown }).indexedDB;
    } else {
      (globalThis as { indexedDB?: unknown }).indexedDB = prevIndexedDb;
    }
  }
});

test('R656: exportFmStateBackupJson exports tracked targets and companion stores when core campaign state is null', async () => {
  const { activateDemoSessionStorage, createMemoryStorage, deactivateDemoSessionStorage } =
    await import('../utils/browserStorage.ts');
  const persistentStorage = createMemoryStorage();
  persistentStorage.setItem(
    FM27_TRACKED_TARGETS_KEY,
    JSON.stringify([
      {
        uid: 88,
        name: 'Tracked Only Target',
        club: 'Club Brugge',
        position: 'CM',
        age: 20,
      },
    ]),
  );
  persistentStorage.setItem(
    'fm27_shortlist_agent_quotes_v1',
    JSON.stringify({
      '88': {
        targetUid: 88,
        interest: 'interested',
        dealType: 'permanent',
        quotedWagePw: 4000,
        quotedFee: 250000,
        updatedAt: '2027-10-10T12:00:00.000Z',
      },
    }),
  );

  const prevWindow = (globalThis as { window?: unknown }).window;
  const prevIndexedDb = (globalThis as { indexedDB?: unknown }).indexedDB;
  (globalThis as { window: unknown }).window = {
    localStorage: persistentStorage,
    indexedDB: undefined,
  };
  delete (globalThis as { indexedDB?: unknown }).indexedDB;

  const demoToken = Symbol('r656-secondary-only-export');
  activateDemoSessionStorage(demoToken, createMemoryStorage());
  try {
    const json = await exportFmStateBackupJson();
    assert.ok(json, 'must export backup JSON when only tracked targets or companion stores exist');
    const parsed = JSON.parse(json) as {
      backupFormatVersion: number;
      saveDate: string;
      players: unknown[];
      trackedScoutTargets: Array<{ name: string }>;
      companionStores: { shortlistAgentQuotes?: Record<string, { targetUid: number }> };
    };
    assert.equal(parsed.backupFormatVersion, BACKUP_FORMAT_VERSION);
    assert.equal(parsed.saveDate, '');
    assert.deepEqual(parsed.players, []);
    assert.equal(parsed.trackedScoutTargets[0]?.name, 'Tracked Only Target');
    assert.equal(parsed.companionStores.shortlistAgentQuotes?.['88']?.targetUid, 88);
  } finally {
    deactivateDemoSessionStorage(demoToken);
    if (prevWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = prevWindow;
    }
    if (prevIndexedDb === undefined) {
      delete (globalThis as { indexedDB?: unknown }).indexedDB;
    } else {
      (globalThis as { indexedDB?: unknown }).indexedDB = prevIndexedDb;
    }
  }
});

test('R656: commitFmStateBackup fails closed when localStorage is unavailable and backup carries localStorage-backed extras without writing IDB or broadcasting', async () => {
  const { commitFmStateBackup } = await import('./fmBackup.ts');
  const prevWindow = (globalThis as { window?: unknown }).window;
  const prevIndexedDb = (globalThis as { indexedDB?: unknown }).indexedDB;
  const prevBroadcastChannel = (globalThis as { BroadcastChannel?: unknown }).BroadcastChannel;
  const prevGlobalLocalStorageDescriptor = Object.getOwnPropertyDescriptor(
    globalThis,
    'localStorage',
  );

  let idbOpenCalls = 0;
  let idbWriteCalls = 0;
  const broadcastMessages: unknown[] = [];

  class SpyBroadcastChannel {
    name: string;
    onmessage: ((ev: MessageEvent) => void) | null = null;
    constructor(name: string) {
      this.name = name;
    }
    postMessage(msg: unknown) {
      broadcastMessages.push(msg);
    }
    close() {}
  }

  const spyIndexedDb = {
    open: () => {
      idbOpenCalls += 1;
      const req: Record<string, unknown> = {};
      const db = {
        objectStoreNames: { contains: () => true },
        transaction: (_store: string, mode: string) => {
          if (mode === 'readwrite') idbWriteCalls += 1;
          const tx: Record<string, unknown> = {
            oncomplete: null,
            onerror: null,
            onabort: null,
            objectStore: () => ({
              get: () => {
                const r: Record<string, unknown> = { result: null };
                queueMicrotask(() => (r.onsuccess as (() => void) | null)?.());
                return r;
              },
              put: () => {
                idbWriteCalls += 1;
              },
              delete: () => {
                idbWriteCalls += 1;
              },
            }),
          };
          if (mode === 'readwrite') {
            queueMicrotask(() => (tx.oncomplete as (() => void) | null)?.());
          }
          return tx;
        },
        close: () => {},
      };
      queueMicrotask(() => {
        req.result = db;
        (req.onsuccess as (() => void) | null)?.();
      });
      return req;
    },
  };

  resetCrossTabSyncForTests();
  (globalThis as { BroadcastChannel?: unknown }).BroadcastChannel = SpyBroadcastChannel;
  (globalThis as { window: unknown }).window = {
    localStorage: undefined,
    indexedDB: spyIndexedDb,
    BroadcastChannel: SpyBroadcastChannel,
  };
  Object.defineProperty(globalThis, 'localStorage', {
    value: undefined,
    configurable: true,
    writable: true,
  });
  (globalThis as { indexedDB?: unknown }).indexedDB = spyIndexedDb;

  try {
    const result = await commitFmStateBackup({
      state: {
        version: 1,
        schemaVersion: CURRENT_SCHEMA_VERSION,
        lastSyncedAt: '2027-11-01T00:00:00.000Z',
        saveDate: '01/11/2027',
        nextFixture: '--',
        leagueStandingSub: '--',
        wageSpend: '--',
        balance: '--',
        players: [],
        matches: [],
        hydratedFmSave: null,
      },
      trackedScoutTargets: [
        { uid: 91, name: 'Must Not Drop', club: 'Antwerp', position: 'RB', age: 22 } as never,
      ],
      saveHistory: [],
      chronicleChapters: [],
      companionStores: {},
    });
    assert.equal(result.ok, false);
    assert.equal(result.persisted, false);
    assert.equal(result.error, 'storage_write_failed');
    assert.equal(idbOpenCalls, 0, 'pre-write abort must not open IndexedDB');
    assert.equal(idbWriteCalls, 0, 'pre-write abort must perform zero IndexedDB writes');
    assert.equal(
      broadcastMessages.length,
      0,
      'pre-write abort must emit zero BroadcastChannel messages',
    );
  } finally {
    resetCrossTabSyncForTests();
    if (prevBroadcastChannel === undefined) {
      delete (globalThis as { BroadcastChannel?: unknown }).BroadcastChannel;
    } else {
      (globalThis as { BroadcastChannel?: unknown }).BroadcastChannel = prevBroadcastChannel;
    }
    if (prevGlobalLocalStorageDescriptor) {
      Object.defineProperty(globalThis, 'localStorage', prevGlobalLocalStorageDescriptor);
    } else {
      delete (globalThis as { localStorage?: unknown }).localStorage;
    }
    if (prevWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = prevWindow;
    }
    if (prevIndexedDb === undefined) {
      delete (globalThis as { indexedDB?: unknown }).indexedDB;
    } else {
      (globalThis as { indexedDB?: unknown }).indexedDB = prevIndexedDb;
    }
  }
});

test('R826: commitFmStateBackup defers same-tab governance & radar notifications until commit succeeds and emits rollback notifications on IndexedDB failure', async () => {
  const { subscribeGovernanceStoreUpdates } = await import('../utils/governanceStoreSync');
  const { FM27_RADAR_DISMISSALS_KEY, subscribeRadarDismissalsUpdates } =
    await import('../utils/managerActionRadarDismissalsSchema');
  const { TACTIC_ROLE_OVERRIDES_STORAGE_KEY } = await import('../utils/tacticRoleOverridesSchema');
  const { FM27_DICTIONARY_STORAGE_KEY } = await import('../utils/fm27BinaryDictionarySchema');
  const { evictCachedSaveCacheDb } = await import('./saveCacheDb');

  evictCachedSaveCacheDb();

  const backing = new Map<string, string>();
  const storage = {
    getItem: (key: string) => backing.get(key) ?? null,
    setItem: (key: string, value: string) => {
      backing.set(key, value);
    },
    removeItem: (key: string) => {
      backing.delete(key);
    },
  };

  // Seed prior committed values in localStorage
  const priorOverrides = {
    bySlot: { 'prior#0::9': { ipRole: 'Poacher', oopRole: 'Pressing Forward' } },
    byFingerprint: {},
  };
  const priorDict = {
    schemaVersion: 1 as const,
    fmBuild: '27.2.1',
    updatedAtIso: '2027-01-01T00:00:00.000Z',
    roleMappings: {
      'ST::ip::r:prior': {
        key: 'ST::ip::r:prior',
        positionBucket: 'ST',
        phase: 'ip' as const,
        roleBits: 'prior',
        trailBits: null,
        roleCoreSignature: 'r:prior',
        roleName: 'Poacher',
        provenance: 'user_confirmed' as const,
        updatedAtIso: '2027-01-01T00:00:00.000Z',
      },
    },
    teamInstructionMappings: {},
    styleCodeMappings: {},
    playerInstructionMappings: {},
    governanceOffsetRules: {},
  };
  const priorDismissals = {
    v: 1,
    clubs: { 'club:prior': { saveDate: '2027-01-01', alertIds: ['prior-alert'] } },
  };
  storage.setItem(TACTIC_ROLE_OVERRIDES_STORAGE_KEY, JSON.stringify(priorOverrides));
  storage.setItem(FM27_DICTIONARY_STORAGE_KEY, JSON.stringify(priorDict));
  storage.setItem(FM27_RADAR_DISMISSALS_KEY, JSON.stringify(priorDismissals));

  let failSaveCacheTx = true;
  const hubStore = new Map<string, unknown>();
  const cacheStores = new Map<string, Map<string, unknown>>([
    [SNAPSHOT_HISTORY_STORE, new Map()],
    [CHRONICLE_CHAPTERS_STORE, new Map()],
  ]);

  const mockIndexedDb = {
    open: (name: string) => {
      const isSaveCache = name === SAVE_CACHE_DB_NAME;
      const req: Record<string, unknown> = {
        result: {
          objectStoreNames: {
            contains: (storeName: string) =>
              isSaveCache ? cacheStores.has(storeName) : storeName === 'hub_state',
          },
          close: () => {},
          transaction: () => {
            const tx: Record<string, unknown> = {};
            let scheduled = false;
            const scheduleEnd = () => {
              if (scheduled) return;
              scheduled = true;
              queueMicrotask(() => {
                if (isSaveCache && failSaveCacheTx) {
                  tx.error = Object.assign(new Error('QuotaExceededError'), {
                    name: 'QuotaExceededError',
                  });
                  if (typeof tx.onerror === 'function') (tx.onerror as () => void)();
                } else if (typeof tx.oncomplete === 'function') {
                  (tx.oncomplete as () => void)();
                }
              });
            };
            tx.objectStore = (storeName: string) => {
              const target = isSaveCache
                ? (cacheStores.get(storeName) ?? new Map<string, unknown>())
                : hubStore;
              return {
                get: (key: string) => {
                  const getReq: Record<string, unknown> = {};
                  queueMicrotask(() => {
                    getReq.result = target.get(key);
                    if (typeof getReq.onsuccess === 'function') (getReq.onsuccess as () => void)();
                  });
                  return getReq;
                },
                getAll: () => {
                  const getReq: Record<string, unknown> = {};
                  queueMicrotask(() => {
                    getReq.result = Array.from(target.values());
                    if (typeof getReq.onsuccess === 'function') (getReq.onsuccess as () => void)();
                    scheduleEnd();
                  });
                  return getReq;
                },
                getAllKeys: () => {
                  const getReq: Record<string, unknown> = {};
                  queueMicrotask(() => {
                    getReq.result = Array.from(target.keys());
                    if (typeof getReq.onsuccess === 'function') (getReq.onsuccess as () => void)();
                    scheduleEnd();
                  });
                  return getReq;
                },
                openCursor: () => {
                  const cursorReq: Record<string, unknown> = {};
                  queueMicrotask(() => {
                    cursorReq.result = null;
                    if (typeof cursorReq.onsuccess === 'function') {
                      (cursorReq.onsuccess as () => void)();
                    }
                    scheduleEnd();
                  });
                  return cursorReq;
                },
                put: (val: unknown, key?: string) => {
                  target.set(key ?? String(target.size), val);
                  scheduleEnd();
                },
                delete: (key: string) => {
                  target.delete(key);
                  scheduleEnd();
                },
                clear: () => {
                  target.clear();
                  scheduleEnd();
                },
              };
            };
            return tx;
          },
        },
      };
      queueMicrotask(() => {
        if (typeof req.onsuccess === 'function') (req.onsuccess as () => void)();
      });
      return req;
    },
  };

  const prevWindow = (globalThis as { window?: unknown }).window;
  const prevIndexedDb = (globalThis as { indexedDB?: unknown }).indexedDB;
  const prevWarn = console.warn;
  console.warn = () => {};
  (globalThis as { indexedDB: unknown }).indexedDB = mockIndexedDb;
  (globalThis as { window: unknown }).window = {
    localStorage: storage,
    indexedDB: mockIndexedDb,
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  resetCrossTabSyncForTests('tab-fmbackup-r826');

  const observedOverrides: Array<string | null> = [];
  const observedDict: Array<string | null> = [];
  const observedRadar: Array<string | null> = [];

  const unsubOverrides = subscribeGovernanceStoreUpdates(
    ['tacticRoleOverrides'],
    () => observedOverrides.push(storage.getItem(TACTIC_ROLE_OVERRIDES_STORAGE_KEY)),
    storage,
  );
  const unsubDict = subscribeGovernanceStoreUpdates(
    ['binaryDictionary'],
    () => observedDict.push(storage.getItem(FM27_DICTIONARY_STORAGE_KEY)),
    storage,
  );
  const unsubRadar = subscribeRadarDismissalsUpdates(
    () => observedRadar.push(storage.getItem(FM27_RADAR_DISMISSALS_KEY)),
    storage,
  );

  const incomingBackup = {
    state: {
      version: 1 as const,
      schemaVersion: CURRENT_SCHEMA_VERSION,
      lastSyncedAt: '2027-11-10T12:00:00.000Z',
      saveDate: '10/11/2027',
      nextFixture: 'Incoming Fixture',
      leagueStandingSub: '#1',
      wageSpend: '£20K',
      balance: '£1.0M',
      players: [],
      matches: [],
      hydratedFmSave: null,
    },
    trackedScoutTargets: [],
    saveHistory: [
      {
        cacheKey: 'club:incoming::10/11/2027',
        saveDate: '10/11/2027',
        clubName: 'Incoming FC',
        savedAt: '2027-11-10T12:00:00.000Z',
        players: [],
      } as never,
    ],
    chronicleChapters: [],
    companionStores: {
      tacticRoleOverrides: {
        bySlot: { 'incoming#0::9': { ipRole: 'Channel Forward', oopRole: 'Pressing Forward' } },
        byFingerprint: {},
      },
      binaryDictionary: {
        ...priorDict,
        roleMappings: {
          'ST::ip::r:incoming': {
            ...priorDict.roleMappings['ST::ip::r:prior'],
            key: 'ST::ip::r:incoming',
            roleName: 'Channel Forward',
          },
        },
      },
      radarDismissals: {
        v: 1 as const,
        clubs: { 'club:incoming': { saveDate: '2027-11-10', alertIds: ['incoming-alert'] } },
      },
    },
    backupFormatVersion: BACKUP_FORMAT_VERSION,
  };

  try {
    // 1. IndexedDB write fails -> rollback occurs; listeners must NEVER see uncommitted incoming values
    // and MUST fire once after rollback with the restored prior values.
    const failedResult = await commitFmStateBackup(incomingBackup);
    assert.equal(failedResult.ok, false);
    assert.equal(observedOverrides.length, 1);
    assert.equal(observedDict.length, 1);
    assert.equal(observedRadar.length, 1);
    assert.ok(observedOverrides[0]?.includes('Poacher'));
    assert.ok(!observedOverrides[0]?.includes('Channel Forward'));
    assert.ok(observedDict[0]?.includes('Poacher'));
    assert.ok(observedRadar[0]?.includes('prior-alert'));
    assert.ok(!observedRadar[0]?.includes('incoming-alert'));

    // 2. IndexedDB write succeeds -> listeners fire once after commit with the new committed values
    observedOverrides.length = 0;
    observedDict.length = 0;
    observedRadar.length = 0;
    failSaveCacheTx = false;

    const okResult = await commitFmStateBackup(incomingBackup);
    assert.equal(okResult.ok, true);
    assert.equal(observedOverrides.length, 1);
    assert.equal(observedDict.length, 1);
    assert.equal(observedRadar.length, 1);
    assert.ok(observedOverrides[0]?.includes('Channel Forward'));
    assert.ok(observedDict[0]?.includes('Channel Forward'));
    assert.ok(observedRadar[0]?.includes('incoming-alert'));
  } finally {
    unsubOverrides();
    unsubDict();
    unsubRadar();
    evictCachedSaveCacheDb();
    console.warn = prevWarn;
    resetCrossTabSyncForTests();
    if (prevWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = prevWindow;
    }
    if (prevIndexedDb === undefined) {
      delete (globalThis as { indexedDB?: unknown }).indexedDB;
    } else {
      (globalThis as { indexedDB?: unknown }).indexedDB = prevIndexedDb;
    }
  }
});

test('parseFmStateBackupJson filters malformed core array entries, rejects array hydratedFmSave, and drops saveHistory missing capturedAt', () => {
  const prevWarn = console.warn;
  console.warn = () => {};
  try {
    const parsed = parseFmStateBackupJson(
      JSON.stringify({
        backupFormatVersion: BACKUP_FORMAT_VERSION,
        version: 1,
        schemaVersion: CURRENT_SCHEMA_VERSION,
        lastSyncedAt: '2027-11-12T10:00:00.000Z',
        saveDate: '12/11/2027',
        nextFixture: 'vs Anderlecht',
        leagueStandingSub: '#2',
        wageSpend: '£12K',
        balance: '£1.2M',
        players: [null, 'bad', 123, { id: 'p-1', name: 'Valid Player', xG: 1.5 }],
        matches: [
          null,
          'bad-match',
          ['nested'],
          {
            id: 'm-1',
            source: 'FM_SAVE',
            shotsFor: '10',
            shotsAgainst: '5',
            xGFor: 1.4,
            xGAgainst: 0.7,
          },
        ],
        staff: [null, 'bad-staff', { id: 's-1', name: 'Valid Coach' }],
        recruitmentCases: [null, { id: 'rc-1', name: 'Valid Case' }],
        shortlists: [null, { id: 'sl-1', name: 'Valid List' }],
        hydratedFmSave: ['invalid-array-hydrated'],
        saveHistory: [
          { cacheKey: 'missing-captured-at', players: [] },
          { cacheKey: 'non-string-captured-at', capturedAt: 12345, players: [] },
          { cacheKey: 'valid-history', capturedAt: '2027-11-12T10:00:00.000Z', players: [] },
        ],
      }),
    );

    assert.equal(parsed.ok, true);
    if (parsed.ok) {
      assert.equal(parsed.backup.state.players.length, 1);
      assert.equal(parsed.backup.state.matches.length, 1);
      assert.equal(parsed.backup.state.staff?.length, 1);
      assert.equal(parsed.backup.state.recruitmentCases?.length, 1);
      assert.equal(parsed.backup.state.shortlists?.length, 1);
      assert.equal(parsed.backup.state.hydratedFmSave, null);
      assert.equal(parsed.backup.saveHistory.length, 1);
      assert.equal(parsed.backup.saveHistory[0].cacheKey, 'valid-history');
    }
  } finally {
    console.warn = prevWarn;
  }
});
