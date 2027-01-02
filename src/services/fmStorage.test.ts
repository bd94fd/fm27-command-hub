import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { flushMicrotasks, waitForCondition, yieldToEventLoop } from '../testUtils/asyncSync.ts';
import {
  savePersistedFmState,
  savePersistedFmStateToIndexedDb,
  loadPersistedFmState,
  loadPersistedFmStateFromIndexedDb,
  clearPersistedFmState,
  loadTrackedScoutTargets,
  saveTrackedScoutTargets,
  toggleTrackedScoutTarget,
  isScoutTargetTracked,
  readLatestStoredCampaignRevision,
  readStoredCampaignRevision,
  CURRENT_SCHEMA_VERSION,
  FM27_HYDRATED_SAVE_KEY,
  FM27_STORAGE_KEY,
  FM27_STORAGE_META_KEY,
  FM27_TRACKED_TARGETS_KEY,
  migratePersistedState,
  normalizeCustomSetPieceRoutines,
  setSaveCacheDbLoaderForTests,
  validateCoreStateSchema,
  validateStateSchema,
  type FmHubPersistedState,
} from './fmStorage';
import {
  BACKUP_FORMAT_VERSION,
  commitFmStateBackup,
  exportFmStateBackupJson,
  parseFmStateBackupJson,
} from './fmBackup';
import { COMPANION_STORE_REGISTRY, replaceCompanionStores } from './companionStores';
import { PlayerRecord, MatchLogEntry, ShortlistRecord } from '../types/fm27';
import { RecruitmentTarget } from '../types/fmSave';

// Mock localStorage for Node test runner
const storageMap = new Map<string, string>();
const mockLocalStorage = {
  getItem: (key: string) => storageMap.get(key) ?? null,
  setItem: (key: string, val: string) => storageMap.set(key, val),
  removeItem: (key: string) => storageMap.delete(key),
  clear: () => storageMap.clear(),
};

const hadOriginalWindow = Object.hasOwn(globalThis, 'window');
const originalWindow = (globalThis as unknown as { window?: unknown }).window;

before(() => {
  (globalThis as unknown as { window: { localStorage: typeof mockLocalStorage } }).window = {
    localStorage: mockLocalStorage,
  };
});

after(() => {
  if (hadOriginalWindow) {
    (globalThis as unknown as { window: unknown }).window = originalWindow;
  } else {
    delete (globalThis as unknown as { window?: unknown }).window;
  }
});

const samplePlayer: PlayerRecord = {
  id: 'p1',
  number: 9,
  name: 'Mbey Epolo',
  position: 'ST (C)',
  apps: '5',
  minutes: 401,
  rating: 7.42,
  goals: 5,
  xG: 5.15,
  xGPer90: 1.16,
  assists: 1,
  xA: 0.25,
  xAPer90: 0.06,
  drbPer90: 0.45,
  prPassesPer90: 1.3,
  hdrPct: 48,
  intPer90: 0.3,
  tckPct: 0,
  personality: 'Fairly Determined',
  age: 26,
  ability: 3.5,
  potential: 4.0,
  expires: '30/06/2029',
  nation: 'Belgium',
  wagePw: 650,
  status: 'Starter',
  attributes: {
    pace: 13,
    acceleration: 12,
    stamina: 13,
    jumpingReach: 13,
    determination: 16,
    passing: 8,
    finishing: 14,
    tackling: 1,
    firstTouch: 14,
    decisions: 10,
    workRate: 8,
    offTheBall: 8,
  },
  ipRole: 'Poacher',
  oopRole: 'Central Outlet Centre Forward',
  notes: 'FM Save CA 92/PA 104',
};

const sampleMatch: MatchLogEntry = {
  id: 'm1',
  eventNumber: 34,
  date: '18/09/2027',
  competition: '1e Nationale VV',
  opponent: 'Jong Cercle',
  venue: 'A',
  result: 'W',
  score: '2 - 0',
  xGFor: 1.88,
  xGAgainst: 0.41,
  possession: 44,
  shotsFor: '13 (6)',
  shotsAgainst: '6 (1)',
  cccFor: 3,
  cccAgainst: 0,
  passCompletion: 85,
  goalTimeline: '22m Epolo, 58m Epolo',
  potm: 'Mbey Epolo (8.40)',
  defensiveWatchpoints: 'Clean sheet',
  tacticalAudit: 'Counter Positive win',
};

test('fmStorage saves, loads, and persists state across reloads', async () => {
  mockLocalStorage.clear();

  const success = await savePersistedFmState({
    saveDate: '18/09/2027',
    nextFixture: '02/10/2027 vs KFC Dessel Sport',
    leagueStandingSub: '#3 of 16 | 9 Pts',
    wageSpend: '£9,707 / £10,203 p/w',
    balance: '(£710K)',
    clubName: 'KVV Zelzate',
    players: [samplePlayer],
    matches: [sampleMatch],
    hydratedFmSave: null,
  });

  assert.equal(success, true);

  const loaded = loadPersistedFmState();
  assert.ok(loaded);
  assert.equal(loaded.saveDate, '18/09/2027');
  assert.equal(loaded.players.length, 1);
  assert.equal(loaded.players[0].name, 'Mbey Epolo');
  assert.equal(loaded.matches.length, 1);
  assert.equal(loaded.matches[0].opponent, 'Jong Cercle');
  assert.equal(loaded.version, 1);
  assert.ok(loaded.lastSyncedAt);
});

test('fmStorage clears persisted state completely including legacy snapshot key', async () => {
  await savePersistedFmState({
    saveDate: '18/09/2027',
    nextFixture: '',
    leagueStandingSub: '',
    wageSpend: '',
    balance: '',
    players: [samplePlayer],
    matches: [],
    hydratedFmSave: null,
  });
  mockLocalStorage.setItem(
    'fm27_command_hub_prev_snapshot_v1',
    JSON.stringify({ saveDate: '15/09/2027', playersCount: 1 }),
  );

  assert.ok(loadPersistedFmState());
  assert.ok(mockLocalStorage.getItem('fm27_command_hub_prev_snapshot_v1'));
  await clearPersistedFmState();
  assert.equal(loadPersistedFmState(), null);
  assert.equal(mockLocalStorage.getItem('fm27_command_hub_prev_snapshot_v1'), null);
});

test('fmStorage exports and imports JSON backups cleanly', async () => {
  mockLocalStorage.clear();

  await savePersistedFmState({
    saveDate: '18/09/2027',
    nextFixture: 'Dessel Sport',
    leagueStandingSub: '#3',
    wageSpend: '£9.7K',
    balance: '£-710K',
    players: [samplePlayer],
    matches: [sampleMatch],
    hydratedFmSave: null,
  });

  const exported = await exportFmStateBackupJson();
  assert.ok(exported);
  assert.ok(exported.includes('Mbey Epolo'));

  mockLocalStorage.clear();
  assert.equal(loadPersistedFmState(), null);

  const parsed = parseFmStateBackupJson(exported);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) throw new Error('Expected backup parse to succeed');
  const committed = await commitFmStateBackup(parsed.backup);
  assert.equal(committed.ok, true);
  assert.equal(committed.state.players[0].name, 'Mbey Epolo');

  // Corrupted JSON returns error without crashing
  const badImport = parseFmStateBackupJson('invalid json string');
  assert.equal(badImport.ok, false);
});

test('fmStorage persists Shortlist tracked targets with add/remove toggling', () => {
  mockLocalStorage.clear();

  const targetA: RecruitmentTarget = {
    uid: 9001,
    name: 'Lucas Janssens',
    age: 21,
    nationality: 'Belgium',
    primaryPosition: 'AMR',
    isFreeAgent: true,
    contractExpiryMonths: 0,
    demandedWageEur: 350,
    attributes: { pace: 15, acceleration: 15 },
  };
  const targetB: RecruitmentTarget = {
    uid: 9002,
    name: 'Tomasz Kowalski',
    age: 24,
    nationality: 'Poland',
    primaryPosition: 'DC',
    isFreeAgent: false,
    contractExpiryMonths: 5,
    demandedWageEur: 600,
    attributes: { positioning: 14, jumpingReach: 15 },
  };

  assert.equal(loadTrackedScoutTargets().length, 0);

  // Add targetA
  const addA = toggleTrackedScoutTarget(targetA);
  assert.equal(addA.tracked, true);
  assert.equal(addA.targets.length, 1);
  assert.equal(isScoutTargetTracked(addA.targets, targetA), true);

  // Add targetB
  const addB = toggleTrackedScoutTarget(targetB);
  assert.equal(addB.tracked, true);
  assert.equal(addB.targets.length, 2);

  // Reload from localStorage
  const reloaded = loadTrackedScoutTargets();
  assert.equal(reloaded.length, 2);
  assert.equal(isScoutTargetTracked(reloaded, targetA), true);
  assert.equal(isScoutTargetTracked(reloaded, targetB), true);

  // Toggle targetA again -> untracks
  const untrackA = toggleTrackedScoutTarget(targetA);
  assert.equal(untrackA.tracked, false);
  assert.equal(untrackA.targets.length, 1);
  assert.equal(isScoutTargetTracked(untrackA.targets, targetA), false);

  // Toggle targetB again -> untracks
  const untrackB = toggleTrackedScoutTarget(targetB);
  assert.equal(untrackB.tracked, false);
  assert.equal(untrackB.targets.length, 0);
  assert.equal(loadTrackedScoutTargets().length, 0);
});

test('fmStorage v2 migrates v1 state and persists customSlots, activeShape, applyToAnalystOnly, and archivedSaveSnapshots', async () => {
  mockLocalStorage.clear();

  const legacyV1Payload = {
    version: 1,
    lastSyncedAt: '2027-09-18T12:00:00.000Z',
    saveDate: '18/09/2027',
    nextFixture: 'Dessel Sport',
    leagueStandingSub: '#3',
    wageSpend: '£9.7K',
    balance: '£-710K',
    players: [samplePlayer],
    matches: [sampleMatch],
    hydratedFmSave: null,
  };

  const migrated = migratePersistedState(legacyV1Payload);
  assert.ok(migrated);
  assert.equal(migrated.schemaVersion, CURRENT_SCHEMA_VERSION);
  assert.equal(migrated.activeShape, '4-3-3 DM Wide');
  assert.deepEqual(migrated.customSlots, []);
  assert.equal(migrated.applyToAnalystOnly, false);
  assert.deepEqual(migrated.archivedSaveSnapshots, []);
  assert.equal(migrated.players[0].name, 'Mbey Epolo');

  await savePersistedFmState({
    ...migrated,
    activeShape: '4-2-3-1 DM AM Wide',
    customSlots: [
      {
        slotId: 'ST',
        playerId: samplePlayer.id,
        ipRole: 'Channel Forward',
        oopRole: 'Central Outlet Centre Forward',
      },
    ],
    applyToAnalystOnly: true,
    archivedSaveSnapshots: [
      {
        id: 'snap-1',
        saveDate: '18/09/2027',
        clubName: 'KVV Zelzate',
        savedAt: '2027-09-18T12:00:00.000Z',
        playersCount: 1,
        matchesCount: 1,
      },
    ],
  });

  const exported = await exportFmStateBackupJson();
  assert.ok(exported);
  mockLocalStorage.clear();

  const parsed = parseFmStateBackupJson(exported);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) throw new Error('Expected v2 backup parse to succeed');
  const committed = await commitFmStateBackup(parsed.backup);
  assert.equal(committed.ok, true);
  const imported = committed.state;
  assert.equal(imported.schemaVersion, CURRENT_SCHEMA_VERSION);
  assert.equal(imported.activeShape, '4-2-3-1 DM AM Wide');
  assert.equal(imported.customSlots?.length, 1);
  assert.equal(imported.applyToAnalystOnly, true);
  assert.equal(imported.archivedSaveSnapshots?.length, 1);
});

test('fmStorage v1 and v2 -> v3 migration preserves customSlotsByShape and seeds Home/Away/Hold Lead presets', () => {
  const customSlotsByShape = {
    '4-2-3-1 DM AM Wide': [
      {
        slotId: 'ST',
        playerId: samplePlayer.id,
        ipRole: 'Channel Forward',
        oopRole: 'Central Outlet Centre Forward',
      },
    ],
  };

  const migratedV2 = migratePersistedState({
    schemaVersion: 2,
    saveDate: '18/09/2027',
    nextFixture: 'Dessel Sport',
    leagueStandingSub: '#3',
    wageSpend: '£9.7K',
    balance: '£-710K',
    players: [samplePlayer],
    matches: [sampleMatch],
    activeShape: '4-2-3-1 DM AM Wide',
    customSlots: customSlotsByShape['4-2-3-1 DM AM Wide'],
    customSlotsByShape,
  });

  assert.ok(migratedV2);
  assert.equal(migratedV2.schemaVersion, CURRENT_SCHEMA_VERSION);
  assert.deepEqual(migratedV2.customSlotsByShape, customSlotsByShape);
  assert.equal(migratedV2.activeTacticPresetId, 'home');
  assert.deepEqual(
    migratedV2.customTacticPresets?.map((p) => p.name),
    ['Home', 'Away', 'Hold Lead'],
  );
  assert.equal(migratedV2.customTacticPresets?.[0].shape, '4-2-3-1 DM AM Wide');
  assert.deepEqual(
    migratedV2.customTacticPresets?.[0].slots,
    customSlotsByShape['4-2-3-1 DM AM Wide'],
  );

  const migratedV1 = migratePersistedState({
    version: 1,
    saveDate: '18/09/2027',
    nextFixture: 'Dessel Sport',
    leagueStandingSub: '#3',
    wageSpend: '£9.7K',
    balance: '£-710K',
    players: [samplePlayer],
    matches: [sampleMatch],
  });
  assert.ok(migratedV1);
  assert.equal(migratedV1.schemaVersion, CURRENT_SCHEMA_VERSION);
  assert.equal(migratedV1.customTacticPresets?.length, 3);
  assert.equal(migratedV1.activeTacticPresetId, 'home');
});

test('fmStorage validateStateSchema rejects malformed customTacticPresets and activeTacticPresetId', () => {
  const badPresets = validateStateSchema({
    players: [],
    matches: [],
    customTacticPresets: [{ id: '', name: 'Home', shape: '9-9-9', slots: 'bad' }],
  });
  assert.equal(badPresets.valid, false);

  const badActiveId = validateStateSchema({
    players: [],
    matches: [],
    activeTacticPresetId: 123,
  });
  assert.equal(badActiveId.valid, false);
});

test('fmStorage validateStateSchema and parseFmStateBackupJson reject malformed payloads cleanly', async () => {
  const invalidShape = validateStateSchema({
    players: [],
    matches: [],
    activeShape: '9-0-1-Invalid',
  });
  assert.equal(invalidShape.valid, false);
  assert.ok(invalidShape.errors.some((e) => e.includes('activeShape')));

  const invalidSlots = validateStateSchema({
    players: [],
    matches: [],
    customSlots: [{ slotId: 123 }],
  });
  assert.equal(invalidSlots.valid, false);

  const badJson = parseFmStateBackupJson('{not valid json');
  assert.equal(badJson.ok, false);
});

