import assert from 'node:assert/strict';
import test from 'node:test';
import type { PatchCompatibilitySummary } from '../types/fmSave';
import type { PatchDiagnosticPayload } from './fm27PatchDiagnostics';
import {
  buildMemoryKey,
  FM27_BUILD_MEMORY_STORAGE_KEY,
  getFm27BuildProfile,
  loadFm27BuildMemory,
  MAX_FM27_BUILD_PROFILES,
  recordFm27BuildRun,
  type BuildMemoryStorage,
  type Fm27BuildProfile,
} from './fm27BuildMemory';

function createStorage(): BuildMemoryStorage {
  const values = new Map<string, string>();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      values.set(key, value);
    },
    removeItem: (key) => {
      values.delete(key);
    },
  };
}

function makeCompat(overrides: Partial<PatchCompatibilitySummary> = {}): PatchCompatibilitySummary {
  return {
    detectedBuild: '27.2.0+2506012',
    isFm27: true,
    layoutStatus: 'dynamic',
    layoutBase: '27.1',
    isUntestedBuild: true,
    runtimePatchesApplied: true,
    dynamicBuildRegistered: true,
    sections: [
      { id: 'players', label: 'Squad', status: 'clean', fallbacks: 0 },
      { id: 'tactics_set_piece', label: 'Tactics', status: 'fallback', fallbacks: 2 },
    ],
    summary: '27.2.0+2506012 · dynamic layout (27.1 base) · 1 clean, 1 fallback, 0 unavailable',
    advisory: null,
    ...overrides,
  };
}

function makePayload(
  build = '27.2.0+2506012',
  fmsaveVersion = '0.14.4',
  compat = makeCompat({ detectedBuild: build }),
): PatchDiagnosticPayload {
  return {
    meta: {
      build,
      game: 'FM27',
      fmsaveVersion,
      patchCompatibility: compat,
    },
  };
}

test('build memory records first run, increments repeat runs, and keeps the first-seen date', () => {
  const storage = createStorage();
  const first = recordFm27BuildRun(makePayload(), storage);
  assert.ok(first);
  assert.equal(first.seenCount, 1);
  assert.equal(first.cleanCount, 1);
  assert.equal(first.fallbackCount, 1);
  assert.equal(first.unavailableCount, 0);
  assert.equal(first.sections.tactics_set_piece?.fallbacks, 2);
  const firstSeen = first.firstSeenIso;

  const second = recordFm27BuildRun(makePayload(), storage);
  assert.ok(second);
  assert.equal(second.seenCount, 2);
  assert.equal(second.firstSeenIso, firstSeen);
  assert.ok(second.lastSeenIso >= firstSeen);

  const loaded = getFm27BuildProfile('27.2.0+2506012', '0.14.4', storage);
  assert.ok(loaded);
  assert.equal(loaded.seenCount, 2);
});

test('build memory isolates builds and fmsave versions but can fall back to the same build', () => {
  const storage = createStorage();
  recordFm27BuildRun(makePayload('27.2.0+2506012', '0.14.4'), storage);
  recordFm27BuildRun(makePayload('27.3.0+2507001', '0.14.4'), storage);

  assert.equal(getFm27BuildProfile('27.2.0+2506012', '0.14.4', storage)?.seenCount, 1);
  assert.equal(getFm27BuildProfile('27.2.0+2506012', '0.15.0', storage)?.build, '27.2.0+2506012');
  assert.equal(getFm27BuildProfile('27.4.0+2508001', '0.14.4', storage), null);
  assert.equal(
    loadFm27BuildMemory(storage).profiles[buildMemoryKey('27.3.0+2507001', '0.14.4')]?.build,
    '27.3.0+2507001',
  );
});

