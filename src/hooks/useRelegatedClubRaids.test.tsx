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

  test('R671: non-demo mode uses bounded reverse cursor (zero getAll) and falls back across clubs when active club has < 2 snapshots', async () => {
    const {
      SNAPSHOT_HISTORY_STORE,
      SNAPSHOT_HISTORY_CAPTURED_AT_INDEX,
      invalidateSaveHistoryPointsCache,
    } = await import('../services/saveCache');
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
    let cursorOpens = 0;
    let cursorSteps = 0;

    (globalThis as { indexedDB?: unknown }).indexedDB = {
      open: () => {
        const dbObj = {
          objectStoreNames: { contains: (name: string) => name === SNAPSHOT_HISTORY_STORE },
          close: () => {},
          transaction: () => ({
            objectStore: () => ({
              indexNames: {
                contains: (idxName: string) => idxName === SNAPSHOT_HISTORY_CAPTURED_AT_INDEX,
              },
              index: () => ({
                openCursor: (_range: unknown, direction?: string) => {
                  cursorOpens += 1;
                  const sorted = [...seeded].sort((a, b) =>
                    direction === 'prev'
                      ? b.capturedAt.localeCompare(a.capturedAt)
                      : a.capturedAt.localeCompare(b.capturedAt),
                  );
                  let i = 0;
                  const req: Record<string, unknown> = {
                    result: null,
                    onsuccess: null as (() => void) | null,
                    onerror: null as (() => void) | null,
                  };
                  const step = () => {
                    if (i < sorted.length) {
                      cursorSteps += 1;
                      const value = sorted[i++];
                      req.result = { value, continue: () => queueMicrotask(step) };
                    } else {
                      req.result = null;
                    }
                    (req.onsuccess as (() => void) | null)?.();
                  };
                  queueMicrotask(step);
                  return req;
                },
              }),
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
            options={{ enabled: true, clubName: 'KVV Zelzate', refreshKey: 'cursor-1' }}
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
      assert.equal(getAllCalls, 0, 'useRelegatedClubRaids must not call getAll()');
      assert.equal(cursorOpens, 1);
      assert.equal(cursorSteps, 2, 'Reverse cursor must stop after reading 2 matching snapshots');

      // Active club with 0 matching snapshots falls back to latest 2 across all clubs
      rerender(
        <WorkspaceSessionProvider isDemoMode={false} clubKey="club:other-fc" sessionResetNonce={0}>
          <HookHarness
            options={{ enabled: true, clubName: 'Unmatched Club', refreshKey: 'cursor-2' }}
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
      assert.equal(getAllCalls, 0, 'Fallback across clubs must still avoid getAll()');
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
});