test('fmStorage falls back to 150 targets in localStorage on quota error when IndexedDB is unavailable', async () => {
  mockLocalStorage.clear();
  const originalSetItem = mockLocalStorage.setItem;
  let setAttempts = 0;
  mockLocalStorage.setItem = (key: string, val: string) => {
    if (key === FM27_STORAGE_KEY) {
      setAttempts += 1;
      if (setAttempts === 1) {
        throw new Error('QuotaExceededError');
      }
    }
    return originalSetItem(key, val);
  };

  try {
    const manyTargets: RecruitmentTarget[] = Array.from({ length: 220 }, (_, i) => ({
      uid: 1000 + i,
      name: `Target ${i}`,
      age: 21,
      nationality: 'Belgium',
      primaryPosition: 'MC',
      isFreeAgent: true,
      contractExpiryMonths: 0,
      demandedWageEur: 400,
      attributes: { passing: 13 },
    }));

    const ok = await savePersistedFmState({
      saveDate: '18/09/2027',
      nextFixture: 'Dessel Sport',
      leagueStandingSub: '#3',
      wageSpend: '£9.7K',
      balance: '£-710K',
      players: [samplePlayer],
      matches: [sampleMatch],
      hydratedFmSave: {
        saveDateLabel: '18/09/2027',
        nextFixtureLabel: 'Dessel Sport',
        leagueStandingLabel: '#3',
        wageComplianceLabel: '£9.7K',
        balanceLabel: '£-710K',
        updatedSquad: [samplePlayer],
        updatedMatches: [sampleMatch],
        recruitmentTargets: manyTargets,
      } as never,
    });

    assert.equal(ok, true);
    assert.equal(setAttempts, 2);

    const loaded = loadPersistedFmState();
    assert.equal(loaded?.hydratedFmSave?.recruitmentTargets?.length, 150);
    assert.equal(loaded?.localStorageCompacted, true);

    await clearPersistedFmState();
    assert.equal(loadPersistedFmState(), null);
  } finally {
    mockLocalStorage.setItem = originalSetItem;
  }
});

test('fmStorage writes a single compact shell to localStorage and full targets to IndexedDB when IndexedDB is available', async () => {
  mockLocalStorage.clear();
  const win = (
    globalThis as unknown as {
      window: { localStorage: typeof mockLocalStorage; indexedDB?: unknown };
    }
  ).window;

  const originalSetItem = mockLocalStorage.setItem;
  let setAttempts = 0;
  mockLocalStorage.setItem = (key: string, val: string) => {
    if (key === FM27_STORAGE_KEY) {
      setAttempts += 1;
    }
    return originalSetItem(key, val);
  };

  let idbPutCompleted = false;
  let idbDeleteCompleted = false;
  let storedTargetCountInIdb = 0;

  win.indexedDB = {
    open: () => {
      const req: Record<string, unknown> = {
        result: {
          objectStoreNames: { contains: () => true },
          transaction: () => {
            const tx: Record<string, unknown> = {
              objectStore: () => ({
                put: (payload: {
                  hydratedFmSave?: { recruitmentTargets?: unknown[] };
                  recruitmentTargets?: unknown[];
                }) => {
                  const count =
                    payload.hydratedFmSave?.recruitmentTargets?.length ??
                    payload.recruitmentTargets?.length ??
                    0;
                  if (count > 0) storedTargetCountInIdb = count;
                  setTimeout(() => {
                    idbPutCompleted = true;
                    if (typeof tx.oncomplete === 'function') (tx.oncomplete as () => void)();
                  }, 0);
                },
                delete: () => {
                  setTimeout(() => {
                    idbDeleteCompleted = true;
                    if (typeof tx.oncomplete === 'function') (tx.oncomplete as () => void)();
                  }, 0);
                },
              }),
            };
            return tx;
          },
          close: () => {},
        },
      };
      setTimeout(() => {
        if (typeof req.onsuccess === 'function') (req.onsuccess as () => void)();
      }, 0);
      return req;
    },
  };

  try {
    const manyTargets: RecruitmentTarget[] = Array.from({ length: 220 }, (_, i) => ({
      uid: 1000 + i,
      name: `Target ${i}`,
      age: 21,
      nationality: 'Belgium',
      primaryPosition: 'MC',
      isFreeAgent: true,
      contractExpiryMonths: 0,
      demandedWageEur: 400,
      attributes: { passing: 13 },
    }));

    const ok = await savePersistedFmState({
      saveDate: '18/09/2027',
      nextFixture: 'Dessel Sport',
      leagueStandingSub: '#3',
      wageSpend: '£9.7K',
      balance: '£-710K',
      players: [samplePlayer],
      matches: [sampleMatch],
      hydratedFmSave: {
        saveDateLabel: '18/09/2027',
        nextFixtureLabel: 'Dessel Sport',
        leagueStandingLabel: '#3',
        wageComplianceLabel: '£9.7K',
        balanceLabel: '£-710K',
        updatedSquad: [samplePlayer],
        updatedMatches: [sampleMatch],
        recruitmentTargets: manyTargets,
      } as never,
    });

    assert.equal(ok, true);
    assert.equal(setAttempts, 1);
    assert.equal(idbPutCompleted, true);
    assert.equal(storedTargetCountInIdb, 220);

    const loaded = loadPersistedFmState();
    assert.equal(loaded?.hydratedFmSave, null);
    assert.equal(loaded?.localStorageCompacted, true);

    await clearPersistedFmState();
    assert.equal(idbDeleteCompleted, true);
    assert.equal(loadPersistedFmState(), null);
  } finally {
    mockLocalStorage.setItem = originalSetItem;
    delete win.indexedDB;
  }
});

test('fmStorage handles IndexedDB transaction errors and aborts without unhandled rejections', async () => {
  mockLocalStorage.clear();
  const win = (
    globalThis as unknown as {
      window: { localStorage: typeof mockLocalStorage; indexedDB?: unknown };
    }
  ).window;

  win.indexedDB = {
    open: () => {
      const req: Record<string, unknown> = {
        result: {
          objectStoreNames: { contains: () => true },
          transaction: () => {
            const tx: Record<string, unknown> = {
              objectStore: () => ({
                put: () => {
                  setTimeout(() => {
                    if (typeof tx.onerror === 'function') (tx.onerror as () => void)();
                  }, 0);
                },
                delete: () => {
                  setTimeout(() => {
                    if (typeof tx.onabort === 'function') (tx.onabort as () => void)();
                  }, 0);
                },
              }),
            };
            return tx;
          },
          close: () => {},
        },
      };
      setTimeout(() => {
        if (typeof req.onsuccess === 'function') (req.onsuccess as () => void)();
      }, 0);
      return req;
    },
  };

  try {
    const ok = await savePersistedFmState({
      saveDate: '18/09/2027',
      nextFixture: 'Dessel Sport',
      leagueStandingSub: '#3',
      wageSpend: '£9.7K',
      balance: '£-710K',
      players: [samplePlayer],
      matches: [sampleMatch],
      hydratedFmSave: null,
    });
    assert.equal(ok, true);

    await clearPersistedFmState();
    assert.equal(loadPersistedFmState(), null);
  } finally {
    delete win.indexedDB;
  }
});

test('parseFmStateBackupJson validates purely without mutating storage and returns typed errors', async () => {
  mockLocalStorage.clear();
  await savePersistedFmState({
    saveDate: '14/10/2026',
    nextFixture: 'Chelsea',
    leagueStandingSub: '#1',
    wageSpend: '£2.5M',
    balance: '£55.0M',
    clubName: 'Arsenal',
    players: [samplePlayer],
    matches: [sampleMatch],
    hydratedFmSave: null,
  });
  saveTrackedScoutTargets([
    {
      uid: 101,
      name: 'Existing Target',
    } as unknown as RecruitmentTarget,
  ]);

  assert.deepEqual(parseFmStateBackupJson('   '), { ok: false, error: 'empty_file' });
  assert.deepEqual(parseFmStateBackupJson('{broken'), { ok: false, error: 'invalid_json' });
  assert.deepEqual(parseFmStateBackupJson(JSON.stringify({ players: 'not-an-array' })), {
    ok: false,
    error: 'invalid_schema',
  });

  const incomingJson = JSON.stringify({
    version: 1,
    schemaVersion: CURRENT_SCHEMA_VERSION,
    lastSyncedAt: '2027-03-02T12:00:00.000Z',
    saveDate: '02/03/2027',
    nextFixture: 'Bayern Munich',
    leagueStandingSub: '#1',
    wageSpend: '£2.1M',
    balance: '£64.0M',
    clubName: 'Borussia Dortmund',
    players: [samplePlayer],
    matches: [],
    hydratedFmSave: null,
    trackedScoutTargets: [{ uid: 202, name: 'Incoming Target' }, { invalid: true }],
    saveHistory: [
      { cacheKey: 'k1', capturedAt: '2027-03-02T12:00:00.000Z', players: [] },
      { cacheKey: 'missing-captured-at', players: [] },
      { cacheKey: 123, players: 'bad' },
    ],
  });

  const parsed = parseFmStateBackupJson(incomingJson);
  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    assert.equal(parsed.backup.state.clubName, 'Borussia Dortmund');
    assert.equal(parsed.backup.trackedScoutTargets.length, 1);
    assert.equal(parsed.backup.trackedScoutTargets[0].name, 'Incoming Target');
    assert.equal(parsed.backup.saveHistory.length, 1);
    assert.equal(parsed.backup.saveHistory[0].cacheKey, 'k1');
  }

  // Storage must remain completely untouched until commitFmStateBackup is called
  assert.equal(loadPersistedFmState()?.clubName, 'Arsenal');
  assert.equal(loadTrackedScoutTargets()[0]?.name, 'Existing Target');
});

test('commitFmStateBackup reports persisted=true on success and persisted=false with storage_write_failed when storage throws', async () => {
  mockLocalStorage.clear();
  const parsed = parseFmStateBackupJson(
    JSON.stringify({
      version: 1,
      schemaVersion: CURRENT_SCHEMA_VERSION,
      lastSyncedAt: '2027-03-02T12:00:00.000Z',
      saveDate: '02/03/2027',
      nextFixture: 'Bayern Munich',
      leagueStandingSub: '#1',
      wageSpend: '£2.1M',
      balance: '£64.0M',
      clubName: 'Borussia Dortmund',
      players: [samplePlayer],
      matches: [sampleMatch],
      hydratedFmSave: null,
      trackedScoutTargets: [{ uid: 202, name: 'Dortmund Target' }],
      saveHistory: [],
    }),
  );
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;

  const okResult = await commitFmStateBackup(parsed.backup);
  assert.equal(okResult.ok, true);
  assert.equal(okResult.persisted, true);
  assert.equal(okResult.error, undefined);
  assert.equal(loadPersistedFmState()?.clubName, 'Borussia Dortmund');
  assert.equal(loadTrackedScoutTargets()[0]?.name, 'Dortmund Target');

  const originalSetItem = mockLocalStorage.setItem;
  const originalWarn = console.warn;
  console.warn = () => {};
  mockLocalStorage.setItem = () => {
    throw new Error('QuotaExceededError');
  };
  try {
    const failedResult = await commitFmStateBackup(parsed.backup);
    assert.equal(failedResult.ok, false);
    assert.equal(failedResult.persisted, false);
    assert.equal(failedResult.error, 'storage_write_failed');
    assert.equal(failedResult.state.clubName, 'Borussia Dortmund');
    assert.equal(failedResult.trackedScoutTargets.length, 1);
  } finally {
    mockLocalStorage.setItem = originalSetItem;
    console.warn = originalWarn;
  }
});