test('build memory updates section outcomes while keeping the first-seen date and run count', () => {
  const storage = createStorage();
  const first = recordFm27BuildRun(
    makePayload(
      '27.2.0+2506012',
      '0.14.4',
      makeCompat({
        sections: [{ id: 'tactics_set_piece', label: 'Tactics', status: 'fallback', fallbacks: 2 }],
      }),
    ),
    storage,
  );
  const second = recordFm27BuildRun(
    makePayload(
      '27.2.0+2506012',
      '0.14.4',
      makeCompat({
        sections: [{ id: 'tactics_set_piece', label: 'Tactics', status: 'clean', fallbacks: 0 }],
      }),
    ),
    storage,
  );

  assert.ok(first);
  assert.ok(second);
  assert.equal(second.firstSeenIso, first.firstSeenIso);
  assert.equal(second.seenCount, 2);
  assert.equal(second.fallbackCount, 0);
  assert.equal(second.cleanCount, 1);
  assert.equal(second.sections.tactics_set_piece?.status, 'clean');
  assert.equal(second.sections.tactics_set_piece?.fallbacks, 0);
});

test('build memory ignores corrupt storage and missing diagnostics', () => {
  const storage = createStorage();
  storage.setItem(FM27_BUILD_MEMORY_STORAGE_KEY, 'not json');
  assert.deepEqual(loadFm27BuildMemory(storage).profiles, {});
  assert.equal(recordFm27BuildRun({ meta: {} }, storage), null);
  assert.equal(recordFm27BuildRun(null, storage), null);
});

test('build memory degrades when localStorage rejects writes', () => {
  const storage: BuildMemoryStorage = {
    getItem: () => null,
    setItem: () => {
      throw new Error('QuotaExceededError');
    },
    removeItem: () => {},
  };
  const profile = recordFm27BuildRun(makePayload(), storage);
  assert.ok(profile);
  assert.equal(profile.seenCount, 1);
  assert.equal(getFm27BuildProfile('27.2.0+2506012', '0.14.4', storage), null);
});

test('build memory degrades without a storage target', () => {
  const profile = recordFm27BuildRun(makePayload(), null);
  assert.ok(profile);
  assert.equal(profile.seenCount, 1);
  assert.equal(getFm27BuildProfile('27.2.0+2506012', '0.14.4', null), null);
});

function makeStoredProfile(overrides: Partial<Fm27BuildProfile> = {}): Fm27BuildProfile {
  return {
    build: '27.2.0+2506012',
    fmsaveVersion: '0.14.4',
    layoutStatus: 'dynamic',
    layoutBase: '27.1',
    firstSeenIso: '2026-12-01T10:00:00.000Z',
    lastSeenIso: '2026-12-10T10:00:00.000Z',
    seenCount: 2,
    cleanCount: 1,
    patchedCount: 0,
    fallbackCount: 0,
    unavailableCount: 0,
    sections: {
      players: {
        id: 'players',
        label: 'Squad',
        status: 'clean',
        fallbacks: 0,
        lastSeenIso: '2026-12-10T10:00:00.000Z',
      },
    },
    ...overrides,
  };
}

test('R852: loadFm27BuildMemory rejects array and non-plain-object profiles payloads', () => {
  const storage = createStorage();

  storage.setItem(
    FM27_BUILD_MEMORY_STORAGE_KEY,
    JSON.stringify({
      schema: 'fm27-build-memory/v1',
      profiles: [makeStoredProfile()],
    }),
  );
  assert.deepEqual(loadFm27BuildMemory(storage).profiles, {});
  assert.equal(getFm27BuildProfile('27.2.0+2506012', '0.14.4', storage), null);

  for (const badProfiles of [null, 'profiles', 42, true]) {
    storage.setItem(
      FM27_BUILD_MEMORY_STORAGE_KEY,
      JSON.stringify({
        schema: 'fm27-build-memory/v1',
        profiles: badProfiles,
      }),
    );
    assert.deepEqual(loadFm27BuildMemory(storage).profiles, {});
  }
});

