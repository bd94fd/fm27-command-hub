/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import {
  createComponentTestHarness,
  render,
  waitFor,
  type ComponentTestHarness,
} from '../test/domTestHarness';
import { WorkspaceSessionProvider } from '../context/WorkspaceSessionContext';
import { createMemoryStorage, type StorageLike } from '../utils/browserStorage';
import { DEMO_SNAPSHOT_HISTORY_STORAGE_KEY } from '../services/snapshotHistoryStorage';
import { createSaveHistoryPoint, type SaveHistoryPoint } from '../services/saveCache';
import { makeComponentPlayer } from '../test/componentFixtures';
import { publishCrossTabUpdate, resetCrossTabSyncForTests } from '../services/crossTabSync';
import { injectLazyModuleFault, resetLazyModuleFaults } from '../utils/lazyModuleCache';
import {
  useRelegatedClubRaids,
  type UseRelegatedClubRaidsOptions,
  type UseRelegatedClubRaidsResult,
} from './useRelegatedClubRaids';

function makeDivisionPair(options?: {
  differentDivisions?: boolean;
}): [SaveHistoryPoint, SaveHistoryPoint] {
  const older = createSaveHistoryPoint({
    saveName: 'season1.fm',
    inGameDate: '2026-05-20',
    clubName: 'KVV Zelzate',
    capturedAt: '2026-05-20T10:00:00Z',
    players: [makeComponentPlayer({ uid: 101, name: 'Joris Peeters' })],
    divisionName: 'Challenger Pro League',
    divisionClubs: [
      { clubUid: 1, clubName: 'KVV Zelzate', position: 5, reputation: 5000 },
      { clubUid: 2, clubName: 'Club B', position: 6, reputation: 4900 },
      { clubUid: 3, clubName: 'Club C', position: 7, reputation: 4800 },
      { clubUid: 4, clubName: 'Club D', position: 8, reputation: 4700 },
      { clubUid: 5, clubName: 'Club E', position: 9, reputation: 4600 },
      { clubUid: 6, clubName: 'Club F', position: 10, reputation: 4500 },
      { clubUid: 7, clubName: 'Club G', position: 11, reputation: 4400 },
      {
        clubUid: 8,
        clubName: 'KMSK Deinze',
        position: 15,
        reputation: 4300,
        weeklyWageBill: 22_000,
        roster: [
          {
            uid: 9001,
            name: 'Noah Van Der Berg',
            position: 'ST',
            positionGroup: 'FWD',
            age: 21,
            wagePw: 1800,
            contractEnd: '2028-06-30',
            marketValue: 250_000,
            abilityStars: 3.5,
            keyAttributes: [{ key: 'finishing', label: 'Finishing', value: 14 }],
          },
        ],
      },
    ],
  });
  const newer = createSaveHistoryPoint({
    saveName: 'season2.fm',
    inGameDate: '2026-08-10',
    clubName: 'KVV Zelzate',
    capturedAt: '2026-08-10T10:00:00Z',
    players: [makeComponentPlayer({ uid: 101, name: 'Joris Peeters' })],
    divisionName: options?.differentDivisions ? 'Jupiler Pro League' : 'Challenger Pro League',
    divisionClubs: [
      { clubUid: 1, clubName: 'KVV Zelzate', position: 3, reputation: 5200 },
      { clubUid: 2, clubName: 'Club B', position: 4, reputation: 4950 },
      { clubUid: 3, clubName: 'Club C', position: 5, reputation: 4800 },
      { clubUid: 4, clubName: 'Club D', position: 6, reputation: 4700 },
      { clubUid: 5, clubName: 'Club E', position: 7, reputation: 4600 },
      { clubUid: 6, clubName: 'Club F', position: 8, reputation: 4500 },
      { clubUid: 7, clubName: 'Club G', position: 9, reputation: 4400 },
      { clubUid: 9, clubName: 'Promoted FC', position: 12, reputation: 4100 },
    ],
  });
  return [older, newer];
}