test('R238: v3 backups bundle all eight companion stores, replace them atomically, preserve legacy v1/v2 support, and protect storage on failure', async () => {
  mockLocalStorage.clear();
  assert.equal(BACKUP_FORMAT_VERSION, 3);

  await savePersistedFmState({
    saveDate: '14/02/2027',
    nextFixture: 'Leeds United',
    leagueStandingSub: '#2',
    wageSpend: '£1.2M',
    balance: '£18.0M',
    clubName: 'Bristol City',
    players: [samplePlayer],
    matches: [sampleMatch],
    hydratedFmSave: null,
  });
  saveTrackedScoutTargets([{ uid: 701, name: 'Bristol Target' } as unknown as RecruitmentTarget]);
  replaceCompanionStores(
    {
      chatHistory: {
        version: 1,
        clubs: {
          'club:bristol-city': {
            clubKey: 'club:bristol-city',
            updatedAt: '2027-02-14T12:00:00.000Z',
            turns: [{ id: 't1', role: 'user', userText: 'Bristol tactical check' }],
          },
        },
      },
      personalPlaybook: {
        activePlaybookId: 'custom-bristol',
        customPlaybooks: [
          {
            id: 'custom-bristol',
            name: 'Bristol Press',
            subtitle: 'Custom',
            source: 'custom',
            preferredShape: '4-3-3 DM Wide',
            playingStyle: 'High press',
            clubAims: 'Promotion',
            recruitmentPhilosophy: 'U23',
            nonNegotiables: ['3-man rest defence'],
            rules: [],
            updatedAt: '2027-02-14',
          },
        ],
      },
      transferPlan: {
        version: 1,
        moves: [
          {
            id: 'm1',
            kind: 'sign',
            playerId: null,
            playerName: 'Bristol Signing',
            position: 'MID',
            age: 22,
            wagePw: 9000,
            fee: 1000000,
            note: null,
          },
        ],
      },
      contractPlan: {
        v: 1,
        clubs: { 'club:bristol-city': { 'player:10': 'renew' } },
      },
      shortlistAgentQuotes: {
        '701': {
          targetUid: 701,
          interest: 'interested',
          dealType: 'permanent',
          quotedWagePw: 8000,
          quotedFee: 900000,
          updatedAt: '2027-02-14',
        },
      },
      clubDnaWeights: {
        physicalIntensity: 45,
        technicalSecurity: 25,
        tacticalDiscipline: 20,
        aerialDominance: 10,
      },
      progressionArchive: [
        {
          saveDate: '14/02/2027',
          clubName: 'Bristol City',
          capturedAt: '2027-02-14T12:00:00.000Z',
          players: {},
        },
      ],
      matchdayCompanion: {
        checkedByFixture: { '14/02/2027::Leeds United': { 'check-1': true } },
        fixtureOrder: ['14/02/2027::Leeds United'],
        wakeLockEnabled: true,
      },
      shortlistFilterPresets: [
        {
          id: 'sl-preset-bristol',
          name: 'U23 Midfield',
          tierFilter: 'ACTIONABLE',
          posFilter: 'CM',
          ranges: {
            age: { min: 18, max: 23 },
            wage: { min: null, max: 15000 },
            fee: { min: null, max: 5000000 },
            expiryMonths: { min: null, max: 24 },
          },
          ipRole: 'Deep-Lying Playmaker',
          oopRole: 'ALL',
          roleMatchMode: 'fit',
          roleFitMinPct: 75,
          attributeRules: [],
          createdAt: '2027-02-14T12:00:00.000Z',
        },
      ],
      importedScoutingTargets: [
        {
          uid: 4242,
          name: 'Imported Bristol Target',
          age: 22,
          nationality: 'England',
          primaryPosition: 'M (C)',
          secondaryPositions: [],
          currentClub: 'Como',
          personality: 'Resolute',
          currentWagePw: 9000,
          transferValue: 3000000,
          transferValueState: 'ok',
          isFreeAgent: false,
          contractExpiryMonths: 18,
          expires: '30/06/2028',
          demandedWageEur: 10000,
          shortlistOrigin: 'scouting_view_import',
          attributes: {},
        },
      ],
      mentoringPlan: {
        v: 1,
        clubs: {
          'bristol city': {
            groups: [
              {
                id: 'group-1',
                label: 'Midfielders Unit',
                mentorIds: ['p-1'],
                menteeIds: ['p-2', 'p-3'],
                applied: true,
              },
            ],
            updatedAt: '2027-02-14T12:00:00.000Z',
          },
        },
      },
      tacticRoleOverrides: {
        bySlot: {
          'high_press#0::9': { ipRole: 'Shadow Striker' },
        },
        byFingerprint: {
          'AMC::ip::fp-9': 'Shadow Striker',
        },
      },
      squadCustomColumns: {
        overview: ['pos', 'age', 'rating'],
      },
      binaryDictionary: {
        schemaVersion: 1,
        fmBuild: '27.2.1',
        updatedAtIso: '2027-02-14T12:00:00.000Z',
        roleMappings: {
          'ST::ip::r:abc': {
            key: 'ST::ip::r:abc',
            positionBucket: 'ST',
            phase: 'ip',
            roleBits: 'abc',
            trailBits: null,
            roleCoreSignature: 'r:abc',
            roleName: 'Channel Forward',
            provenance: 'user_confirmed',
            updatedAtIso: '2027-02-14T12:00:00.000Z',
          },
        },
        teamInstructionMappings: {},
        styleCodeMappings: {},
        playerInstructionMappings: {},
        governanceOffsetRules: {},
      },
      roleWeightProfiles: {
        version: 1,
        clubs: {
          'bristol city': {
            activeProfileId: 'profile-1',
            profiles: [
              {
                id: 'profile-1',
                name: 'Bristol Press',
                updatedAt: '2027-02-14T12:00:00.000Z',
                roles: {
                  'in::Centre Forward': { pace: 5, acceleration: 4.5 },
                },
              },
            ],
          },
        },
      },
      radarDismissals: {
        v: 1,
        clubs: {
          'club:bristol-city': {
            saveDate: '2027-02-14',
            alertIds: ['wage-cap'],
          },
        },
      },
      savedMatchTables: [
        {
          id: 'smt-bristol-1',
          name: 'Home League Form',
          season: '2026/27',
          competition: 'league',
          venue: 'H',
          formation: 'all',
          opponent: null,
          createdAt: 1707912000000,
        },
      ],
    },
    mockLocalStorage,
  );

  // 1. Export produces v3 JSON containing all 17 companion stores
  const exportedV3 = await exportFmStateBackupJson();
  assert.ok(exportedV3);
  const rawV3 = JSON.parse(exportedV3) as {
    backupFormatVersion: number;
    companionStores: Record<string, unknown>;
  };
  assert.equal(rawV3.backupFormatVersion, 3);
  assert.equal(Object.keys(rawV3.companionStores).length, 17);

  // 2. Restore into a completely different active campaign
  mockLocalStorage.clear();
  await savePersistedFmState({
    saveDate: '01/01/2027',
    nextFixture: 'Old Rival',
    leagueStandingSub: '#9',
    wageSpend: '£500K',
    balance: '£2.0M',
    clubName: 'Old Club',
    players: [],
    matches: [],
    hydratedFmSave: null,
  });
  saveTrackedScoutTargets([{ uid: 999, name: 'Stale Target' } as unknown as RecruitmentTarget]);
  replaceCompanionStores(
    {
      clubDnaWeights: {
        physicalIntensity: 10,
        technicalSecurity: 10,
        tacticalDiscipline: 40,
        aerialDominance: 40,
      },
    },
    mockLocalStorage,
  );

  const parsedV3 = parseFmStateBackupJson(exportedV3);
  assert.equal(parsedV3.ok, true);
  if (!parsedV3.ok) return;
  assert.equal(parsedV3.backup.backupFormatVersion, 3);
  assert.ok(parsedV3.backup.companionStores);

  // 3. Failed primary write must leave tracked targets and all 8 companion stores untouched
  const originalSetItem = mockLocalStorage.setItem;
  const originalWarn = console.warn;
  console.warn = () => {};
  mockLocalStorage.setItem = () => {
    throw new Error('QuotaExceededError');
  };
  try {
    const failed = await commitFmStateBackup(parsedV3.backup);
    assert.equal(failed.ok, false);
    assert.equal(failed.persisted, false);
    assert.equal(failed.error, 'storage_write_failed');
    assert.equal(loadTrackedScoutTargets()[0]?.name, 'Stale Target');
    assert.equal(
      JSON.parse(mockLocalStorage.getItem('fm27_club_dna_weights_v3')!).physicalIntensity,
      10,
    );
  } finally {
    mockLocalStorage.setItem = originalSetItem;
    console.warn = originalWarn;
  }

  // 4. Successful v3 commit replaces core state, tracked targets, and all 8 companion stores
  const committedV3 = await commitFmStateBackup(parsedV3.backup);
  assert.equal(committedV3.ok, true);
  assert.equal(committedV3.persisted, true);
  assert.equal(loadPersistedFmState()?.clubName, 'Bristol City');
  assert.equal(loadTrackedScoutTargets()[0]?.name, 'Bristol Target');
  for (const entry of COMPANION_STORE_REGISTRY) {
    assert.ok(
      mockLocalStorage.getItem(entry.storageKey) !== null,
      `Expected companion key ${entry.storageKey} to be restored`,
    );
  }

  // 5. Mid-restore companion write failure rolls back tracked targets and all companion keys
  const snapshotBeforeFail = new Map<string, string | null>();
  snapshotBeforeFail.set(
    FM27_TRACKED_TARGETS_KEY,
    mockLocalStorage.getItem(FM27_TRACKED_TARGETS_KEY),
  );
  for (const entry of COMPANION_STORE_REGISTRY) {
    snapshotBeforeFail.set(entry.storageKey, mockLocalStorage.getItem(entry.storageKey));
  }
  const warnBackup = console.warn;
  console.warn = () => {};
  mockLocalStorage.setItem = (key: string, val: string) => {
    if (key === 'fm27_contract_plan_v1') {
      throw new Error('QuotaExceededError');
    }
    return originalSetItem(key, val);
  };
  try {
    const rollbackRes = await commitFmStateBackup({
      ...parsedV3.backup,
      trackedScoutTargets: [{ uid: 888, name: 'Should Roll Back' } as unknown as RecruitmentTarget],
    });
    assert.equal(rollbackRes.ok, false);
    assert.equal(rollbackRes.persisted, false);
    assert.equal(rollbackRes.error, 'storage_write_failed');
    assert.equal(
      mockLocalStorage.getItem(FM27_TRACKED_TARGETS_KEY),
      snapshotBeforeFail.get(FM27_TRACKED_TARGETS_KEY),
    );
    for (const entry of COMPANION_STORE_REGISTRY) {
      assert.equal(
        mockLocalStorage.getItem(entry.storageKey),
        snapshotBeforeFail.get(entry.storageKey),
      );
    }
  } finally {
    mockLocalStorage.setItem = originalSetItem;
    console.warn = warnBackup;
  }

  // 6. Legacy v2 backup parses with companionStores undefined and clears stale companion keys on commit
  const legacyV2Json = JSON.stringify({
    version: 1,
    schemaVersion: CURRENT_SCHEMA_VERSION,
    backupFormatVersion: 2,
    lastSyncedAt: '2027-03-08T12:00:00.000Z',
    saveDate: '08/03/2027',
    nextFixture: 'Portsmouth',
    leagueStandingSub: '#4',
    wageSpend: '£400K',
    balance: '£5.0M',
    clubName: 'AFC Wimbledon',
    players: [samplePlayer],
    matches: [],
    hydratedFmSave: null,
    trackedScoutTargets: [],
    saveHistory: [],
  });
  const parsedV2 = parseFmStateBackupJson(legacyV2Json);
  assert.equal(parsedV2.ok, true);
  if (!parsedV2.ok) return;
  assert.equal(parsedV2.backup.backupFormatVersion, 2);
  assert.equal(parsedV2.backup.companionStores, undefined);

  const committedV2 = await commitFmStateBackup(parsedV2.backup);
  assert.equal(committedV2.ok, true);
  assert.equal(loadPersistedFmState()?.clubName, 'AFC Wimbledon');
  for (const entry of COMPANION_STORE_REGISTRY) {
    assert.equal(
      mockLocalStorage.getItem(entry.storageKey),
      null,
      `Expected legacy restore to clear ${entry.storageKey}`,
    );
  }
});

test('R267: migratePersistedState, storage loaders, and backup parser salvage core state when optional fields are malformed while validateStateSchema stays strict', async () => {
  mockLocalStorage.clear();

  const sampleShortlist: ShortlistRecord = {
    id: 'sl-1',
    name: 'Summer Priority ST',
    description: 'Free transfer strikers',
    createdAt: '2027-09-18T12:00:00.000Z',
    playerIds: [samplePlayer.id],
  };

  const malformedOptionalPayload = {
    version: 1,
    schemaVersion: 0, // invalid positive integer
    lastSyncedAt: '2027-09-18T12:00:00.000Z',
    saveDate: '18/09/2027',
    nextFixture: 'Dessel Sport',
    leagueStandingSub: '#3',
    wageSpend: '£9.7K',
    balance: '£-710K',
    clubName: 12345, // non-string should normalize to undefined
    players: [samplePlayer],
    matches: [sampleMatch],
    shortlists: [sampleShortlist],
    hydratedFmSave: null,
    activeShape: '9-0-1-Invalid',
    customSlots: [
      { slotId: 999 },
      { slotId: 'ST', ipRole: 'Poacher', oopRole: 'Pressing Forward' },
    ],
    customSlotsByShape: {
      'Invalid-Shape': [{ slotId: 'ST', ipRole: 'Poacher', oopRole: 'Pressing Forward' }],
      '4-4-2': [{ slotId: 'GK', ipRole: 'Sweeper Keeper', oopRole: 'Sweeper Keeper' }],
    },
    customTacticPresets: [
      { id: '', name: 'Broken', shape: '9-9-9', slots: 'bad' },
      {
        id: 'away-counter',
        name: 'Away Counter',
        shape: '4-4-2',
        slots: [{ slotId: 'ST', ipRole: 'Poacher', oopRole: 'Pressing Forward' }],
      },
    ],
    activeTacticPresetId: 42,
    importedTrainingSchedule: { sourceLabel: 'Broken', days: [] },
    applyToAnalystOnly: 'yes',
    archivedSaveSnapshots: [
      ['array-not-object'],
      null,
      'string-entry',
      {
        id: 'snap-valid',
        saveDate: '18/09/2027',
        clubName: 'KVV Zelzate',
        savedAt: '2027-09-18T12:00:00.000Z',
        playersCount: 1,
        matchesCount: 1,
      },
    ],
  };

  // Strict schema validator must still reject malformed optional fields
  const strictResult = validateStateSchema(malformedOptionalPayload);
  assert.equal(strictResult.valid, false);
  assert.ok(strictResult.errors.length >= 5);

  // Core schema validator accepts the payload because root, players, and matches are valid
  const coreResult = validateCoreStateSchema(malformedOptionalPayload);
  assert.equal(coreResult.valid, true);
  assert.deepEqual(coreResult.errors, []);

  // migratePersistedState salvages core data, normalizes optional fields, and logs a warning
  const warnings: unknown[][] = [];
  const originalWarn = console.warn;
  console.warn = (...args: unknown[]) => {
    warnings.push(args);
  };

  const win = (
    globalThis as unknown as {
      window: { localStorage: typeof mockLocalStorage; indexedDB?: unknown };
    }
  ).window;

  try {
    const migrated = migratePersistedState(malformedOptionalPayload);
    assert.ok(migrated);
    assert.equal(warnings.length, 1);
    assert.equal(migrated.schemaVersion, CURRENT_SCHEMA_VERSION);
    assert.equal(migrated.clubName, undefined);
    assert.equal(migrated.players.length, 1);
    assert.equal(migrated.players[0].name, 'Mbey Epolo');
    assert.equal(migrated.matches.length, 1);
    assert.equal(migrated.matches[0].opponent, 'Jong Cercle');
    assert.equal(migrated.shortlists?.length, 1);
    assert.equal(migrated.shortlists?.[0].name, 'Summer Priority ST');
    assert.equal(migrated.activeShape, '4-3-3 DM Wide');
    assert.equal(migrated.customSlots?.length, 1);
    assert.equal(migrated.customSlots?.[0].slotId, 'ST');
    assert.equal(migrated.customSlotsByShape?.['4-4-2']?.length, 1);
    assert.equal(migrated.customTacticPresets?.length, 1);
    assert.equal(migrated.customTacticPresets?.[0].id, 'away-counter');
    assert.equal(migrated.activeTacticPresetId, 'away-counter');
    assert.equal(migrated.importedTrainingSchedule, undefined);
    assert.equal(migrated.applyToAnalystOnly, true);
    assert.equal(migrated.archivedSaveSnapshots?.length, 1);
    assert.equal(migrated.archivedSaveSnapshots?.[0].id, 'snap-valid');

    // When all customTacticPresets entries are broken, normalizer falls back to default presets
    const allBrokenPresets = migratePersistedState({
      ...malformedOptionalPayload,
      customTacticPresets: [{ id: '', name: 'Broken', shape: '9-9-9', slots: 'bad' }],
    });
    assert.ok(allBrokenPresets);
    assert.equal(allBrokenPresets.customTacticPresets?.length, 3);
    assert.equal(allBrokenPresets.activeTacticPresetId, 'home');

    // loadPersistedFmState (localStorage) salvages the same payload
    mockLocalStorage.setItem(FM27_STORAGE_KEY, JSON.stringify(malformedOptionalPayload));
    const loadedLocal = loadPersistedFmState();
    assert.ok(loadedLocal);
    assert.equal(loadedLocal.players[0].name, 'Mbey Epolo');
    assert.equal(loadedLocal.matches[0].opponent, 'Jong Cercle');
    assert.equal(loadedLocal.shortlists?.[0].name, 'Summer Priority ST');
    assert.equal(loadedLocal.clubName, undefined);

    // loadPersistedFmStateFromIndexedDb salvages the same payload
    win.indexedDB = {
      open: () => {
        const req: Record<string, unknown> = {
          result: {
            objectStoreNames: { contains: () => true },
            transaction: () => ({
              objectStore: () => ({
                get: (key: string) => {
                  const getReq: Record<string, unknown> = {
                    result: key === FM27_STORAGE_KEY ? malformedOptionalPayload : null,
                  };
                  setTimeout(() => {
                    if (typeof getReq.onsuccess === 'function') {
                      (getReq.onsuccess as () => void)();
                    }
                  }, 0);
                  return getReq;
                },
              }),
            }),
            close: () => {},
          },
        };
        setTimeout(() => {
          if (typeof req.onsuccess === 'function') (req.onsuccess as () => void)();
        }, 0);
        return req;
      },
    };
    const loadedIdb = await loadPersistedFmStateFromIndexedDb();
    assert.ok(loadedIdb);
    assert.equal(loadedIdb.players[0].name, 'Mbey Epolo');
    assert.equal(loadedIdb.matches[0].opponent, 'Jong Cercle');
    assert.equal(loadedIdb.shortlists?.[0].name, 'Summer Priority ST');
    assert.equal(loadedIdb.clubName, undefined);

    // parseFmStateBackupJson salvages the same payload
    const parsedBackup = parseFmStateBackupJson(JSON.stringify(malformedOptionalPayload));
    assert.equal(parsedBackup.ok, true);
    if (parsedBackup.ok) {
      assert.equal(parsedBackup.backup.state.players[0].name, 'Mbey Epolo');
      assert.equal(parsedBackup.backup.state.matches[0].opponent, 'Jong Cercle');
      assert.equal(parsedBackup.backup.state.shortlists?.[0].name, 'Summer Priority ST');
      assert.equal(parsedBackup.backup.state.clubName, undefined);
    }

    // Core schema failures still return null / invalid_schema
    assert.equal(validateCoreStateSchema(null).valid, false);
    assert.equal(validateCoreStateSchema([]).valid, false);
    assert.equal(validateCoreStateSchema({ players: 'bad', matches: [] }).valid, false);
    assert.equal(validateCoreStateSchema({ players: [], matches: 'bad' }).valid, false);

    assert.equal(migratePersistedState(null), null);
    assert.equal(migratePersistedState([]), null);
    assert.equal(migratePersistedState({ players: 'bad', matches: [] }), null);
    assert.equal(migratePersistedState({ players: [], matches: 'bad' }), null);

    assert.deepEqual(
      parseFmStateBackupJson(JSON.stringify({ players: [], matches: 'not-an-array' })),
      { ok: false, error: 'invalid_schema' },
    );
  } finally {
    console.warn = originalWarn;
    delete win.indexedDB;
  }
});