test('R852: loadFm27BuildMemory and getFm27BuildProfile drop null profiles and missing lastSeenIso while preserving valid siblings', () => {
  const storage = createStorage();
  const validKey = buildMemoryKey('27.2.0+2506012', '0.14.4');
  const validProfile = makeStoredProfile();

  storage.setItem(
    FM27_BUILD_MEMORY_STORAGE_KEY,
    JSON.stringify({
      schema: 'fm27-build-memory/v1',
      profiles: {
        [validKey]: validProfile,
        '27.2.0+2506012::0.15.0': null,
        '27.2.0+2506012::0.16.0': {
          ...validProfile,
          fmsaveVersion: '0.16.0',
          lastSeenIso: undefined,
        },
        '27.2.0+2506012::0.17.0': {
          ...validProfile,
          fmsaveVersion: '0.17.0',
          lastSeenIso: 12345,
        },
        '27.3.0+2507001::0.14.4': {
          ...validProfile,
          build: '',
        },
        '27.4.0+2508001::0.14.4': {
          ...validProfile,
          build: '27.4.0+2508001',
          seenCount: -1,
        },
        '27.5.0+2509001::0.14.4': ['not-a-profile'],
      },
    }),
  );

  const loaded = loadFm27BuildMemory(storage);
  assert.deepEqual(Object.keys(loaded.profiles), [validKey]);
  assert.deepEqual(loaded.profiles[validKey], validProfile);

  // Fallback lookup for another fmsaveVersion on the same build does not throw and finds the valid sibling.
  const fallback = getFm27BuildProfile('27.2.0+2506012', '0.19.0', storage);
  assert.deepEqual(fallback, validProfile);
});

test('R852: loadFm27BuildMemory sanitizes malformed sections and strips prototype-pollution keys', () => {
  const storage = createStorage();
  const validKey = buildMemoryKey('27.2.0+2506012', '0.14.4');
  const nonObjectSectionsKey = buildMemoryKey('27.3.0+2507001', '0.14.4');
  const rawJson = `{
    "schema": "fm27-build-memory/v1",
    "profiles": {
      "__proto__": ${JSON.stringify(makeStoredProfile({ build: 'polluted-proto' }))},
      "constructor": ${JSON.stringify(makeStoredProfile({ build: 'polluted-ctor' }))},
      "prototype": ${JSON.stringify(makeStoredProfile({ build: 'polluted-prototype' }))},
      "${validKey}": {
        "build": "27.2.0+2506012",
        "fmsaveVersion": "0.14.4",
        "layoutStatus": "dynamic",
        "layoutBase": "27.1",
        "firstSeenIso": "2026-12-01T10:00:00.000Z",
        "lastSeenIso": "2026-12-10T10:00:00.000Z",
        "seenCount": 3,
        "cleanCount": 1,
        "patchedCount": 0,
        "fallbackCount": 0,
        "unavailableCount": 0,
        "sections": {
          "__proto__": { "id": "__proto__", "label": "Bad", "status": "clean", "fallbacks": 0, "lastSeenIso": "2026-12-10T10:00:00.000Z" },
          "constructor": { "id": "constructor", "label": "Bad", "status": "clean", "fallbacks": 0, "lastSeenIso": "2026-12-10T10:00:00.000Z" },
          "prototype": { "id": "prototype", "label": "Bad", "status": "clean", "fallbacks": 0, "lastSeenIso": "2026-12-10T10:00:00.000Z" },
          "players": { "id": "players", "label": "Squad", "status": "clean", "fallbacks": 0, "lastSeenIso": "2026-12-10T10:00:00.000Z" },
          "nullSection": null,
          "badStatus": { "id": "badStatus", "label": "Broken", "status": "corrupt", "fallbacks": 0, "lastSeenIso": "2026-12-10T10:00:00.000Z" },
          "negativeFallbacks": { "id": "negativeFallbacks", "label": "Neg", "status": "fallback", "fallbacks": -2, "lastSeenIso": "2026-12-10T10:00:00.000Z" },
          "missingLabel": { "id": "missingLabel", "status": "clean", "fallbacks": 0, "lastSeenIso": "2026-12-10T10:00:00.000Z" }
        }
      },
      "${nonObjectSectionsKey}": {
        "build": "27.3.0+2507001",
        "fmsaveVersion": "0.14.4",
        "layoutStatus": "known",
        "layoutBase": null,
        "firstSeenIso": "2026-12-02T10:00:00.000Z",
        "lastSeenIso": "2026-12-11T10:00:00.000Z",
        "seenCount": 1,
        "cleanCount": 0,
        "patchedCount": 0,
        "fallbackCount": 0,
        "unavailableCount": 0,
        "sections": ["not-a-record"]
      }
    }
  }`;

  storage.setItem(FM27_BUILD_MEMORY_STORAGE_KEY, rawJson);
  const loaded = loadFm27BuildMemory(storage);

  assert.deepEqual(Object.keys(loaded.profiles).sort(), [validKey, nonObjectSectionsKey].sort());
  assert.equal(Object.hasOwn(loaded.profiles, '__proto__'), false);
  assert.equal(Object.hasOwn(loaded.profiles, 'constructor'), false);
  assert.equal(Object.hasOwn(loaded.profiles, 'prototype'), false);
  assert.equal(({} as Record<string, unknown>).build, undefined);

  const validSections = loaded.profiles[validKey]?.sections ?? {};
  assert.deepEqual(Object.keys(validSections), ['players']);
  assert.equal(Object.hasOwn(validSections, '__proto__'), false);
  assert.equal(Object.hasOwn(validSections, 'constructor'), false);
  assert.equal(Object.hasOwn(validSections, 'prototype'), false);

  assert.deepEqual(loaded.profiles[nonObjectSectionsKey]?.sections, {});
});