function HookHarness({
  options,
  onResult,
}: {
  options: UseRelegatedClubRaidsOptions;
  onResult: (result: UseRelegatedClubRaidsResult) => void;
}) {
  const result = useRelegatedClubRaids(options);
  onResult(result);
  return null;
}

describe('useRelegatedClubRaids (R642)', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness();
    resetCrossTabSyncForTests();
  });

  afterEach(() => {
    resetCrossTabSyncForTests();
    harness.cleanup();
  });

  test('stays idle when disabled and loads relegated clubs when enabled with two snapshots', async () => {
    const [older, newer] = makeDivisionPair();
    const storage = createMemoryStorage();
    storage.setItem(`${DEMO_SNAPSHOT_HISTORY_STORAGE_KEY}::0`, JSON.stringify([newer, older]));

    const latestRef: { current: UseRelegatedClubRaidsResult | null } = { current: null };
    const { rerender } = render(
      <WorkspaceSessionProvider
        isDemoMode={true}
        clubKey="club:kvv-zelzate"
        storage={storage}
        sessionResetNonce={0}
      >
        <HookHarness
          options={{ enabled: false, clubName: 'KVV Zelzate' }}
          onResult={(r) => {
            latestRef.current = r;
          }}
        />
      </WorkspaceSessionProvider>,
    );

    assert.equal(latestRef.current?.loading, false);
    assert.equal(latestRef.current?.hasSnapshotPair, false);
    assert.equal(latestRef.current?.relegatedClubsCount, 0);

    rerender(
      <WorkspaceSessionProvider
        isDemoMode={true}
        clubKey="club:kvv-zelzate"
        storage={storage}
        sessionResetNonce={0}
      >
        <HookHarness
          options={{ enabled: true, clubName: 'KVV Zelzate', refreshKey: 'v1' }}
          onResult={(r) => {
            latestRef.current = r;
          }}
        />
      </WorkspaceSessionProvider>,
    );

    await waitFor(() => {
      assert.equal(latestRef.current?.loading, false);
      assert.equal(latestRef.current?.hasSnapshotPair, true);
      assert.equal(latestRef.current?.relegatedClubsCount, 1);
    });
    assert.equal(latestRef.current?.fromDate, '2026-05-20');
    assert.equal(latestRef.current?.toDate, '2026-08-10');
    assert.equal(latestRef.current?.toClubName, 'KVV Zelzate');
    assert.equal(latestRef.current?.report?.relegatedClubs[0]?.clubName, 'KMSK Deinze');
  });

  test('returns empty state when fewer than two snapshots exist or divisions differ', async () => {
    const [older] = makeDivisionPair();
    const storage = createMemoryStorage();
    storage.setItem(`${DEMO_SNAPSHOT_HISTORY_STORAGE_KEY}::0`, JSON.stringify([older]));

    const latestRef: { current: UseRelegatedClubRaidsResult | null } = { current: null };
    const { rerender } = render(
      <WorkspaceSessionProvider
        isDemoMode={true}
        clubKey="club:kvv-zelzate"
        storage={storage}
        sessionResetNonce={0}
      >
        <HookHarness
          options={{ enabled: true, clubName: 'KVV Zelzate', refreshKey: 'single' }}
          onResult={(r) => {
            latestRef.current = r;
          }}
        />
      </WorkspaceSessionProvider>,
    );

    await waitFor(() => {
      assert.equal(latestRef.current?.loading, false);
      assert.equal(latestRef.current?.hasSnapshotPair, false);
      assert.equal(latestRef.current?.relegatedClubsCount, 0);
    });

    const [olderDiff, newerDiff] = makeDivisionPair({ differentDivisions: true });
    storage.setItem(
      `${DEMO_SNAPSHOT_HISTORY_STORAGE_KEY}::0`,
      JSON.stringify([newerDiff, olderDiff]),
    );

    rerender(
      <WorkspaceSessionProvider
        isDemoMode={true}
        clubKey="club:kvv-zelzate"
        storage={storage}
        sessionResetNonce={0}
      >
        <HookHarness
          options={{ enabled: true, clubName: 'KVV Zelzate', refreshKey: 'diff-div' }}
          onResult={(r) => {
            latestRef.current = r;
          }}
        />
      </WorkspaceSessionProvider>,
    );

    await waitFor(() => {
      assert.equal(latestRef.current?.loading, false);
      assert.equal(latestRef.current?.hasSnapshotPair, true);
      assert.equal(latestRef.current?.report?.available, false);
      assert.equal(latestRef.current?.relegatedClubsCount, 0);
    });
  });

  test('fails safely on storage errors and subscribes to cross-tab snapshotHistory updates in non-demo mode', async () => {
    const throwingStorage: StorageLike = {
      getItem: () => {
        throw new Error('storage boom');
      },
      setItem: () => {},
      removeItem: () => {},
    };

    const latestRef: { current: UseRelegatedClubRaidsResult | null } = { current: null };
    const { unmount } = render(
      <WorkspaceSessionProvider
        isDemoMode={false}
        clubKey="club:kvv-zelzate"
        storage={throwingStorage}
        sessionResetNonce={0}
      >
        <HookHarness
          options={{ enabled: true, clubName: '' }}
          onResult={(r) => {
            latestRef.current = r;
          }}
        />
      </WorkspaceSessionProvider>,
    );

    await waitFor(() => {
      assert.equal(latestRef.current?.loading, false);
      assert.equal(latestRef.current?.hasSnapshotPair, false);
      assert.equal(latestRef.current?.relegatedClubsCount, 0);
    });

    // Triggering cross-tab update re-runs load without throwing
    publishCrossTabUpdate('snapshotHistory');
    await waitFor(() => {
      assert.equal(latestRef.current?.loading, false);
    });
    unmount();
  });

  test('R692: non-demo mode reads shared cached full history once and reuses warm cache on club fallback', async () => {
    const { SNAPSHOT_HISTORY_STORE, invalidateSaveHistoryPointsCache } =
      await import('../services/saveCache');
    const [older, newer] = makeDivisionPair();
    const oldestExtra = createSaveHistoryPoint({
      saveName: 'season0.fm',
      inGameDate: '2025-05-20',
      clubName: 'KVV Zelzate',
      capturedAt: '2025-05-20T10:00:00Z',
      players: [makeComponentPlayer({ uid: 101, name: 'Joris Peeters' })],
    });
    const seeded = [newer, older, oldestExtra];

    const originalIndexedDb = (globalThis as { indexedDB?: unknown }).indexedDB;
    let getAllCalls = 0;

    (globalThis as { indexedDB?: unknown }).indexedDB = {
      open: () => {
        const dbObj = {
          objectStoreNames: { contains: (name: string) => name === SNAPSHOT_HISTORY_STORE },
          close: () => {},
          transaction: () => ({
            objectStore: () => ({
              getAll: () => {
                getAllCalls += 1;
                const req: Record<string, unknown> = {
                  result: [...seeded],
                  onsuccess: null as (() => void) | null,
                  onerror: null as (() => void) | null,
                };
                queueMicrotask(() => (req.onsuccess as (() => void) | null)?.());
                return req;
              },
            }),
          }),
        };
        const req: Record<string, unknown> = {
          result: dbObj,
          onsuccess: null as (() => void) | null,
          onerror: null as (() => void) | null,
          onupgradeneeded: null as (() => void) | null,
          onblocked: null as (() => void) | null,
        };
        queueMicrotask(() => (req.onsuccess as (() => void) | null)?.());
        return req;
      },
    };

    try {
      invalidateSaveHistoryPointsCache();
      const latestRef: { current: UseRelegatedClubRaidsResult | null } = { current: null };
      const { rerender, unmount } = render(
        <WorkspaceSessionProvider
          isDemoMode={false}
          clubKey="club:kvv-zelzate"
          sessionResetNonce={0}
        >
          <HookHarness
            options={{ enabled: true, clubName: 'KVV Zelzate', refreshKey: 'cache-1' }}
            onResult={(r) => {
              latestRef.current = r;
            }}
          />
        </WorkspaceSessionProvider>,
      );

      await waitFor(() => {
        assert.equal(latestRef.current?.loading, false);
        assert.equal(latestRef.current?.hasSnapshotPair, true);
        assert.equal(latestRef.current?.relegatedClubsCount, 1);
      });
      assert.equal(
        getAllCalls,
        1,
        'Initial load should populate shared snapshot history cache once',
      );

      // Active club with 0 matching snapshots falls back across clubs using the warm cache (0 extra IDB reads)
      rerender(
        <WorkspaceSessionProvider isDemoMode={false} clubKey="club:other-fc" sessionResetNonce={0}>
          <HookHarness
            options={{ enabled: true, clubName: 'Unmatched Club', refreshKey: 'cache-2' }}
            onResult={(r) => {
              latestRef.current = r;
            }}
          />
        </WorkspaceSessionProvider>,
      );

      await waitFor(() => {
        assert.equal(latestRef.current?.loading, false);
        assert.equal(latestRef.current?.hasSnapshotPair, true);
        assert.equal(latestRef.current?.relegatedClubsCount, 1);
      });
      assert.equal(getAllCalls, 1, 'Warm cache fallback across clubs must reuse cached history');
      unmount();
    } finally {
      invalidateSaveHistoryPointsCache();
      if (originalIndexedDb === undefined) {
        delete (globalThis as { indexedDB?: unknown }).indexedDB;
      } else {
        (globalThis as { indexedDB?: unknown }).indexedDB = originalIndexedDb;
      }
    }
  });

  test('R692: resolves interleaved multi-career history, 4-point timelines, and older save re-imports accurately', async () => {
    const [older, newer] = makeDivisionPair();
    const arsenalAug: SaveHistoryPoint = {
      ...older,
      cacheKey: 'arsenal-aug',
      clubName: 'Arsenal',
      inGameDate: '01/08/2026',
      capturedAt: '2026-08-01T10:00:00.000Z',
    };
    const barcaAug: SaveHistoryPoint = {
      ...older,
      cacheKey: 'barca-aug',
      clubName: 'Barcelona',
      inGameDate: '15/08/2026',
      capturedAt: '2026-08-20T10:00:00.000Z',
    };
    const arsenalSep: SaveHistoryPoint = {
      ...newer,
      cacheKey: 'arsenal-sep',
      clubName: 'Arsenal',
      inGameDate: '01/09/2026',
      capturedAt: '2026-09-01T10:00:00.000Z',
    };
    const arsenalOct: SaveHistoryPoint = {
      ...newer,
      cacheKey: 'arsenal-oct',
      clubName: 'Arsenal',
      inGameDate: '01/10/2026',
      capturedAt: '2026-10-01T10:00:00.000Z',
    };
    const arsenalNov: SaveHistoryPoint = {
      ...newer,
      cacheKey: 'arsenal-nov',
      clubName: 'Arsenal',
      inGameDate: '01/11/2026',
      capturedAt: '2026-11-01T10:00:00.000Z',
    };

    const storage = createMemoryStorage();
    const key = `${DEMO_SNAPSHOT_HISTORY_STORAGE_KEY}::0`;
    const latestRef: { current: UseRelegatedClubRaidsResult | null } = { current: null };

    // 1. Interleaved multi-career history: Arsenal Sep, Barcelona Aug, Arsenal Aug
    storage.setItem(key, JSON.stringify([arsenalSep, barcaAug, arsenalAug]));
    const { rerender, unmount } = render(
      <WorkspaceSessionProvider
        isDemoMode={true}
        clubKey="club:arsenal"
        storage={storage}
        sessionResetNonce={0}
      >
        <HookHarness
          options={{ enabled: true, clubName: 'Arsenal', refreshKey: 'interleaved' }}
          onResult={(r) => {
            latestRef.current = r;
          }}
        />
      </WorkspaceSessionProvider>,
    );

    await waitFor(() => {
      assert.equal(latestRef.current?.loading, false);
      assert.equal(latestRef.current?.hasSnapshotPair, true);
      assert.equal(latestRef.current?.fromDate, '01/08/2026');
      assert.equal(latestRef.current?.toDate, '01/09/2026');
      assert.equal(latestRef.current?.toClubName, 'Arsenal');
    });

    // 2. Four-point single-career timeline picks newest chronological pair (Oct -> Nov)
    storage.setItem(key, JSON.stringify([arsenalNov, arsenalOct, arsenalSep, arsenalAug]));
    rerender(
      <WorkspaceSessionProvider
        isDemoMode={true}
        clubKey="club:arsenal"
        storage={storage}
        sessionResetNonce={0}
      >
        <HookHarness
          options={{ enabled: true, clubName: 'Arsenal', refreshKey: 'four-point' }}
          onResult={(r) => {
            latestRef.current = r;
          }}
        />
      </WorkspaceSessionProvider>,
    );
    await waitFor(() => {
      assert.equal(latestRef.current?.loading, false);
      assert.equal(latestRef.current?.fromDate, '01/10/2026');
      assert.equal(latestRef.current?.toDate, '01/11/2026');
    });

    // 3. Re-imported older save (01/08/2026 captured AFTER 01/10/2026) pairs 01/09/2026 with 01/10/2026
    const reimportedAug: SaveHistoryPoint = {
      ...arsenalAug,
      cacheKey: 'arsenal-aug-reimport',
      capturedAt: '2026-10-05T10:00:00.000Z',
    };
    storage.setItem(key, JSON.stringify([reimportedAug, arsenalOct, arsenalSep]));
    rerender(
      <WorkspaceSessionProvider
        isDemoMode={true}
        clubKey="club:arsenal"
        storage={storage}
        sessionResetNonce={0}
      >
        <HookHarness
          options={{ enabled: true, clubName: 'Arsenal', refreshKey: 'reimport' }}
          onResult={(r) => {
            latestRef.current = r;
          }}
        />
      </WorkspaceSessionProvider>,
    );
    await waitFor(() => {
      assert.equal(latestRef.current?.loading, false);
      assert.equal(latestRef.current?.fromDate, '01/09/2026');
      assert.equal(latestRef.current?.toDate, '01/10/2026');
    });
    unmount();
  });

  test('R888: catches crossTabSync dynamic import rejection silently without breaking raid loads', async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => {
      unhandled.push(reason);
    };
    process.on('unhandledRejection', onUnhandled);
    const storage = createMemoryStorage();
    const latestRef: { current: UseRelegatedClubRaidsResult | null } = { current: null };

    try {
      injectLazyModuleFault({
        kind: 'module',
        key: 'useRelegatedClubRaids:crossTabSync',
        error: new Error('Offline crossTabSync chunk failure'),
        times: 1,
      });

      const { unmount } = render(
        <WorkspaceSessionProvider
          isDemoMode={false}
          clubKey="club:kvv-zelzate"
          storage={storage}
          sessionResetNonce={0}
        >
          <HookHarness
            options={{ enabled: true, clubName: 'KVV Zelzate', refreshKey: 'r888-fault' }}
            onResult={(r) => {
              latestRef.current = r;
            }}
          />
        </WorkspaceSessionProvider>,
      );

      await waitFor(() => {
        assert.equal(latestRef.current?.loading, false);
      });
      await harness.flushMicrotasks(10);
      assert.deepEqual(unhandled, []);
      unmount();
    } finally {
      process.off('unhandledRejection', onUnhandled);
      resetLazyModuleFaults();
    }
  });
});