test('fmStorage preserves preset mentality and teamInstructions across reload and backup while keeping legacy v3 presets valid', async () => {
  mockLocalStorage.clear();

  // 1. Legacy v3 preset without mentality or teamInstructions remains schema-valid
  const legacyPayload = {
    version: 1,
    schemaVersion: 3,
    lastSyncedAt: '2026-10-01T00:00:00.000Z',
    saveDate: '01/10/2026',
    nextFixture: 'Club Brugge',
    leagueStandingSub: '#2',
    wageSpend: '£12K',
    balance: '£1.2M',
    players: [samplePlayer],
    matches: [sampleMatch],
    hydratedFmSave: null,
    activeShape: '4-3-3 DM Wide' as const,
    customSlots: [],
    customTacticPresets: [
      { id: 'home', name: 'Home', shape: '4-3-3 DM Wide' as const, slots: [] },
      { id: 'away', name: 'Away', shape: '4-4-2' as const, slots: [] },
    ],
    activeTacticPresetId: 'home',
  };
  assert.equal(validateStateSchema(legacyPayload).valid, true);
  const legacyParsed = parseFmStateBackupJson(JSON.stringify(legacyPayload));
  assert.equal(legacyParsed.ok, true);
  if (legacyParsed.ok) {
    assert.equal(legacyParsed.backup.state.customTacticPresets?.[0].mentality, undefined);
    assert.equal(legacyParsed.backup.state.customTacticPresets?.[0].teamInstructions, undefined);
  }

  // 2. Preset with mentality & teamInstructions validates, saves, reloads, and round-trips through backup JSON
  const enrichedPresets = [
    {
      id: 'home',
      name: 'Home',
      shape: '4-3-3 DM Wide' as const,
      slots: [],
      mentality: 'Positive',
      teamInstructions: {
        inPossession: ['Shorter Passing', 'Higher Tempo'],
        inTransition: ['Counter-Press', 'Counter-Attack'],
        outOfPossession: ['High Press', 'Higher Defensive Line'],
      },
    },
    {
      id: 'away',
      name: 'Away',
      shape: '4-2-3-1 DM AM Wide' as const,
      slots: [],
      mentality: 'Cautious',
      teamInstructions: {
        inPossession: ['More Direct Passing'],
        inTransition: ['Regroup', 'Counter-Attack'],
        outOfPossession: ['Low Block', 'Lower Defensive Line'],
      },
    },
  ];

  const enrichedPayload = {
    ...legacyPayload,
    customTacticPresets: enrichedPresets,
  };
  assert.equal(validateStateSchema(enrichedPayload).valid, true);

  // Invalid mentality / teamInstructions fail strict schema validation
  assert.equal(
    validateStateSchema({
      ...legacyPayload,
      customTacticPresets: [{ ...enrichedPresets[0], mentality: '   ' }],
    }).valid,
    false,
  );
  assert.equal(
    validateStateSchema({
      ...legacyPayload,
      customTacticPresets: [{ ...enrichedPresets[0], teamInstructions: { inPossession: 'bad' } }],
    }).valid,
    false,
  );

  await savePersistedFmState({
    saveDate: legacyPayload.saveDate,
    nextFixture: legacyPayload.nextFixture,
    leagueStandingSub: legacyPayload.leagueStandingSub,
    wageSpend: legacyPayload.wageSpend,
    balance: legacyPayload.balance,
    players: [samplePlayer],
    matches: [sampleMatch],
    hydratedFmSave: null,
    activeShape: '4-3-3 DM Wide',
    customSlots: [],
    customTacticPresets: enrichedPresets,
    activeTacticPresetId: 'away',
  });

  const reloaded = loadPersistedFmState();
  assert.equal(reloaded?.activeTacticPresetId, 'away');
  assert.equal(reloaded?.customTacticPresets?.[0].mentality, 'Positive');
  assert.deepEqual(reloaded?.customTacticPresets?.[0].teamInstructions, {
    inPossession: ['Shorter Passing', 'Higher Tempo'],
    inTransition: ['Counter-Press', 'Counter-Attack'],
    outOfPossession: ['High Press', 'Higher Defensive Line'],
  });
  assert.equal(reloaded?.customTacticPresets?.[1].mentality, 'Cautious');

  const backupJson = await exportFmStateBackupJson();
  assert.ok(backupJson);
  const parsedBackup = parseFmStateBackupJson(backupJson);
  assert.equal(parsedBackup.ok, true);
  if (parsedBackup.ok) {
    assert.equal(parsedBackup.backup.state.customTacticPresets?.[1].mentality, 'Cautious');
    assert.deepEqual(parsedBackup.backup.state.customTacticPresets?.[1].teamInstructions, {
      inPossession: ['More Direct Passing'],
      inTransition: ['Regroup', 'Counter-Attack'],
      outOfPossession: ['Low Block', 'Lower Defensive Line'],
    });
  }
});

test('R332: migratePersistedState and loadPersistedFmState normalize partial saves (missing xG, numeric shots, undefined decodedPayload)', () => {
  storageMap.clear();

  const partialPlayer = { ...samplePlayer } as Record<string, unknown>;
  delete partialPlayer.xG;

  const nanXgPlayer = { ...samplePlayer, id: 'p2', name: 'NaN xG Player', xG: Number.NaN };

  const partialMatch = {
    ...sampleMatch,
    id: 'm-partial',
    shotsFor: 14,
    shotsAgainst: 0,
  } as Record<string, unknown>;
  delete partialMatch.xGFor;
  delete partialMatch.xGAgainst;

  const zeroXgMatch = {
    ...sampleMatch,
    id: 'm-zero-xg',
    xGFor: 0,
    xGAgainst: 0.45,
    shotsFor: '11 (4)',
    shotsAgainst: '6 (2)',
  };

  const rawPersisted = {
    version: 1,
    schemaVersion: CURRENT_SCHEMA_VERSION,
    lastSyncedAt: '2026-12-15T10:00:00.000Z',
    saveDate: '15/12/2026',
    nextFixture: 'vs Lommel SK',
    leagueStandingSub: '3rd',
    wageSpend: '£12k/wk',
    balance: '£400K',
    players: [partialPlayer, nanXgPlayer, samplePlayer],
    matches: [partialMatch, zeroXgMatch],
    hydratedFmSave: {
      saveDateLabel: '15/12/2026',
      updatedSquad: [partialPlayer],
      updatedMatches: [partialMatch],
      decodedPayload: undefined,
    },
    activeShape: '4-3-3 DM Wide',
    customSlots: [],
  };

  const migrated = migratePersistedState(rawPersisted);
  assert.ok(migrated);
  assert.equal(migrated.players[0].xG, 0);
  assert.equal(migrated.players[1].xG, 0);
  assert.equal(migrated.players[2].xG, samplePlayer.xG);

  assert.equal(migrated.matches[0].xGFor, null);
  assert.equal(migrated.matches[0].xGAgainst, null);
  assert.equal(migrated.matches[0].shotsFor, '14');
  assert.equal(migrated.matches[0].shotsAgainst, '0');

  assert.equal(migrated.matches[1].xGFor, 0);
  assert.equal(migrated.matches[1].xGAgainst, 0.45);
  assert.equal(migrated.matches[1].shotsFor, '11 (4)');
  assert.equal(migrated.matches[1].shotsAgainst, '6 (2)');

  assert.equal(migrated.hydratedFmSave?.decodedPayload, undefined);
  assert.equal(migrated.hydratedFmSave?.updatedSquad[0].xG, 0);
  assert.equal(migrated.hydratedFmSave?.updatedMatches[0].xGFor, null);
  assert.equal(migrated.hydratedFmSave?.updatedMatches[0].shotsFor, '14');

  // Verify localStorage load path applies the same normalization
  storageMap.set(FM27_STORAGE_KEY, JSON.stringify(rawPersisted));
  const loaded = loadPersistedFmState();
  assert.ok(loaded);
  assert.equal(loaded.players[0].xG, 0);
  assert.equal(loaded.matches[0].xGFor, null);
  assert.equal(loaded.matches[0].xGAgainst, null);
  assert.equal(loaded.matches[0].shotsFor, '14');
  assert.equal(loaded.matches[0].shotsAgainst, '0');
  assert.equal(loaded.hydratedFmSave?.decodedPayload, undefined);
});

test('R469: readStoredCampaignRevision uses FM27_STORAGE_META_KEY fast path without parsing full payload and falls back on mismatch, corruption, or quota failure', async () => {
  mockLocalStorage.clear();

  const saved = await savePersistedFmState({
    saveDate: '18/09/2027',
    nextFixture: 'Dessel Sport',
    leagueStandingSub: '#3',
    wageSpend: '£9.7K',
    balance: '£-710K',
    players: [samplePlayer],
    matches: [sampleMatch],
    hydratedFmSave: null,
  });
  assert.equal(saved, true);

  const fullPayload = storageMap.get(FM27_STORAGE_KEY);
  const metaPayload = storageMap.get(FM27_STORAGE_META_KEY);
  assert.ok(fullPayload);
  assert.ok(metaPayload);

  // Fast path: JSON.parse must only parse the small metadata key, never the full campaign payload
  const parsedInputs: string[] = [];
  const origParse = JSON.parse;
  JSON.parse = ((
    text: string,
    reviver?: (this: unknown, key: string, value: unknown) => unknown,
  ) => {
    parsedInputs.push(text);
    return origParse(text, reviver);
  }) as typeof JSON.parse;
  try {
    const rev = readStoredCampaignRevision(mockLocalStorage);
    assert.equal(rev.revision, 1);
    assert.ok(rev.syncedAt);
    assert.deepEqual(
      parsedInputs,
      [metaPayload],
      'fast path must parse only FM27_STORAGE_META_KEY, not FM27_STORAGE_KEY',
    );
  } finally {
    JSON.parse = origParse;
  }

  // Fallback on mismatched payloadLength
  storageMap.set(
    FM27_STORAGE_META_KEY,
    JSON.stringify({
      syncRevision: 99,
      lastSyncedAt: '2099-01-01T00:00:00.000Z',
      payloadLength: 1,
    }),
  );
  const mismatchRev = readStoredCampaignRevision(mockLocalStorage);
  assert.equal(mismatchRev.revision, 1, 'mismatched payloadLength must fall back to full payload');

  // Fallback on malformed metadata
  storageMap.set(FM27_STORAGE_META_KEY, '{not-valid-json');
  const malformedRev = readStoredCampaignRevision(mockLocalStorage);
  assert.equal(malformedRev.revision, 1, 'malformed metadata must fall back to full payload');

  // QuotaExceededError when writing FM27_STORAGE_META_KEY cleans up stale metadata without failing save
  const originalSetItem = mockLocalStorage.setItem;
  mockLocalStorage.setItem = (key: string, val: string) => {
    if (key === FM27_STORAGE_META_KEY) {
      const err = new Error('QuotaExceededError');
      err.name = 'QuotaExceededError';
      throw err;
    }
    return originalSetItem(key, val);
  };
  try {
    const savedOnMetaQuota = await savePersistedFmState({
      saveDate: '19/09/2027',
      nextFixture: 'Lommel',
      leagueStandingSub: '#2',
      wageSpend: '£9.7K',
      balance: '£-700K',
      players: [samplePlayer],
      matches: [sampleMatch],
      hydratedFmSave: null,
    });
    assert.equal(savedOnMetaQuota, true);
    assert.equal(
      storageMap.get(FM27_STORAGE_META_KEY),
      undefined,
      'stale metadata key must be removed when metadata write hits quota',
    );
    assert.equal(readStoredCampaignRevision(mockLocalStorage).revision, 2);
  } finally {
    mockLocalStorage.setItem = originalSetItem;
  }

  // clearPersistedFmState removes FM27_STORAGE_META_KEY alongside FM27_STORAGE_KEY
  storageMap.set(
    FM27_STORAGE_META_KEY,
    JSON.stringify({
      syncRevision: 2,
      lastSyncedAt: '2027-09-19T00:00:00.000Z',
      payloadLength: 10,
    }),
  );
  await clearPersistedFmState();
  assert.equal(storageMap.get(FM27_STORAGE_KEY), undefined);
  assert.equal(storageMap.get(FM27_STORAGE_META_KEY), undefined);
});

test('R469: commitFmStateBackup rollback restores FM27_STORAGE_META_KEY alongside FM27_STORAGE_KEY', async () => {
  mockLocalStorage.clear();
  await savePersistedFmState({
    saveDate: '18/09/2027',
    nextFixture: 'Original Fixture',
    leagueStandingSub: '#3',
    wageSpend: '£9.7K',
    balance: '£-710K',
    players: [samplePlayer],
    matches: [sampleMatch],
    hydratedFmSave: null,
  });

  const beforeCoreRaw = storageMap.get(FM27_STORAGE_KEY);
  const beforeMetaRaw = storageMap.get(FM27_STORAGE_META_KEY);
  assert.ok(beforeCoreRaw);
  assert.ok(beforeMetaRaw);

  // Force tracked targets write to fail after core state + meta key are updated
  const originalSetItem = mockLocalStorage.setItem;
  mockLocalStorage.setItem = (key: string, val: string) => {
    if (key === FM27_TRACKED_TARGETS_KEY) {
      const err = new Error('QuotaExceededError');
      err.name = 'QuotaExceededError';
      throw err;
    }
    return originalSetItem(key, val);
  };

  try {
    const res = await commitFmStateBackup({
      state: {
        version: 1,
        schemaVersion: CURRENT_SCHEMA_VERSION,
        lastSyncedAt: '2027-10-01T00:00:00.000Z',
        saveDate: '01/10/2027',
        nextFixture: 'Restored Fixture',
        leagueStandingSub: '#1',
        wageSpend: '£10K',
        balance: '£500K',
        players: [samplePlayer],
        matches: [sampleMatch],
        hydratedFmSave: null,
      },
      trackedScoutTargets: [{ uid: 1, name: 'Target' } as never],
      saveHistory: [],
      chronicleChapters: [],
      companionStores: {},
      backupFormatVersion: BACKUP_FORMAT_VERSION,
    });
    assert.equal(res.ok, false);
    assert.equal(storageMap.get(FM27_STORAGE_KEY), beforeCoreRaw);
    assert.equal(storageMap.get(FM27_STORAGE_META_KEY), beforeMetaRaw);
  } finally {
    mockLocalStorage.setItem = originalSetItem;
  }
});