test('R852: getFm27BuildProfile compares malformed and equal lastSeenIso timestamps safely and deterministically', () => {
  const storage = createStorage();
  const build = '27.2.0+2506012';
  const malformedKey = buildMemoryKey(build, '0.14.0');
  const olderValidKey = buildMemoryKey(build, '0.14.4');
  const newerValidKey = buildMemoryKey(build, '0.15.0');

  storage.setItem(
    FM27_BUILD_MEMORY_STORAGE_KEY,
    JSON.stringify({
      schema: 'fm27-build-memory/v1',
      profiles: {
        [malformedKey]: makeStoredProfile({
          build,
          fmsaveVersion: '0.14.0',
          lastSeenIso: 'not-a-valid-date',
        }),
        [olderValidKey]: makeStoredProfile({
          build,
          fmsaveVersion: '0.14.4',
          lastSeenIso: '2026-12-01T10:00:00.000Z',
        }),
        [newerValidKey]: makeStoredProfile({
          build,
          fmsaveVersion: '0.15.0',
          lastSeenIso: '2026-12-15T10:00:00.000Z',
        }),
      },
    }),
  );

  // Valid newest timestamp beats older valid and malformed timestamps without throwing.
  const best = getFm27BuildProfile(build, '0.99.0', storage);
  assert.equal(best?.fmsaveVersion, '0.15.0');

  // Equal timestamps break ties deterministically by key ascending.
  storage.setItem(
    FM27_BUILD_MEMORY_STORAGE_KEY,
    JSON.stringify({
      schema: 'fm27-build-memory/v1',
      profiles: {
        [newerValidKey]: makeStoredProfile({
          build,
          fmsaveVersion: '0.15.0',
          lastSeenIso: '2026-12-15T10:00:00.000Z',
        }),
        [olderValidKey]: makeStoredProfile({
          build,
          fmsaveVersion: '0.14.4',
          lastSeenIso: '2026-12-15T10:00:00.000Z',
        }),
      },
    }),
  );
  const tied = getFm27BuildProfile(build, '0.99.0', storage);
  assert.equal(tied?.fmsaveVersion, '0.14.4');
});

