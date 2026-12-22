import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildLocalCacheStatusSummary,
  formatCacheBytes,
  formatStorageProtectionLabel,
  readLocalCacheDiagnostics,
} from './mobileNavHelpers';

test('formatCacheBytes formats bytes, KB, MB, GB, and handles invalid inputs safely', () => {
  assert.equal(formatCacheBytes(null), '—');
  assert.equal(formatCacheBytes(undefined), '—');
  assert.equal(formatCacheBytes(-5), '—');
  assert.equal(formatCacheBytes(Number.NaN), '—');
  assert.equal(formatCacheBytes(0), '0 B');
  assert.equal(formatCacheBytes(512), '512 B');
  assert.equal(formatCacheBytes(2048), '2.0 KB');
  assert.equal(formatCacheBytes(250 * 1024), '250 KB');
  assert.equal(formatCacheBytes(4.5 * 1024 * 1024), '4.5 MB');
  assert.equal(formatCacheBytes(18 * 1024 * 1024), '18 MB');
  assert.equal(formatCacheBytes(1.5 * 1024 * 1024 * 1024), '1.50 GB');
});

test('buildLocalCacheStatusSummary respects Awaiting .fm Save empty state (zero fake data)', () => {
  const emptySummary = buildLocalCacheStatusSummary({
    hasLoadedSave: false,
    clubName: 'FM27 Command Hub',
    saveDate: '--',
    playersCount: 0,
    matchesCount: 0,
    staffCount: 0,
    isOnline: true,
    isRestoredFromMemory: false,
    cacheStats: {
      cachedSavesCount: 0,
      cachedBriefingsCount: 0,
      snapshotPointsCount: 0,
      indexedDbAvailable: true,
    },
    storageUsageBytes: null,
    storageQuotaBytes: null,
  });

  assert.equal(emptySummary.headline, 'Awaiting .fm Save');
  assert.equal(emptySummary.hasLocalData, false);
  assert.equal(emptySummary.savesLabel, '0 cached .fm saves');
  assert.equal(emptySummary.compactSummary, '0 saves · On device');
  assert.equal(emptySummary.snapshotsLabel, '0 journey snapshots');
  assert.match(emptySummary.subline, /on this device/i);
  assert.doesNotMatch(emptySummary.subline, /\bphone\b/i);
  assert.match(emptySummary.offlineNote, /cached for offline use/i);
  assert.doesNotMatch(emptySummary.offlineNote, /\bphone\b/i);

  const emptyOffline = buildLocalCacheStatusSummary({
    hasLoadedSave: false,
    clubName: 'FM27 Command Hub',
    saveDate: '--',
    playersCount: 0,
    matchesCount: 0,
    staffCount: 0,
    isOnline: false,
    isRestoredFromMemory: false,
    cacheStats: {
      cachedSavesCount: 0,
      cachedBriefingsCount: 0,
      snapshotPointsCount: 0,
      indexedDbAvailable: true,
    },
    storageUsageBytes: null,
    storageQuotaBytes: null,
  });
  assert.match(emptyOffline.offlineNote, /on this device/i);
  assert.doesNotMatch(emptyOffline.offlineNote, /\bphone\b/i);
});