test('R574: savePersistedFmState recovers from IndexedDB QuotaExceededError by evicting parsed_saves with preserveHistory: true and avoids stripped localStorage fallback', async () => {
  const { SAVE_CACHE_DB_NAME, SAVE_CACHE_STORE, SNAPSHOT_HISTORY_STORE } =
    await import('./saveCacheDb');
  storageMap.clear();

  const hubStore = new Map<string, unknown>();
  const parsedSavesStore = new Map<string, unknown>([
    [
      'rebuildable_save.fm::01_09_2027',
      {
        key: 'rebuildable_save.fm::01_09_2027',
        cachedAt: '2027-09-01T00:00:00.000Z',
        payload: { big: true },
      },
    ],
  ]);
  const snapshotHistoryStore = new Map<string, unknown>([
    [
      'rebuildable_save.fm::01_09_2027',
      { cacheKey: 'rebuildable_save.fm::01_09_2027', capturedAt: '2027-09-01T00:00:00.000Z' },
    ],
  ]);

  let hubWriteAttempts = 0;
  let failHubWriteErrorName: string | null = 'QuotaExceededError';
  let failHubWriteOnce = true;

  const makeMockDb = (name: string) => {
    if (name === SAVE_CACHE_DB_NAME) {
      return {
        objectStoreNames: {
          contains: (s: string) => s === SAVE_CACHE_STORE || s === SNAPSHOT_HISTORY_STORE,
        },
        close: () => {},
        transaction: (storeNames: string | string[]) => {
          const tx: Record<string, unknown> = {
            objectStore: (storeName: string) => {
              const target =
                storeName === SNAPSHOT_HISTORY_STORE ? snapshotHistoryStore : parsedSavesStore;
              return {
                indexNames: { contains: () => false },
                getAll: () => {
                  const req: Record<string, unknown> = {};
                  queueMicrotask(() => {
                    req.result = Array.from(target.values());
                    if (typeof req.onsuccess === 'function') (req.onsuccess as () => void)();
                    queueMicrotask(() => {
                      if (typeof tx.oncomplete === 'function') (tx.oncomplete as () => void)();
                    });
                  });
                  return req;
                },
                delete: (key: string) => {
                  target.delete(key);
                },
              };
            },
          };
          void storeNames;
          return tx;
        },
      };
    }

    return {
      objectStoreNames: { contains: () => true },
      close: () => {},
      transaction: (_storeName: string, mode: string) => {
        const staged: Array<[string, unknown]> = [];
        const tx: Record<string, unknown> = {
          objectStore: () => ({
            get: (key: string) => {
              const req: Record<string, unknown> = {};
              queueMicrotask(() => {
                req.result = hubStore.get(key);
                if (typeof req.onsuccess === 'function') (req.onsuccess as () => void)();
              });
              return req;
            },
            put: (val: unknown, key: string) => {
              staged.push([key, val]);
              if (staged.length === 1) {
                hubWriteAttempts += 1;
                const shouldFail = failHubWriteErrorName !== null;
                const errName = failHubWriteErrorName;
                if (failHubWriteOnce) {
                  failHubWriteErrorName = null;
                }
                queueMicrotask(() => {
                  if (shouldFail && errName) {
                    const err = new Error(errName);
                    err.name = errName;
                    tx.error = err;
                    if (typeof tx.onerror === 'function') (tx.onerror as () => void)();
                  } else {
                    for (const [k, v] of staged) hubStore.set(k, v);
                    if (typeof tx.oncomplete === 'function') (tx.oncomplete as () => void)();
                  }
                });
              }
            },
            delete: (key: string) => {
              hubStore.delete(key);
            },
          }),
        };
        void mode;
        return tx;
      },
    };
  };

  const mockIndexedDb = {
    open: (name: string) => {
      const req: Record<string, unknown> = { result: makeMockDb(name) };
      queueMicrotask(() => {
        if (typeof req.onsuccess === 'function') (req.onsuccess as () => void)();
      });
      return req;
    },
  };

  const prevWindow = (globalThis as { window?: unknown }).window;
  const prevIndexedDb = (globalThis as { indexedDB?: unknown }).indexedDB;
  (globalThis as { window: unknown }).window = {
    localStorage: mockLocalStorage,
    indexedDB: mockIndexedDb,
  };
  (globalThis as { indexedDB: unknown }).indexedDB = mockIndexedDb;

  const hydratedPayload = {
    saveDateLabel: '18/09/2027',
    updatedSquad: [samplePlayer],
    updatedMatches: [sampleMatch],
    updatedStaff: [],
    recruitmentTargets: [{ uid: 1, name: 'Scouted Striker' }],
    analystPromptContext: 'Full analyst context',
    decodedPayload: { clubName: 'KVV Zelzate', players: [samplePlayer] },
  } as never;

  try {
    // 1. QuotaExceededError with rebuildable parsed_saves -> evicts cache, preserves snapshot_history, retries once, commits full IndexedDB save
    const ok = await savePersistedFmState({
      saveDate: '18/09/2027',
      nextFixture: 'vs Lommel',
      leagueStandingSub: '#2',
      wageSpend: '£10K',
      balance: '£500K',
      players: [samplePlayer],
      matches: [sampleMatch],
      hydratedFmSave: hydratedPayload,
    });
    assert.equal(ok, true);
    assert.equal(
      hubWriteAttempts,
      2,
      'should retry primary campaign IDB write once after eviction',
    );
    assert.equal(parsedSavesStore.size, 0, 'rebuildable parsed_saves entry must be evicted');
    assert.equal(
      snapshotHistoryStore.size,
      1,
      'snapshot_history must be preserved during campaign quota eviction',
    );
    assert.ok(hubStore.has(FM27_HYDRATED_SAVE_KEY), 'full hydrated save must commit to IndexedDB');
    const localShell = JSON.parse(storageMap.get(FM27_STORAGE_KEY) || '{}') as {
      hydratedFmSave?: unknown;
      localStorageCompacted?: boolean;
    };
    assert.equal(
      localShell.hydratedFmSave,
      null,
      'must keep compact localStorage shell instead of stripped hydrated fallback',
    );
    assert.equal(localShell.localStorageCompacted, true);

    // 2. QuotaExceededError when parsed_saves is empty -> no second retry attempt
    hubWriteAttempts = 0;
    failHubWriteErrorName = 'QuotaExceededError';
    failHubWriteOnce = false;
    const prevSetItem = mockLocalStorage.setItem;
    mockLocalStorage.setItem = () => {
      throw new Error('localStorage unavailable');
    };
    try {
      const okEmpty = await savePersistedFmState(
        {
          saveDate: '19/09/2027',
          nextFixture: 'vs Deinze',
          leagueStandingSub: '#2',
          wageSpend: '£10K',
          balance: '£500K',
          players: [samplePlayer],
          matches: [sampleMatch],
          hydratedFmSave: hydratedPayload,
        },
        { force: true },
      );
      assert.equal(okEmpty, false);
      assert.equal(
        hubWriteAttempts,
        1,
        'must not retry when parsed_saves is empty and evicted === 0',
      );
    } finally {
      mockLocalStorage.setItem = prevSetItem;
    }

    // 3. Non-quota error -> does not evict parsed_saves and does not retry
    parsedSavesStore.set('keep_me.fm::02_09_2027', {
      key: 'keep_me.fm::02_09_2027',
      cachedAt: '2027-09-02T00:00:00.000Z',
      payload: { keep: true },
    });
    hubWriteAttempts = 0;
    failHubWriteErrorName = 'DataError';
    failHubWriteOnce = false;
    const prevSetItem2 = mockLocalStorage.setItem;
    mockLocalStorage.setItem = () => {
      throw new Error('localStorage unavailable');
    };
    try {
      const okNonQuota = await savePersistedFmState(
        {
          saveDate: '20/09/2027',
          nextFixture: 'vs Beveren',
          leagueStandingSub: '#2',
          wageSpend: '£10K',
          balance: '£500K',
          players: [samplePlayer],
          matches: [sampleMatch],
          hydratedFmSave: hydratedPayload,
        },
        { force: true },
      );
      assert.equal(okNonQuota, false);
      assert.equal(hubWriteAttempts, 1, 'non-quota error must not trigger retry');
      assert.equal(parsedSavesStore.size, 1, 'non-quota error must not evict parsed_saves');
    } finally {
      mockLocalStorage.setItem = prevSetItem2;
    }
  } finally {
    (globalThis as { window: unknown }).window = prevWindow;
    (globalThis as { indexedDB?: unknown }).indexedDB = prevIndexedDb;
  }
});