test('R852: recordFm27BuildRun caps stored profiles at MAX_FM27_BUILD_PROFILES by evicting oldest entries with deterministic tie-breaking', () => {
  const storage = createStorage();
  const seededProfiles: Record<string, Fm27BuildProfile> = {};

  // Seed MAX_FM27_BUILD_PROFILES profiles:
  // - Two oldest tied at 2026-01-01T00:00:00.000Z (build-00-a and build-00-b)
  // - Remaining entries strictly newer
  const oldestTieA = buildMemoryKey('27.0.0+0000001', '0.14.4');
  const oldestTieB = buildMemoryKey('27.0.0+0000002', '0.14.4');
  seededProfiles[oldestTieB] = makeStoredProfile({
    build: '27.0.0+0000002',
    fmsaveVersion: '0.14.4',
    lastSeenIso: '2026-01-01T00:00:00.000Z',
  });
  seededProfiles[oldestTieA] = makeStoredProfile({
    build: '27.0.0+0000001',
    fmsaveVersion: '0.14.4',
    lastSeenIso: '2026-01-01T00:00:00.000Z',
  });

  for (let i = 2; i < MAX_FM27_BUILD_PROFILES; i += 1) {
    const build = `27.1.${String(i).padStart(2, '0')}+2500000`;
    const key = buildMemoryKey(build, '0.14.4');
    const day = String(i).padStart(2, '0');
    seededProfiles[key] = makeStoredProfile({
      build,
      fmsaveVersion: '0.14.4',
      lastSeenIso: `2026-02-01T00:${day}:00.000Z`,
    });
  }

  storage.setItem(
    FM27_BUILD_MEMORY_STORAGE_KEY,
    JSON.stringify({
      schema: 'fm27-build-memory/v1',
      profiles: seededProfiles,
    }),
  );

  // Recording one new build exceeds MAX_FM27_BUILD_PROFILES and must evict oldestTieA first (lexicographically smaller key).
  const recorded = recordFm27BuildRun(makePayload('27.9.0+9999999', '0.25.0'), storage);
  assert.ok(recorded);

  const afterFirst = loadFm27BuildMemory(storage);
  assert.equal(Object.keys(afterFirst.profiles).length, MAX_FM27_BUILD_PROFILES);
  assert.equal(Object.hasOwn(afterFirst.profiles, oldestTieA), false);
  assert.equal(Object.hasOwn(afterFirst.profiles, oldestTieB), true);
  assert.equal(
    Object.hasOwn(afterFirst.profiles, buildMemoryKey('27.9.0+9999999', '0.25.0')),
    true,
  );

  // Recording a second new build must evict oldestTieB next.
  recordFm27BuildRun(makePayload('27.9.1+9999999', '0.25.0'), storage);
  const afterSecond = loadFm27BuildMemory(storage);
  assert.equal(Object.keys(afterSecond.profiles).length, MAX_FM27_BUILD_PROFILES);
  assert.equal(Object.hasOwn(afterSecond.profiles, oldestTieB), false);
  assert.equal(
    Object.hasOwn(afterSecond.profiles, buildMemoryKey('27.9.1+9999999', '0.25.0')),
    true,
  );
});

test('R852: recordFm27BuildRun ignores prototype-pollution section IDs', () => {
  const storage = createStorage();
  const profile = recordFm27BuildRun(
    makePayload(
      '27.2.0+2506012',
      '0.25.0',
      makeCompat({
        sections: [
          { id: '__proto__', label: 'Pollute', status: 'clean', fallbacks: 0 },
          { id: 'constructor', label: 'Pollute', status: 'clean', fallbacks: 0 },
          { id: 'players', label: 'Squad', status: 'clean', fallbacks: 0 },
        ],
      }),
    ),
    storage,
  );
  assert.ok(profile);
  assert.deepEqual(Object.keys(profile.sections), ['players']);
  assert.equal(profile.cleanCount, 1);
});