test('buildLocalCacheStatusSummary reports loaded club, cache counts, and offline guidance', () => {
  const loadedOffline = buildLocalCacheStatusSummary({
    hasLoadedSave: true,
    clubName: 'KVV Zelzate',
    saveDate: '14/02/2027',
    playersCount: 28,
    matchesCount: 24,
    staffCount: 11,
    isOnline: false,
    isRestoredFromMemory: true,
    cacheStats: {
      cachedSavesCount: 1,
      cachedBriefingsCount: 2,
      snapshotPointsCount: 5,
      indexedDbAvailable: true,
    },
    storageUsageBytes: 12 * 1024 * 1024,
    storageQuotaBytes: 2 * 1024 * 1024 * 1024,
  });

  assert.equal(loadedOffline.headline, 'KVV Zelzate · 14/02/2027');
  assert.equal(loadedOffline.hasLocalData, true);
  assert.equal(loadedOffline.savesLabel, '1 cached .fm save');
  assert.equal(loadedOffline.compactSummary, '1 save · 12 MB');
  assert.equal(loadedOffline.snapshotsLabel, '5 journey snapshots');
  assert.equal(loadedOffline.storageLabel, '12 MB used of 2.00 GB');
  assert.equal(loadedOffline.storagePersistence, 'unsupported');
  assert.equal(loadedOffline.storageProtectionLabel, 'Browser-managed storage');
  assert.match(loadedOffline.subline, /28 players · 24 matches · 11 staff/);
  assert.match(loadedOffline.offlineNote, /from this device/i);
  assert.doesNotMatch(loadedOffline.offlineNote, /\bphone\b/i);

  const loadedOnline = buildLocalCacheStatusSummary({
    hasLoadedSave: true,
    clubName: 'KVV Zelzate',
    saveDate: '14/02/2027',
    playersCount: 28,
    matchesCount: 24,
    staffCount: 11,
    isOnline: true,
    isRestoredFromMemory: false,
    cacheStats: {
      cachedSavesCount: 1,
      cachedBriefingsCount: 2,
      snapshotPointsCount: 5,
      indexedDbAvailable: true,
    },
    storageUsageBytes: null,
    storageQuotaBytes: null,
  });
  assert.match(loadedOnline.offlineNote, /on this device/i);
  assert.doesNotMatch(loadedOnline.offlineNote, /\bphone\b/i);
});

test('R263: buildLocalCacheStatusSummary and readLocalCacheDiagnostics report storage persistence status', async () => {
  assert.equal(formatStorageProtectionLabel('persisted'), 'Protected from browser cleanup');
  assert.equal(formatStorageProtectionLabel('best-effort'), 'Standard browser storage');
  assert.equal(formatStorageProtectionLabel('unsupported'), 'Browser-managed storage');

  const persistedSummary = buildLocalCacheStatusSummary({
    hasLoadedSave: true,
    clubName: 'KVV Zelzate',
    saveDate: '14/02/2027',
    playersCount: 25,
    matchesCount: 18,
    staffCount: 8,
    isOnline: true,
    isRestoredFromMemory: false,
    cacheStats: {
      cachedSavesCount: 1,
      cachedBriefingsCount: 0,
      snapshotPointsCount: 2,
      indexedDbAvailable: true,
    },
    storageUsageBytes: 1024 * 1024,
    storageQuotaBytes: 100 * 1024 * 1024,
    storagePersistence: 'persisted',
  });
  assert.equal(persistedSummary.storagePersistence, 'persisted');
  assert.equal(persistedSummary.storageProtectionLabel, 'Protected from browser cleanup');

  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  try {
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: {
        storage: {
          estimate: async () => ({ usage: 4096, quota: 1048576 }),
          persisted: async () => true,
        },
      },
    });
    const persistedDiag = await readLocalCacheDiagnostics();
    assert.equal(persistedDiag.storageUsageBytes, 4096);
    assert.equal(persistedDiag.storageQuotaBytes, 1048576);
    assert.equal(persistedDiag.storagePersistence, 'persisted');

    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: {
        storage: {
          estimate: async () => ({ usage: 2048, quota: 1048576 }),
          persisted: async () => false,
        },
      },
    });
    const bestEffortDiag = await readLocalCacheDiagnostics();
    assert.equal(bestEffortDiag.storagePersistence, 'best-effort');

    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: {},
    });
    const unsupportedDiag = await readLocalCacheDiagnostics();
    assert.equal(unsupportedDiag.storageUsageBytes, null);
    assert.equal(unsupportedDiag.storageQuotaBytes, null);
    assert.equal(unsupportedDiag.storagePersistence, 'unsupported');
  } finally {
    if (originalNavigator) {
      Object.defineProperty(globalThis, 'navigator', originalNavigator);
    } else {
      Reflect.deleteProperty(globalThis, 'navigator');
    }
  }
});