test('R574: savePersistedFmState invokes onLocalRevisionCommitted synchronously and suppresses stale non-hydrated cross-tab broadcasts', async () => {
  const { resetCrossTabSyncForTests } = await import('./crossTabSync');
  storageMap.clear();
  const hubStore = new Map<string, unknown>();
  const deferredCommits: Array<() => void> = [];
  const posted: Array<{ storeId?: string; revision?: number }> = [];

  class FakeBroadcastChannel {
    name: string;
    onmessage: ((event: { data: unknown }) => void) | null = null;
    constructor(name: string) {
      this.name = name;
    }
    postMessage(data: { storeId?: string; revision?: number }) {
      posted.push(data);
    }
    close() {}
  }

  const prevWindow = (globalThis as { window?: unknown }).window;
  (globalThis as { window: unknown }).window = {
    localStorage: mockLocalStorage,
    BroadcastChannel: FakeBroadcastChannel,
    addEventListener: () => {},
    removeEventListener: () => {},
    indexedDB: {
      open: () => {
        const req: Record<string, unknown> = {
          result: {
            objectStoreNames: { contains: () => true },
            close: () => {},
            transaction: () => {
              const staged: Array<[string, unknown]> = [];
              const tx: Record<string, unknown> = {
                objectStore: () => ({
                  get: (key: string) => {
                    const getReq: Record<string, unknown> = {};
                    queueMicrotask(() => {
                      getReq.result = hubStore.get(key);
                      if (typeof getReq.onsuccess === 'function')
                        (getReq.onsuccess as () => void)();
                    });
                    return getReq;
                  },
                  put: (val: unknown, key: string) => {
                    staged.push([key, val]);
                    if (staged.length === 1) {
                      deferredCommits.push(() => {
                        for (const [k, v] of staged) hubStore.set(k, v);
                        if (typeof tx.oncomplete === 'function') (tx.oncomplete as () => void)();
                      });
                    }
                  },
                  delete: (key: string) => {
                    hubStore.delete(key);
                  },
                }),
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
    },
  };
  resetCrossTabSyncForTests('tab-fmstorage-r574');

  try {
    const localRevs: number[] = [];
    const committedRevs: number[] = [];

    const p1 = savePersistedFmState(
      {
        saveDate: '18/09/2027',
        nextFixture: 'Edit 1',
        leagueStandingSub: '#2',
        wageSpend: '£10K',
        balance: '£500K',
        players: [samplePlayer],
        matches: [sampleMatch],
        hydratedFmSave: null,
      },
      {
        expectedRevision: 0,
        onLocalRevisionCommitted: (rev) => localRevs.push(rev),
        onRevisionCommitted: (rev) => committedRevs.push(rev),
      },
    );

    // Wait for Edit 1 to finish pre-check, write localStorage, and pause on deferred IDB put
    await waitForCondition(() => localRevs.length === 1 && deferredCommits.length > 0, {
      message: 'Expected Edit 1 local revision commit and deferred IDB put',
    });
    assert.deepEqual(
      localRevs,
      [1],
      'onLocalRevisionCommitted must fire before IDB transaction settles',
    );
    assert.equal(committedRevs.length, 0, 'onRevisionCommitted waits until save settles');

    // Start Edit 2 while Edit 1's IDB put is still deferred
    const p2 = savePersistedFmState(
      {
        saveDate: '18/09/2027',
        nextFixture: 'Edit 2',
        leagueStandingSub: '#2',
        wageSpend: '£10K',
        balance: '£500K',
        players: [samplePlayer],
        matches: [sampleMatch],
        hydratedFmSave: null,
      },
      {
        expectedRevision: localRevs[0],
        onLocalRevisionCommitted: (rev) => localRevs.push(rev),
        onRevisionCommitted: (rev) => committedRevs.push(rev),
      },
    );

    await waitForCondition(() => localRevs.length === 2, {
      message: 'Expected Edit 2 local revision commit',
    });
    assert.deepEqual(localRevs, [1, 2]);

    // Drain all deferred IDB commits
    while (deferredCommits.length > 0) {
      const next = deferredCommits.shift();
      next?.();
      await yieldToEventLoop();
      await flushMicrotasks(6);
    }

    assert.equal(await p1, true);
    assert.equal(await p2, true);
    const campaignBroadcasts = posted.filter((m) => m.storeId === 'campaign');
    assert.deepEqual(
      campaignBroadcasts.map((m) => m.revision),
      [2],
      'superseded Edit 1 must not broadcast stale revision 1 after Edit 2 started',
    );
  } finally {
    resetCrossTabSyncForTests();
    (globalThis as { window: unknown }).window = prevWindow;
  }
});

test('R574: readLatestStoredCampaignRevision reads only FM27_STORAGE_KEY, prevents false storage_cleared under localStorage quota, and blocks stale tabs against higher IndexedDB revision', async () => {
  storageMap.clear();
  const hubStore = new Map<string, unknown>();
  const readKeys: string[] = [];

  let failLocalStorageWrites = true;
  const quotaLocalStorage = {
    getItem: (key: string) => storageMap.get(key) ?? null,
    setItem: (key: string, val: string) => {
      if (failLocalStorageWrites) {
        const err = new Error('QuotaExceededError');
        err.name = 'QuotaExceededError';
        throw err;
      }
      storageMap.set(key, val);
    },
    removeItem: (key: string) => storageMap.delete(key),
    clear: () => storageMap.clear(),
  };

  const prevWindow = (globalThis as { window?: unknown }).window;
  (globalThis as { window: unknown }).window = {
    localStorage: quotaLocalStorage,
    indexedDB: {
      open: () => {
        const req: Record<string, unknown> = {
          result: {
            objectStoreNames: { contains: () => true },
            close: () => {},
            transaction: () => {
              const staged: Array<[string, unknown]> = [];
              const tx: Record<string, unknown> = {
                objectStore: () => ({
                  get: (key: string) => {
                    readKeys.push(key);
                    const getReq: Record<string, unknown> = {};
                    queueMicrotask(() => {
                      getReq.result = hubStore.get(key);
                      if (typeof getReq.onsuccess === 'function')
                        (getReq.onsuccess as () => void)();
                    });
                    return getReq;
                  },
                  put: (val: unknown, key: string) => {
                    staged.push([key, val]);
                    if (staged.length === 1) {
                      queueMicrotask(() => {
                        for (const [k, v] of staged) hubStore.set(k, v);
                        if (typeof tx.oncomplete === 'function') (tx.oncomplete as () => void)();
                      });
                    }
                  },
                  delete: (key: string) => {
                    hubStore.delete(key);
                    queueMicrotask(() => {
                      if (typeof tx.oncomplete === 'function') (tx.oncomplete as () => void)();
                    });
                  },
                }),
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
    },
  };

  try {
    // Seed IndexedDB with rev 1 while localStorage is empty & throwing QuotaExceededError
    const committed: number[] = [];
    const conflicts: Array<{ reason: string; storedRevision: number; expectedRevision: number }> =
      [];

    const firstOk = await savePersistedFmState(
      {
        saveDate: '18/09/2027',
        nextFixture: 'IDB Only 1',
        leagueStandingSub: '#2',
        wageSpend: '£10K',
        balance: '£500K',
        players: [samplePlayer],
        matches: [sampleMatch],
        hydratedFmSave: null,
      },
      {
        expectedRevision: 0,
        onRevisionCommitted: (rev) => committed.push(rev),
        onConflict: (c) => conflicts.push(c),
      },
    );
    assert.equal(firstOk, true);
    assert.deepEqual(committed, [1]);
    assert.equal(readStoredCampaignRevision().revision, 0);

    // Second edit with expectedRevision: 1 succeeds without false storage_cleared
    readKeys.length = 0;
    const secondOk = await savePersistedFmState(
      {
        saveDate: '19/09/2027',
        nextFixture: 'IDB Only 2',
        leagueStandingSub: '#2',
        wageSpend: '£10K',
        balance: '£500K',
        players: [samplePlayer],
        matches: [sampleMatch],
        hydratedFmSave: null,
      },
      {
        expectedRevision: 1,
        onRevisionCommitted: (rev) => committed.push(rev),
        onConflict: (c) => conflicts.push(c),
      },
    );
    assert.equal(secondOk, true);
    assert.deepEqual(committed, [1, 2]);
    assert.equal(conflicts.length, 0);
    assert.ok(
      readKeys.includes(FM27_STORAGE_KEY) && !readKeys.includes(FM27_HYDRATED_SAVE_KEY),
      'pre-write revision read must inspect only FM27_STORAGE_KEY and never FM27_HYDRATED_SAVE_KEY',
    );

    // localStorage lags at rev 3 while IndexedDB holds rev 5 -> stale tab at expectedRevision 4 is blocked
    failLocalStorageWrites = false;
    storageMap.set(
      FM27_STORAGE_KEY,
      JSON.stringify({ syncRevision: 3, lastSyncedAt: '2027-09-18T10:00:00.000Z' }),
    );
    hubStore.set(FM27_STORAGE_KEY, {
      syncRevision: 5,
      lastSyncedAt: '2027-09-19T10:00:00.000Z',
    });

    const unified = await readLatestStoredCampaignRevision();
    assert.equal(unified.revision, 5);
    assert.equal(unified.syncedAt, '2027-09-19T10:00:00.000Z');

    const staleOk = await savePersistedFmState(
      {
        saveDate: '19/09/2027',
        nextFixture: 'Stale Tab Edit',
        leagueStandingSub: '#2',
        wageSpend: '£10K',
        balance: '£500K',
        players: [samplePlayer],
        matches: [sampleMatch],
        hydratedFmSave: null,
      },
      {
        expectedRevision: 4,
        onConflict: (c) => conflicts.push(c),
      },
    );
    assert.equal(staleOk, false);
    assert.equal(conflicts.length, 1);
    assert.equal(conflicts[0].reason, 'newer_revision');
    assert.equal(conflicts[0].storedRevision, 5);

    // Clearing both stores triggers storage_cleared for expectedRevision > 0
    storageMap.clear();
    hubStore.clear();
    const clearedOk = await savePersistedFmState(
      {
        saveDate: '19/09/2027',
        nextFixture: 'After Clear',
        leagueStandingSub: '#2',
        wageSpend: '£10K',
        balance: '£500K',
        players: [samplePlayer],
        matches: [sampleMatch],
        hydratedFmSave: null,
      },
      {
        expectedRevision: 2,
        onConflict: (c) => conflicts.push(c),
      },
    );
    assert.equal(clearedOk, false);
    assert.equal(conflicts.length, 2);
    assert.equal(conflicts[1].reason, 'storage_cleared');
  } finally {
    (globalThis as { window: unknown }).window = prevWindow;
  }
});

test('R576: savePersistedFmState persists explicit null importedTrainingSchedule and round-trips through migratePersistedState', async () => {
  const prevWindow = (globalThis as { window?: unknown }).window;
  const storageMap = new Map<string, string>();
  const mockLocalStorage = {
    getItem: (key: string) => storageMap.get(key) ?? null,
    setItem: (key: string, value: string) => {
      storageMap.set(key, value);
    },
    removeItem: (key: string) => {
      storageMap.delete(key);
    },
  };

  (globalThis as { window: unknown }).window = {
    localStorage: mockLocalStorage,
  };

  try {
    const saved = await savePersistedFmState({
      saveDate: '20/09/2027',
      nextFixture: 'vs Rival',
      leagueStandingSub: '#1',
      wageSpend: '£10K',
      balance: '£500K',
      players: [samplePlayer],
      matches: [sampleMatch],
      hydratedFmSave: null,
      importedTrainingSchedule: null,
    });
    assert.equal(saved, true);

    const raw = storageMap.get(FM27_STORAGE_KEY);
    assert.ok(raw, 'expected persisted payload in localStorage');
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    assert.equal('importedTrainingSchedule' in parsed, true);
    assert.equal(parsed.importedTrainingSchedule, null);

    const loaded = loadPersistedFmState();
    assert.ok(loaded);
    assert.equal(loaded.importedTrainingSchedule, null);
  } finally {
    (globalThis as { window?: unknown }).window = prevWindow;
  }
});

test('R624: preserveExistingHydratedSave skips FM27_HYDRATED_SAVE_KEY deletion and keeps localStorageCompacted=true, while force=true still deletes it', async () => {
  const prevWindow = (globalThis as { window?: unknown }).window;
  const localMap = new Map<string, string>();
  const idbStore = new Map<string, unknown>();
  const deletedKeys: string[] = [];

  const mockHydratedSave = {
    sourceFileName: 'r623-preserve.fm',
    clubName: 'KVV Zelzate',
    updatedSquad: [samplePlayer],
    updatedMatches: [sampleMatch],
    updatedStaff: [],
    recruitmentTargets: [],
    decodedPayload: {
      meta: { clubName: 'KVV Zelzate', decodedAtIso: '2026-12-20T09:00:00.000Z' },
    },
  } as unknown as NonNullable<Parameters<typeof savePersistedFmState>[0]['hydratedFmSave']>;

  (globalThis as { window: unknown }).window = {
    localStorage: {
      getItem: (key: string) => localMap.get(key) ?? null,
      setItem: (key: string, value: string) => {
        localMap.set(key, value);
      },
      removeItem: (key: string) => {
        localMap.delete(key);
      },
    },
    indexedDB: {
      open: () => {
        const req: Record<string, unknown> = {
          result: {
            objectStoreNames: { contains: () => true },
            close: () => {},
            transaction: () => {
              const staged: Array<{ op: 'put' | 'delete'; key: string; value?: unknown }> = [];
              const tx: Record<string, unknown> = {
                objectStore: () => ({
                  get: (key: string) => {
                    const getReq: Record<string, unknown> = {};
                    queueMicrotask(() => {
                      getReq.result = idbStore.get(key);
                      if (typeof getReq.onsuccess === 'function') {
                        (getReq.onsuccess as () => void)();
                      }
                    });
                    return getReq;
                  },
                  put: (value: unknown, key: string) => {
                    staged.push({ op: 'put', key, value });
                    if (staged.length === 1) {
                      queueMicrotask(() => {
                        for (const item of staged) {
                          if (item.op === 'put') idbStore.set(item.key, item.value);
                          else {
                            deletedKeys.push(item.key);
                            idbStore.delete(item.key);
                          }
                        }
                        if (typeof tx.oncomplete === 'function') {
                          (tx.oncomplete as () => void)();
                        }
                      });
                    }
                  },
                  delete: (key: string) => {
                    staged.push({ op: 'delete', key });
                  },
                }),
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
    },
  };

  try {
    // 1. Save a full hydrated campaign first.
    const seeded = await savePersistedFmState({
      saveDate: '20/12/2026',
      nextFixture: 'vs Lommel',
      leagueStandingSub: '#3',
      wageSpend: '£10K',
      balance: '£500K',
      players: [samplePlayer],
      matches: [sampleMatch],
      hydratedFmSave: mockHydratedSave,
    });
    assert.equal(seeded, true);
    assert.ok(idbStore.has(FM27_HYDRATED_SAVE_KEY));

    // 2. Autosave with hydratedFmSave=null and preserveExistingHydratedSave=true must keep IDB hydrated save intact and keep localStorageCompacted=true.
    const preserved = await savePersistedFmState(
      {
        saveDate: '20/12/2026',
        nextFixture: 'vs Deinze (guarded edit)',
        leagueStandingSub: '#3',
        wageSpend: '£10K',
        balance: '£500K',
        players: [samplePlayer],
        matches: [sampleMatch],
        hydratedFmSave: null,
      },
      { expectedRevision: 1, preserveExistingHydratedSave: true },
    );
    assert.equal(preserved, true);
    assert.equal(
      deletedKeys.includes(FM27_HYDRATED_SAVE_KEY),
      false,
      'preserveExistingHydratedSave must skip deleting FM27_HYDRATED_SAVE_KEY',
    );
    assert.ok(idbStore.has(FM27_HYDRATED_SAVE_KEY), 'FM27_HYDRATED_SAVE_KEY must remain in IDB');
    const localAfterPreserve = loadPersistedFmState();
    assert.equal(localAfterPreserve?.nextFixture, 'vs Deinze (guarded edit)');
    assert.equal(localAfterPreserve?.localStorageCompacted, true);
    assert.equal(localAfterPreserve?.syncRevision, 2);
    const idbAfterPreserve = await loadPersistedFmStateFromIndexedDb();
    assert.equal(idbAfterPreserve?.nextFixture, 'vs Deinze (guarded edit)');
    assert.ok(
      idbAfterPreserve?.hydratedFmSave,
      'IDB load must still rehydrate FM27_HYDRATED_SAVE_KEY',
    );

    // 3. Explicit force=true write (e.g. backup restore without hydrated data) must still delete FM27_HYDRATED_SAVE_KEY.
    const forced = await savePersistedFmState(
      {
        saveDate: '21/12/2026',
        nextFixture: 'vs Restored Backup',
        leagueStandingSub: '#2',
        wageSpend: '£12K',
        balance: '£600K',
        players: [samplePlayer],
        matches: [sampleMatch],
        hydratedFmSave: null,
      },
      { force: true, preserveExistingHydratedSave: true },
    );
    assert.equal(forced, true);
    assert.equal(deletedKeys.includes(FM27_HYDRATED_SAVE_KEY), true);
    assert.equal(idbStore.has(FM27_HYDRATED_SAVE_KEY), false);
    const localAfterForce = loadPersistedFmState();
    assert.equal(localAfterForce?.localStorageCompacted, undefined);
  } finally {
    (globalThis as { window?: unknown }).window = prevWindow;
  }
});

test('R624: overlapping useCompactShellOnly hydrated writes finalize superseded commits, stay strictly monotonic, preserve cross-tab conflicts on failure, and abort on clear', async () => {
  const prevWindow = (globalThis as { window?: unknown }).window;
  const prevBc = (globalThis as { BroadcastChannel?: unknown }).BroadcastChannel;
  const localMap = new Map<string, string>();
  const idbStore = new Map<string, unknown>();
  const postedBroadcasts: Array<Record<string, unknown>> = [];
  const localWriteRevisions: number[] = [];

  class FakeBroadcastChannel {
    name: string;
    constructor(name: string) {
      this.name = name;
    }
    postMessage(msg: Record<string, unknown>) {
      postedBroadcasts.push(msg);
    }
    addEventListener() {}
    removeEventListener() {}
    close() {}
  }

  let deferNextPut = false;
  let failNextPut = false;
  let releaseDeferredPut: ((mode?: 'commit' | 'fail') => void) | null = null;

  const mockHydratedSave = {
    sourceFileName: 'r623-overlap.fm',
    clubName: 'KVV Zelzate',
    updatedSquad: [samplePlayer],
    updatedMatches: [sampleMatch],
    updatedStaff: [],
    recruitmentTargets: [],
    decodedPayload: {
      meta: { clubName: 'KVV Zelzate', decodedAtIso: '2026-12-20T09:00:00.000Z' },
    },
  } as unknown as NonNullable<Parameters<typeof savePersistedFmState>[0]['hydratedFmSave']>;

  (globalThis as { BroadcastChannel?: unknown }).BroadcastChannel = FakeBroadcastChannel;
  (globalThis as { window: unknown }).window = {
    BroadcastChannel: FakeBroadcastChannel,
    localStorage: {
      getItem: (key: string) => localMap.get(key) ?? null,
      setItem: (key: string, value: string) => {
        localMap.set(key, value);
        if (key === FM27_STORAGE_KEY) {
          const parsed = JSON.parse(value) as { syncRevision?: number };
          if (typeof parsed.syncRevision === 'number') {
            localWriteRevisions.push(parsed.syncRevision);
          }
        }
      },
      removeItem: (key: string) => {
        localMap.delete(key);
      },
    },
    indexedDB: {
      open: () => {
        const req: Record<string, unknown> = {
          result: {
            objectStoreNames: { contains: () => true },
            close: () => {},
            transaction: () => {
              const staged: Array<{ op: 'put' | 'delete'; key: string; value?: unknown }> = [];
              const tx: Record<string, unknown> = {
                objectStore: () => ({
                  get: (key: string) => {
                    const getReq: Record<string, unknown> = {};
                    queueMicrotask(() => {
                      getReq.result = idbStore.get(key);
                      if (typeof getReq.onsuccess === 'function') {
                        (getReq.onsuccess as () => void)();
                      }
                    });
                    return getReq;
                  },
                  put: (value: unknown, key: string) => {
                    staged.push({ op: 'put', key, value });
                    if (staged.length === 1) {
                      const run = (mode: 'commit' | 'fail' = 'commit') => {
                        if (mode === 'fail') {
                          tx.error = new Error('Simulated IDB write failure');
                          if (typeof tx.onerror === 'function') (tx.onerror as () => void)();
                          return;
                        }
                        for (const item of staged) {
                          if (item.op === 'put') idbStore.set(item.key, item.value);
                          else idbStore.delete(item.key);
                        }
                        if (typeof tx.oncomplete === 'function') {
                          (tx.oncomplete as () => void)();
                        }
                      };
                      if (deferNextPut) {
                        deferNextPut = false;
                        releaseDeferredPut = run;
                      } else if (failNextPut) {
                        failNextPut = false;
                        queueMicrotask(() => run('fail'));
                      } else {
                        queueMicrotask(() => run('commit'));
                      }
                    }
                  },
                  delete: (key: string) => {
                    staged.push({ op: 'delete', key });
                    if (staged.length === 1) {
                      queueMicrotask(() => {
                        for (const item of staged) {
                          if (item.op === 'delete') idbStore.delete(item.key);
                        }
                        if (typeof tx.oncomplete === 'function') {
                          (tx.oncomplete as () => void)();
                        }
                      });
                    }
                  },
                }),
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
    },
  };

  const makeHydratedState = (nextFixture: string) => ({
    saveDate: '20/12/2026',
    nextFixture,
    leagueStandingSub: '#3',
    wageSpend: '£10K',
    balance: '£500K',
    players: [samplePlayer],
    matches: [sampleMatch],
    hydratedFmSave: mockHydratedSave,
  });

  const origWarn = console.warn;
  console.warn = () => {};
  try {
    // Seed rev 1
    assert.equal(await savePersistedFmState(makeHydratedState('vs Seed')), true);
    assert.equal(readStoredCampaignRevision().revision, 1);
    localWriteRevisions.length = 0;
    postedBroadcasts.length = 0;

    // 1. Overlapping writes 1 & 2 both starting from expectedRevision=1 while write 1's IDB put is deferred.
    const committedRevisions: number[] = [];
    const conflicts: Array<{ reason: string; expectedRevision: number; storedRevision: number }> =
      [];

    deferNextPut = true;
    const write1 = savePersistedFmState(makeHydratedState('vs Edit 1'), {
      expectedRevision: 1,
      onRevisionCommitted: (rev) => committedRevisions.push(rev),
      onConflict: (c) => conflicts.push(c),
    });
    await waitForCondition(() => Boolean(releaseDeferredPut), {
      message: 'write 1 IDB put must be deferred',
    });
    assert.ok(releaseDeferredPut, 'write 1 IDB put must be deferred');

    const write2 = savePersistedFmState(makeHydratedState('vs Edit 2'), {
      expectedRevision: 1,
      onRevisionCommitted: (rev) => committedRevisions.push(rev),
      onConflict: (c) => conflicts.push(c),
    });
    await yieldToEventLoop();
    await flushMicrotasks(6);

    // Release write 1 and wait for both to finish.
    (releaseDeferredPut as (mode?: 'commit' | 'fail') => void)('commit');
    releaseDeferredPut = null;
    const [ok1, ok2] = await Promise.all([write1, write2]);

    assert.equal(ok1, true);
    assert.equal(ok2, true);
    assert.equal(conflicts.length, 0, 'overlapping single-tab hydrated writes must not conflict');
    assert.deepEqual(
      committedRevisions,
      [2, 3],
      'both commits must report strictly monotonic revisions',
    );
    assert.deepEqual(
      localWriteRevisions,
      [3],
      'superseded write 1 must skip stale localStorage write while write 2 commits rev 3',
    );
    const campaignBroadcasts = postedBroadcasts.filter((m) => m.storeId === 'campaign');
    assert.equal(
      campaignBroadcasts.length,
      1,
      'superseded write 1 must not broadcast a stale cross-tab event',
    );
    assert.equal(campaignBroadcasts[0]?.revision, 3);
    const idbFinal = idbStore.get(FM27_STORAGE_KEY) as {
      nextFixture?: string;
      syncRevision?: number;
    };
    assert.equal(idbFinal.nextFixture, 'vs Edit 2');
    assert.equal(idbFinal.syncRevision, 3);
    assert.equal(loadPersistedFmState()?.nextFixture, 'vs Edit 2');
    assert.equal(readStoredCampaignRevision().revision, 3);

    // 2. If an overlapping write's IDB transaction fails while another tab commits rev 4, real cross-tab conflict must still fire.
    deferNextPut = true;
    const failingWrite = savePersistedFmState(makeHydratedState('vs Failing Local'), {
      expectedRevision: 3,
      onConflict: (c) => conflicts.push(c),
    });
    await waitForCondition(() => Boolean(releaseDeferredPut), {
      message: 'Expected failingWrite IDB put to defer',
    });
    assert.ok(releaseDeferredPut);

    // Another tab commits rev 4 directly to storage before the second local write reads storedMeta.
    const otherTabRecord = {
      ...(idbStore.get(FM27_STORAGE_KEY) as Record<string, unknown>),
      syncRevision: 4,
      nextFixture: 'vs Other Tab Rev 4',
    };
    idbStore.set(FM27_STORAGE_KEY, otherTabRecord);
    localMap.set(
      FM27_STORAGE_KEY,
      JSON.stringify({ ...otherTabRecord, localStorageCompacted: true }),
    );
    localMap.delete(FM27_STORAGE_META_KEY);

    const writeAfterExternal = savePersistedFmState(makeHydratedState('vs Stale Local 2'), {
      expectedRevision: 3,
      onConflict: (c) => conflicts.push(c),
    });
    await yieldToEventLoop();
    await flushMicrotasks(6);

    // Fail the first overlapping write so effectiveExpectedRevision does NOT advance to 4.
    (releaseDeferredPut as (mode?: 'commit' | 'fail') => void)('fail');
    releaseDeferredPut = null;
    const [failOk, conflictOk] = await Promise.all([failingWrite, writeAfterExternal]);
    assert.equal(failOk, false);
    assert.equal(conflictOk, false);
    assert.equal(conflicts.length, 1);
    assert.equal(conflicts[0].reason, 'newer_revision');
    assert.equal(conflicts[0].expectedRevision, 3);
    assert.equal(conflicts[0].storedRevision, 4);

    // 3. If clearPersistedFmState runs mid-flight, overlapping writes abort without calling onRevisionCommitted or writing localStorage.
    localWriteRevisions.length = 0;
    const postClearCommitted: number[] = [];
    deferNextPut = true;
    const preClearWrite = savePersistedFmState(makeHydratedState('vs Pre Clear'), {
      expectedRevision: 4,
      onRevisionCommitted: (rev) => postClearCommitted.push(rev),
    });
    await waitForCondition(() => Boolean(releaseDeferredPut), {
      message: 'Expected preClearWrite IDB put to defer',
    });
    assert.ok(releaseDeferredPut);

    const clearPromise = clearPersistedFmState();
    (releaseDeferredPut as (mode?: 'commit' | 'fail') => void)('commit');
    releaseDeferredPut = null;
    const [preClearOk] = await Promise.all([preClearWrite, clearPromise]);
    assert.equal(preClearOk, false);
    assert.deepEqual(postClearCommitted, []);
    assert.deepEqual(localWriteRevisions, []);
    assert.equal(localMap.has(FM27_STORAGE_KEY), false);
  } finally {
    console.warn = origWarn;
    (globalThis as { window?: unknown }).window = prevWindow;
    if (prevBc === undefined) {
      delete (globalThis as { BroadcastChannel?: unknown }).BroadcastChannel;
    } else {
      (globalThis as { BroadcastChannel?: unknown }).BroadcastChannel = prevBc;
    }
  }
});

test('R718: fmStorage migrates, validates, and persists customSetPieceRoutines including throw-in 3-third styles', async () => {
  mockLocalStorage.clear();

  const validCustomRoutines = {
    attacking_corners: [
      {
        id: 'attacking-corners-v1',
        name: 'Near Post Blitz',
        delivery: 'Inswinger · Near Post · More Often',
        leftTaker: 'Berghuis',
        rightTaker: 'Berghuis',
        category: 'attacking_corners' as const,
        hubGroup: 'corners' as const,
        phase: 'attacking' as const,
        auditNote: 'Visible 1–20 only',
        frequencyWeight: 8 as const,
        swing: 0,
        strategy: 1,
        roleGroupPriority: [0, 1, 2, 3, 4, 5, 6, 7],
        isCustom: true,
        assignments: [
          {
            code: 'A1',
            role: 'Aerial Threat #1',
            player: 'Sutalo',
            instruction: 'Attack Near Post',
            groupId: 0,
            taskId: 4,
            backupTaskId: 6,
            backupInstruction: 'Attack Penalty Spot',
          },
        ],
      },
    ],
    attacking_throw_ins: [
      {
        id: 'attacking-throw-v1',
        name: 'Long Box Bombardment',
        delivery: 'Long · Normal',
        leftTaker: 'Hato',
        rightTaker: 'Rensch',
        category: 'attacking_throw_ins' as const,
        hubGroup: 'throw_ins' as const,
        phase: 'attacking' as const,
        auditNote: '3-third throw-in styles',
        frequencyWeight: 5 as const,
        throwInStyles: {
          defensiveThird: 'short' as const,
          middleThird: 'mixed' as const,
          attackingThird: 'long' as const,
        },
        isCustom: true,
        assignments: [
          {
            code: 'T1',
            role: 'Throw-in Taker',
            player: 'Hato',
            instruction: 'Long Flat Throw',
            groupId: 5,
            taskId: 1,
          },
        ],
      },
    ],
  };

  const baseState = migratePersistedState({
    schemaVersion: CURRENT_SCHEMA_VERSION,
    lastSyncedAt: '2027-09-18T12:00:00.000Z',
    saveDate: '18/09/2027',
    nextFixture: 'Dessel Sport',
    leagueStandingSub: '#3',
    wageSpend: '£9.7K',
    balance: '£-710K',
    players: [samplePlayer],
    matches: [sampleMatch],
    hydratedFmSave: null,
    customSetPieceRoutines: validCustomRoutines,
  });

  assert.ok(baseState);
  assert.deepEqual(baseState.customSetPieceRoutines, validCustomRoutines);

  await savePersistedFmState(baseState);
  const loaded = await loadPersistedFmState();
  assert.ok(loaded);
  assert.deepEqual(loaded.customSetPieceRoutines, validCustomRoutines);

  // Invalid customSetPieceRoutines entries are rejected cleanly during migration without failing the whole state
  const sanitized = migratePersistedState({
    ...baseState,
    customSetPieceRoutines: {
      attacking_corners: [
        ...validCustomRoutines.attacking_corners,
        { id: 'bad', title: 'Missing fields' }, // invalid
      ],
      unknown_category: [{ id: 'nope' }],
      defending_corners: 'not-an-array',
    },
  });
  assert.ok(sanitized);
  assert.equal(sanitized.customSetPieceRoutines?.attacking_corners?.length, 1);
  assert.equal('unknown_category' in (sanitized.customSetPieceRoutines ?? {}), false);
});

test('R755: normalizeCustomSetPieceRoutines and savePersistedFmState repair blank routine names with safe fallbacks while validateStateSchema stays strict', async () => {
  storageMap.clear();
  const baseRoutine = {
    id: 'attacking-corner-v1',
    delivery: 'Near Post · Inswing',
    leftTaker: 'Berghuis',
    rightTaker: 'van den Boomen',
    category: 'attacking_corners' as const,
    hubGroup: 'corners' as const,
    phase: 'attacking' as const,
    auditNote: 'Visible 1-20 only',
    frequencyWeight: 5 as const,
    isCustom: true,
    assignments: [
      {
        code: 'A1',
        role: 'Aerial Threat #1',
        player: 'Sutalo',
        instruction: 'Attack Near Post',
      },
    ],
  };

  const normalized = normalizeCustomSetPieceRoutines({
    attacking_corners: [
      { ...baseRoutine, id: 'r1', name: '', subType: '  Near Post Overload  ' },
      { ...baseRoutine, id: 'r2', name: '   ', subType: '   ' },
      { ...baseRoutine, id: 'r3', name: '' },
    ],
  });

  assert.ok(normalized?.attacking_corners);
  assert.equal(normalized.attacking_corners.length, 3);
  assert.equal(normalized.attacking_corners[0]?.name, 'Near Post Overload');
  assert.equal(normalized.attacking_corners[1]?.name, 'Variant 2');
  assert.equal(normalized.attacking_corners[2]?.name, 'Variant 3');

  // validateStateSchema remains strict for raw persisted payloads with empty routine names
  const rawBlankState = {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    lastSyncedAt: '2027-09-18T12:00:00.000Z',
    saveDate: '18/09/2027',
    nextFixture: 'Dessel Sport',
    leagueStandingSub: '#3',
    wageSpend: '£9.7K',
    balance: '£-710K',
    players: [samplePlayer],
    matches: [sampleMatch],
    hydratedFmSave: null,
    customSetPieceRoutines: {
      attacking_corners: [{ ...baseRoutine, id: 'r-blank', name: '' }],
    },
  };
  assert.equal(validateStateSchema(rawBlankState).valid, false);

  // savePersistedFmState normalizes blank names so the routine is preserved rather than silently dropped
  const saved = await savePersistedFmState(rawBlankState);
  assert.equal(saved, true);
  const loaded = await loadPersistedFmState();
  assert.ok(loaded?.customSetPieceRoutines?.attacking_corners);
  assert.equal(loaded.customSetPieceRoutines.attacking_corners.length, 1);
  assert.equal(loaded.customSetPieceRoutines.attacking_corners[0]?.name, 'Variant 1');
});

test('R755: savePersistedFmState runs IndexedDB autosave directly without loading saveCacheDb, handles lazy import failure on quota, retries InvalidStateError, and respects cancellation during eviction', async () => {
  storageMap.clear();

  const hubStore = new Map<string, unknown>();
  let openCount = 0;
  let hubWriteAttempts = 0;
  let nextTxError: string | null = null;
  let throwSyncErrorOnce: Error | null = null;

  const makeMockHubDb = () => ({
    objectStoreNames: { contains: () => true },
    close: () => {},
    transaction: (_storeName: string, _mode: string) => {
      if (throwSyncErrorOnce) {
        const err = throwSyncErrorOnce;
        throwSyncErrorOnce = null;
        throw err;
      }
      const staged: Array<[string, unknown]> = [];
      const tx: Record<string, unknown> = {
        objectStore: () => ({
          get: (key: string) => {
            const req: Record<string, unknown> = {};
            queueMicrotask(() => {
              req.result = hubStore.get(key);
              if (typeof req.onsuccess === 'function') (req.onsuccess as () => void)();
            });
            return req;
          },
          put: (val: unknown, key: string) => {
            staged.push([key, val]);
            if (staged.length === 1) {
              hubWriteAttempts += 1;
              const errName = nextTxError;
              nextTxError = null;
              queueMicrotask(() => {
                if (errName) {
                  const err = new Error(errName);
                  err.name = errName;
                  tx.error = err;
                  if (typeof tx.onerror === 'function') (tx.onerror as () => void)();
                } else {
                  for (const [k, v] of staged) hubStore.set(k, v);
                  if (typeof tx.oncomplete === 'function') (tx.oncomplete as () => void)();
                }
              });
            }
          },
          delete: (key: string) => {
            hubStore.delete(key);
            queueMicrotask(() => {
              if (typeof tx.oncomplete === 'function') (tx.oncomplete as () => void)();
            });
          },
          clear: () => {
            hubStore.clear();
            queueMicrotask(() => {
              if (typeof tx.oncomplete === 'function') (tx.oncomplete as () => void)();
            });
          },
        }),
      };
      return tx;
    },
  });

  const mockIndexedDb = {
    open: () => {
      openCount += 1;
      const req: Record<string, unknown> = { result: makeMockHubDb() };
      queueMicrotask(() => {
        if (typeof req.onsuccess === 'function') (req.onsuccess as () => void)();
      });
      return req;
    },
  };

  const prevWindow = (globalThis as { window?: unknown }).window;
  const prevIndexedDb = (globalThis as { indexedDB?: unknown }).indexedDB;
  (globalThis as { window: unknown }).window = {
    localStorage: mockLocalStorage,
    indexedDB: mockIndexedDb,
  };
  (globalThis as { indexedDB: unknown }).indexedDB = mockIndexedDb;

  const basePayload = {
    saveDate: '19/09/2027',
    nextFixture: 'vs Lommel',
    leagueStandingSub: '#2',
    wageSpend: '£10K',
    balance: '£500K',
    players: [samplePlayer],
    matches: [sampleMatch],
    hydratedFmSave: {
      saveDateLabel: '19/09/2027',
      updatedSquad: [samplePlayer],
      updatedMatches: [sampleMatch],
      updatedStaff: [],
      recruitmentTargets: [{ uid: 1, name: 'Scouted Striker' }],
      analystPromptContext: 'Offline analyst context',
      decodedPayload: { clubName: 'KVV Zelzate', players: [samplePlayer] },
    } as never,
  };

  try {
    // 1. Normal IndexedDB save succeeds directly even when saveCacheDb chunk loader rejects (and never invokes it)
    let loaderCalls = 0;
    setSaveCacheDbLoaderForTests(async () => {
      loaderCalls += 1;
      throw new Error('offline chunk unavailable');
    });
    const okOffline = await savePersistedFmState(basePayload);
    assert.equal(okOffline, true);
    assert.equal(loaderCalls, 0);
    assert.ok(hubStore.has(FM27_STORAGE_KEY));
    assert.ok(hubStore.has(FM27_HYDRATED_SAVE_KEY));

    // 2. InvalidStateError triggers connection reopen retry without invoking saveCacheDb
    const opensBeforeInvalidState = openCount;
    const invalidErr = new Error('closing');
    invalidErr.name = 'InvalidStateError';
    throwSyncErrorOnce = invalidErr;
    const okAfterReopen = await savePersistedFmState({
      ...basePayload,
      nextFixture: 'vs Beerschot',
    });
    assert.equal(okAfterReopen, true);
    assert.equal(loaderCalls, 0);
    assert.ok(openCount > opensBeforeInvalidState);

    // 3. QuotaExceededError when lazy saveCacheDb chunk fails to load resolves gracefully without throwing or committing to IDB
    nextTxError = 'QuotaExceededError';
    const attemptsBeforeQuotaFail = hubWriteAttempts;
    await savePersistedFmState({
      ...basePayload,
      nextFixture: 'vs Deinze',
    });
    assert.equal(loaderCalls, 1);
    assert.equal(hubWriteAttempts, attemptsBeforeQuotaFail + 1);
    assert.equal(
      (hubStore.get(FM27_STORAGE_KEY) as { nextFixture?: string } | undefined)?.nextFixture,
      'vs Beerschot',
    );

    // 4. Cancellation (clearPersistedFmState) during quota eviction aborts retry so cleared state is never overwritten
    let releaseEviction!: () => void;
    const evictionStarted = new Promise<void>((resolve) => {
      setSaveCacheDbLoaderForTests(async () => ({
        MAX_CACHED_SAVES: 5,
        evictOldestCachedSavesForQuota: async () => 1,
        runWithSaveCacheDb: async () => {
          resolve();
          await new Promise<void>((done) => {
            releaseEviction = done;
          });
          return 1 as never;
        },
      }));
    });

    nextTxError = 'QuotaExceededError';
    const attemptsBeforeCancel = hubWriteAttempts;
    const pendingSave = savePersistedFmState({
      ...basePayload,
      nextFixture: 'vs Beveren',
    });
    await evictionStarted;
    const clearPromise = clearPersistedFmState();
    releaseEviction();
    await Promise.all([pendingSave, clearPromise]);
    assert.equal(hubWriteAttempts, attemptsBeforeCancel + 1);
    assert.equal(hubStore.has(FM27_STORAGE_KEY), false);
  } finally {
    setSaveCacheDbLoaderForTests(null);
    (globalThis as { window?: unknown }).window = prevWindow;
    (globalThis as { indexedDB?: unknown }).indexedDB = prevIndexedDb;
  }
});

test('migratePersistedState, loadPersistedFmState, and loadPersistedFmStateFromIndexedDb filter malformed array items and non-plain-object hydratedFmSave', async () => {
  const prevWarn = console.warn;
  const warnings: unknown[][] = [];
  console.warn = (...args: unknown[]) => {
    warnings.push(args);
  };

  try {
    const corruptedRaw = {
      version: 1,
      schemaVersion: CURRENT_SCHEMA_VERSION,
      lastSyncedAt: '2027-03-10T12:00:00.000Z',
      saveDate: '10/03/2027',
      nextFixture: 'vs Club Brugge',
      leagueStandingSub: '#1',
      wageSpend: '£10K',
      balance: '£500K',
      players: [null, 'bad-player', 42, ['nested'], samplePlayer],
      matches: [null, 'bad-match', 99, ['nested'], sampleMatch],
      staff: [null, 'bad-staff', { id: 'st-1', name: 'Coach A', role: 'Assistant Manager' }],
      recruitmentCases: [null, 123, { id: 'rc-1', name: 'Case A' }],
      shortlists: [null, ['bad'], { id: 'sl-1', name: 'Main Shortlist' }],
      hydratedFmSave: ['not-a-plain-object'],
    };

    const migrated = migratePersistedState(corruptedRaw);
    assert.ok(migrated);
    assert.equal(migrated.players.length, 1);
    assert.equal(migrated.players[0].name, samplePlayer.name);
    assert.equal(migrated.matches.length, 1);
    assert.equal(migrated.matches[0].id, sampleMatch.id);
    assert.equal(migrated.staff?.length, 1);
    assert.equal(migrated.recruitmentCases?.length, 1);
    assert.equal(migrated.shortlists?.length, 1);
    assert.equal(migrated.hydratedFmSave, null);
    // Downstream match checks (like useCampaignSummaries) must not throw
    assert.equal(
      migrated.matches.some((m) => m.source === 'CHAT'),
      false,
    );
    assert.ok(
      warnings.some((entry) => String(entry[0]).includes('dropping malformed persisted entries')),
      'expected warnStorage when malformed array entries are dropped',
    );

    // Valid hydratedFmSave object with malformed updatedSquad/updatedMatches drops only bad items
    const hydratedWithCorruptArrays = migratePersistedState({
      ...corruptedRaw,
      players: [null, 'only-bad'],
      matches: [null, 123],
      hydratedFmSave: {
        updatedSquad: [null, 'bad', samplePlayer],
        updatedMatches: [null, ['bad'], sampleMatch],
      },
    });
    assert.ok(hydratedWithCorruptArrays);
    assert.deepEqual(hydratedWithCorruptArrays.players, []);
    assert.deepEqual(hydratedWithCorruptArrays.matches, []);
    assert.equal(hydratedWithCorruptArrays.hydratedFmSave?.updatedSquad.length, 1);
    assert.equal(hydratedWithCorruptArrays.hydratedFmSave?.updatedMatches.length, 1);

    // loadPersistedFmState filters malformed entries from localStorage
    mockLocalStorage.clear();
    mockLocalStorage.setItem(FM27_STORAGE_KEY, JSON.stringify(corruptedRaw));
    const fromLocal = loadPersistedFmState();
    assert.ok(fromLocal);
    assert.equal(fromLocal.players.length, 1);
    assert.equal(fromLocal.matches.length, 1);
    assert.equal(fromLocal.hydratedFmSave, null);

    // loadPersistedFmStateFromIndexedDb filters malformed entries from split IndexedDB records
    const prevIndexedDb = (globalThis as { indexedDB?: unknown }).indexedDB;
    const prevWindow = (globalThis as { window?: unknown }).window;
    const idbStore = new Map<string, unknown>([
      [FM27_STORAGE_KEY, { ...corruptedRaw, hydratedFmSave: null }],
      [FM27_HYDRATED_SAVE_KEY, ['array-hydrated-save']],
    ]);
    const fakeIdb = {
      open: () => {
        const req: Record<string, unknown> = {};
        const db = {
          objectStoreNames: { contains: () => true },
          transaction: () => ({
            oncomplete: null,
            onerror: null,
            onabort: null,
            objectStore: () => ({
              get: (key: string) => {
                const getReq: Record<string, unknown> = { result: idbStore.get(key) };
                queueMicrotask(() => (getReq.onsuccess as (() => void) | null)?.());
                return getReq;
              },
            }),
          }),
          close: () => {},
        };
        queueMicrotask(() => {
          req.result = db;
          (req.onsuccess as (() => void) | null)?.();
        });
        return req;
      },
    };
    (globalThis as { indexedDB?: unknown }).indexedDB = fakeIdb;
    (globalThis as { window?: unknown }).window = {
      localStorage: mockLocalStorage,
      indexedDB: fakeIdb,
    };
    try {
      const fromIdb = await loadPersistedFmStateFromIndexedDb();
      assert.ok(fromIdb);
      assert.equal(fromIdb.players.length, 1);
      assert.equal(fromIdb.matches.length, 1);
      assert.equal(fromIdb.hydratedFmSave, null);
    } finally {
      (globalThis as { indexedDB?: unknown }).indexedDB = prevIndexedDb;
      (globalThis as { window?: unknown }).window = prevWindow;
    }
  } finally {
    console.warn = prevWarn;
  }
});

test('savePersistedFmStateToIndexedDb forces FM27_HYDRATED_SAVE_KEY restore/delete when ref matches and serializes behind active queued writes', async () => {
  const prevIndexedDb = (globalThis as { indexedDB?: unknown }).indexedDB;
  const prevWindow = (globalThis as { window?: unknown }).window;
  const hubStore = new Map<string, unknown>();
  let activeReadWriteTx = 0;
  let maxConcurrentReadWriteTx = 0;
  let holdFirstWrite = true;
  let releaseFirstWrite!: () => void;
  let firstWriteStartedResolve: (() => void) | null = null;
  const firstWriteStarted = new Promise<void>((resolve) => {
    firstWriteStartedResolve = resolve;
  });

  const fakeIdb = {
    open: () => {
      const req: Record<string, unknown> = {};
      const db = {
        objectStoreNames: { contains: () => true },
        transaction: (_storeName: string, mode: string) => {
          const tx: Record<string, unknown> = {
            oncomplete: null,
            onerror: null,
            onabort: null,
            error: null,
          };
          const isWrite = mode === 'readwrite';
          if (isWrite) {
            activeReadWriteTx += 1;
            maxConcurrentReadWriteTx = Math.max(maxConcurrentReadWriteTx, activeReadWriteTx);
          }
          const finishTx = () => {
            if (isWrite) activeReadWriteTx -= 1;
            (tx.oncomplete as (() => void) | null)?.();
          };
          const ops: Array<() => void> = [];
          tx.objectStore = () => ({
            put: (value: unknown, key: string) => {
              ops.push(() => hubStore.set(key, value));
            },
            delete: (key: string) => {
              ops.push(() => hubStore.delete(key));
            },
            get: (key: string) => {
              const getReq: Record<string, unknown> = { result: hubStore.get(key) };
              queueMicrotask(() => (getReq.onsuccess as (() => void) | null)?.());
              return getReq;
            },
          });
          if (isWrite) {
            if (holdFirstWrite) {
              holdFirstWrite = false;
              firstWriteStartedResolve?.();
              releaseFirstWrite = () => {
                for (const op of ops) op();
                finishTx();
              };
            } else {
              queueMicrotask(() => {
                for (const op of ops) op();
                finishTx();
              });
            }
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

  (globalThis as { indexedDB?: unknown }).indexedDB = fakeIdb;
  (globalThis as { window?: unknown }).window = {
    localStorage: mockLocalStorage,
    indexedDB: fakeIdb,
  };

  try {
    const sharedHydrated = {
      updatedSquad: [samplePlayer],
      updatedMatches: [sampleMatch],
    } as never;

    const payloadA: FmHubPersistedState = {
      version: 1,
      schemaVersion: CURRENT_SCHEMA_VERSION,
      lastSyncedAt: '2027-04-01T10:00:00.000Z',
      saveDate: '01/04/2027',
      nextFixture: 'vs Antwerp',
      leagueStandingSub: '#1',
      wageSpend: '£10K',
      balance: '£500K',
      players: [samplePlayer],
      matches: [sampleMatch],
      hydratedFmSave: sharedHydrated,
    };

    const payloadB: FmHubPersistedState = {
      ...payloadA,
      nextFixture: 'vs Genk (rollback)',
    };

    // Start first write (held open) and queue rollback write behind it
    const firstPromise = savePersistedFmStateToIndexedDb(payloadA);
    await firstWriteStarted;
    const secondPromise = savePersistedFmStateToIndexedDb(payloadB);
    releaseFirstWrite?.();
    const [okA, okB] = await Promise.all([firstPromise, secondPromise]);

    assert.equal(okA, true);
    assert.equal(okB, true);
    assert.equal(
      maxConcurrentReadWriteTx,
      1,
      'savePersistedFmStateToIndexedDb must serialize through the write queue without overlapping readwrite transactions',
    );
    assert.equal(
      (hubStore.get(FM27_STORAGE_KEY) as { nextFixture?: string } | undefined)?.nextFixture,
      'vs Genk (rollback)',
    );
    assert.equal(hubStore.get(FM27_HYDRATED_SAVE_KEY), sharedHydrated);

    // Simulate external deletion of FM27_HYDRATED_SAVE_KEY while lastPersistedHydratedRef still matches sharedHydrated
    hubStore.delete(FM27_HYDRATED_SAVE_KEY);
    const restoredOk = await savePersistedFmStateToIndexedDb(payloadB);
    assert.equal(restoredOk, true);
    assert.equal(
      hubStore.get(FM27_HYDRATED_SAVE_KEY),
      sharedHydrated,
      'forceHydratedWrite=true must rewrite FM27_HYDRATED_SAVE_KEY even when lastPersistedHydratedRef matches',
    );

    // When hydratedFmSave is null, forceHydratedWrite=true must delete stale FM27_HYDRATED_SAVE_KEY
    const clearedHydratedOk = await savePersistedFmStateToIndexedDb({
      ...payloadB,
      hydratedFmSave: null,
    });
    assert.equal(clearedHydratedOk, true);
    assert.equal(hubStore.has(FM27_HYDRATED_SAVE_KEY), false);
  } finally {
    (globalThis as { indexedDB?: unknown }).indexedDB = prevIndexedDb;
    (globalThis as { window?: unknown }).window = prevWindow;
  }
});

test('R988: normalizePersistedHydratedSave falls back non-array updatedSquad/updatedMatches and decodedPayload arrays to [] with warnings, and drops invalid decodedPayload as null', () => {
  const prevWarn = console.warn;
  const warnings: unknown[][] = [];
  console.warn = (...args: unknown[]) => {
    warnings.push(args);
  };

  try {
    const baseRaw = {
      version: 1,
      schemaVersion: CURRENT_SCHEMA_VERSION,
      lastSyncedAt: '2027-01-02T10:00:00.000Z',
      saveDate: '02/01/2027',
      nextFixture: 'vs Lommel SK',
      leagueStandingSub: '#2',
      wageSpend: '£10K',
      balance: '£500K',
      players: [samplePlayer],
      matches: [sampleMatch],
    };

    // 1. Non-array updatedSquad / updatedMatches and non-array decodedPayload.players / playedMatches fall back to []
    const withMalformedArrays = migratePersistedState({
      ...baseRaw,
      hydratedFmSave: {
        saveDateLabel: '02/01/2027',
        updatedSquad: { bad: true },
        updatedMatches: 'not-an-array',
        decodedPayload: {
          meta: { clubName: 'KVV Zelzate', managerName: 'Bobby Dean', game: 'FM27', build: '1' },
          players: null,
          playedMatches: 42,
        },
      },
    });
    assert.ok(withMalformedArrays);
    assert.ok(withMalformedArrays.hydratedFmSave);
    assert.deepEqual(withMalformedArrays.hydratedFmSave.updatedSquad, []);
    assert.deepEqual(withMalformedArrays.hydratedFmSave.updatedMatches, []);
    assert.deepEqual(withMalformedArrays.hydratedFmSave.decodedPayload?.players, []);
    assert.deepEqual(withMalformedArrays.hydratedFmSave.decodedPayload?.playedMatches, []);
    assert.ok(
      warnings.some((entry) =>
        String(entry[0]).includes('normalizing malformed hydratedFmSave.updatedSquad'),
      ),
      'expected warnStorage for non-array updatedSquad',
    );
    assert.ok(
      warnings.some((entry) =>
        String(entry[0]).includes('normalizing malformed hydratedFmSave.updatedMatches'),
      ),
      'expected warnStorage for non-array updatedMatches',
    );
    assert.ok(
      warnings.some((entry) =>
        String(entry[0]).includes('normalizing malformed hydratedFmSave.decodedPayload.players'),
      ),
      'expected warnStorage for non-array decodedPayload.players',
    );
    assert.ok(
      warnings.some((entry) =>
        String(entry[0]).includes(
          'normalizing malformed hydratedFmSave.decodedPayload.playedMatches',
        ),
      ),
      'expected warnStorage for non-array decodedPayload.playedMatches',
    );

    // 2. Plain-object decodedPayload with mixed valid + malformed array entries filters out bad items
    const validDecodedPlayer = { uid: 1001, name: 'Sam Peeters', position: 'ST (C)' };
    const validDecodedMatch = { dateDmy: '02/01/2027', opponent: 'RWDM', venue: 'H', result: 'W' };
    const withMixedDecodedItems = migratePersistedState({
      ...baseRaw,
      hydratedFmSave: {
        saveDateLabel: '02/01/2027',
        updatedSquad: [samplePlayer],
        updatedMatches: [sampleMatch],
        decodedPayload: {
          meta: { clubName: 'KVV Zelzate', managerName: 'Bobby Dean', game: 'FM27', build: '1' },
          players: [null, 'corrupt', validDecodedPlayer],
          playedMatches: [123, ['nested'], validDecodedMatch],
        },
      },
    });
    assert.ok(withMixedDecodedItems?.hydratedFmSave?.decodedPayload);
    assert.equal(withMixedDecodedItems.hydratedFmSave.decodedPayload.players.length, 1);
    assert.equal(withMixedDecodedItems.hydratedFmSave.decodedPayload.playedMatches.length, 1);

    // 3. Invalid non-plain-object decodedPayload (null, array, primitive) drops hydratedFmSave as null
    for (const badDecoded of [null, ['bad-array'], 'corrupt-string', 99]) {
      warnings.length = 0;
      const dropped = migratePersistedState({
        ...baseRaw,
        hydratedFmSave: {
          saveDateLabel: '02/01/2027',
          updatedSquad: [samplePlayer],
          updatedMatches: [sampleMatch],
          decodedPayload: badDecoded,
        },
      });
      assert.ok(dropped);
      assert.equal(dropped.hydratedFmSave, null);
      assert.ok(
        warnings.some((entry) =>
          String(entry[0]).includes('dropping malformed hydratedFmSave.decodedPayload'),
        ),
        `expected warnStorage when dropping invalid decodedPayload (${String(badDecoded)})`,
      );
    }

    // 4. Reload path via localStorage safely normalizes corrupt persisted hydratedFmSave
    mockLocalStorage.clear();
    mockLocalStorage.setItem(
      FM27_STORAGE_KEY,
      JSON.stringify({
        ...baseRaw,
        hydratedFmSave: {
          saveDateLabel: '02/01/2027',
          updatedSquad: null,
          updatedMatches: null,
          decodedPayload: {
            meta: { clubName: 'KVV Zelzate', managerName: 'Bobby Dean', game: 'FM27', build: '1' },
            players: 'corrupt',
            playedMatches: {},
          },
        },
      }),
    );
    const loaded = loadPersistedFmState();
    assert.ok(loaded?.hydratedFmSave);
    assert.deepEqual(loaded.hydratedFmSave.updatedSquad, []);
    assert.deepEqual(loaded.hydratedFmSave.updatedMatches, []);
    assert.deepEqual(loaded.hydratedFmSave.decodedPayload?.players, []);
    assert.deepEqual(loaded.hydratedFmSave.decodedPayload?.playedMatches, []);
  } finally {
    console.warn = prevWarn;
  }
});
