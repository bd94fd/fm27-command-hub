/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import {
  createComponentTestHarness,
  fireEvent,
  render,
  screen,
  waitFor,
  type ComponentTestHarness,
} from '../test/domTestHarness';
import type { MatchLogEntry, PlayerRecord } from '../types/fm27';
import {
  CHRONICLE_CHAPTERS_CLUB_INDEX,
  CHRONICLE_CHAPTERS_STORE,
  createSaveHistoryPoint,
  listAllChronicleChapters,
  SAVE_CACHE_STORE,
  SNAPSHOT_HISTORY_STORE,
  type ChronicleChapter,
  type SaveHistoryPoint,
} from '../services/saveCache';
import { WorkspaceSessionProvider } from '../context/WorkspaceSessionContext';
import { SaveChroniclePanel } from './SaveChroniclePanel';
import { SeasonRecapAwardsCard } from './SeasonRecapAwardsCard';
import { REPORT_HINTS, ShareReportModal } from './ShareReportModal';
import { initTelemetry, resetTelemetryStateForTests } from '../utils/telemetry';
import { resetUsageSignalStateForTests } from '../utils/usageSignals';

function makePlayer(overrides: Partial<PlayerRecord> = {}): PlayerRecord {
  return {
    id: 'p1',
    uid: 1001,
    number: 9,
    name: 'Brian Brobbey',
    age: 24,
    position: 'STC',
    ability: 4.0,
    potential: 4.5,
    wagePw: 32_000,
    expires: '30/06/2029',
    marketValue: 28_000_000,
    nation: 'Netherlands',
    personality: 'Resolute',
    status: 'Starter',
    ipRole: 'Advanced Forward',
    oopRole: 'Pressing Forward',
    condition: 95,
    morale: 'Superb',
    apps: '30',
    minutes: 2500,
    goals: 24,
    xG: 19.2,
    xGPer90: 0.69,
    assists: 5,
    xA: 3.1,
    xAPer90: 0.11,
    drbPer90: 1.5,
    prPassesPer90: 1.8,
    hdrPct: 62,
    intPer90: 0.2,
    tckPct: 45,
    rating: 7.52,
    notes: '',
    attributes: {},
    ...overrides,
  };
}

function makeMatch(overrides: Partial<MatchLogEntry> = {}): MatchLogEntry {
  return {
    id: 'm1',
    eventNumber: 1,
    date: '15/09/2026',
    opponent: 'NEC',
    venue: 'H',
    competition: 'Eredivisie',
    score: '5-0',
    result: 'W',
    xGFor: 3.2,
    xGAgainst: 0.4,
    possession: 61,
    shotsFor: '20 (9)',
    shotsAgainst: '5 (1)',
    cccFor: 4,
    cccAgainst: 0,
    passCompletion: 87,
    goalTimeline: '',
    potm: 'Brian Brobbey',
    defensiveWatchpoints: '',
    tacticalAudit: '',
    ...overrides,
  };
}

function installInMemoryChronicleDb(
  initialChapters: ChronicleChapter[] = [],
  initialSnapshots: SaveHistoryPoint[] = [],
): () => void {
  const stores = new Map<string, Map<string, unknown>>([
    [SAVE_CACHE_STORE, new Map()],
    [SNAPSHOT_HISTORY_STORE, new Map()],
    [CHRONICLE_CHAPTERS_STORE, new Map()],
  ]);
  for (const ch of initialChapters) {
    stores.get(CHRONICLE_CHAPTERS_STORE)!.set(ch.id, structuredClone(ch));
  }
  for (const snap of initialSnapshots) {
    stores.get(SNAPSHOT_HISTORY_STORE)!.set(snap.cacheKey, structuredClone(snap));
  }

  function makeReq<T>(fn: () => T): IDBRequest<T> {
    const req = {
      result: undefined as unknown as T,
      error: null as DOMException | null,
      onsuccess: null as ((ev: Event) => void) | null,
      onerror: null as ((ev: Event) => void) | null,
    };
    queueMicrotask(() => {
      try {
        req.result = fn();
        req.onsuccess?.({ target: req } as unknown as Event);
      } catch (err) {
        req.error = err as DOMException;
        req.onerror?.({ target: req } as unknown as Event);
      }
    });
    return req as unknown as IDBRequest<T>;
  }

  function makeStore(name: string) {
    const map = stores.get(name)!;
    return {
      indexNames: { contains: () => true },
      createIndex: () => ({}),
      get: (k: string) => makeReq(() => map.get(String(k))),
      getAll: () => makeReq(() => [...map.values()].map((v) => structuredClone(v))),
      put: (val: unknown, key?: string) =>
        makeReq(() => {
          const rec = val as Record<string, unknown>;
          const k = String(key ?? rec.id ?? rec.cacheKey ?? rec.key ?? '');
          map.set(k, structuredClone(val));
          return k;
        }),
      delete: (k: string) =>
        makeReq(() => {
          map.delete(String(k));
          return undefined;
        }),
      clear: () =>
        makeReq(() => {
          map.clear();
          return undefined;
        }),
      index: (idx: string) => ({
        getAll: (query?: string) =>
          makeReq(() => {
            const all = [...map.values()].map((v) => structuredClone(v));
            if (idx === CHRONICLE_CHAPTERS_CLUB_INDEX && typeof query === 'string') {
              return all.filter((v) => (v as ChronicleChapter).clubScope === query);
            }
            return all;
          }),
      }),
    };
  }

  const db = {
    objectStoreNames: { contains: (n: string) => stores.has(n) },
    createObjectStore: (n: string) => {
      if (!stores.has(n)) stores.set(n, new Map());
      return makeStore(n);
    },
    transaction: () => {
      const tx = {
        error: null as DOMException | null,
        oncomplete: null as ((ev: Event) => void) | null,
        onerror: null as ((ev: Event) => void) | null,
        onabort: null as ((ev: Event) => void) | null,
        objectStore: (n: string) => makeStore(n),
      };
      setTimeout(() => tx.oncomplete?.({ target: tx } as unknown as Event), 0);
      return tx;
    },
    close: () => {},
  };

  const prev = (globalThis as Record<string, unknown>).indexedDB;
  (globalThis as Record<string, unknown>).indexedDB = {
    open: () => {
      const req = {
        result: db as unknown as IDBDatabase,
        onupgradeneeded: null as ((ev: Event) => void) | null,
        onsuccess: null as ((ev: Event) => void) | null,
        onerror: null as ((ev: Event) => void) | null,
        onblocked: null as ((ev: Event) => void) | null,
      };
      queueMicrotask(() => req.onsuccess?.({ target: req } as unknown as Event));
      return req;
    },
  };

  return () => {
    if (prev === undefined) delete (globalThis as Record<string, unknown>).indexedDB;
    else (globalThis as Record<string, unknown>).indexedDB = prev;
  };
}

describe('R370 SaveChroniclePanel, SeasonRecapAwardsCard, and ShareReportModal DOM tests', () => {
  let harness: ComponentTestHarness;
  let restoreDb: (() => void) | null = null;
  let origCreateObjectURL: typeof URL.createObjectURL | undefined;
  let origRevokeObjectURL: typeof URL.revokeObjectURL | undefined;

  beforeEach(() => {
    harness = createComponentTestHarness();
    origCreateObjectURL = URL.createObjectURL;
    origRevokeObjectURL = URL.revokeObjectURL;
    URL.createObjectURL = () => 'blob:mock-url';
    URL.revokeObjectURL = () => {};
  });

  afterEach(() => {
    if (origCreateObjectURL) URL.createObjectURL = origCreateObjectURL;
    if (origRevokeObjectURL) URL.revokeObjectURL = origRevokeObjectURL;
    restoreDb?.();
    restoreDb = null;
    harness.cleanup();
  });

  test('SaveChroniclePanel handles empty state, chapter create/edit/delete, and exports', async () => {
    const snap1 = createSaveHistoryPoint({
      saveName: 'ajax_1.fm',
      inGameDate: '01/08/2026',
      clubName: 'Ajax',
      leaguePosition: 5,
      balanceNum: 10_000_000,
      players: [makePlayer({ uid: 1001, name: 'Brian Brobbey', ability: 4.0 })],
    });
    const snap2 = createSaveHistoryPoint({
      saveName: 'ajax_2.fm',
      inGameDate: '18/05/2027',
      clubName: 'Ajax',
      leaguePosition: 1,
      points: 78,
      balanceNum: 24_000_000,
      players: [
        makePlayer({ uid: 1001, name: 'Brian Brobbey', ability: 4.0 }),
        makePlayer({ uid: 1002, name: 'Mika Godts', ability: 4.5 }),
      ],
    });
    restoreDb = installInMemoryChronicleDb([], [snap1, snap2]);

    render(
      <SaveChroniclePanel
        clubName="Ajax"
        saveDate="18/05/2027"
        players={[makePlayer()]}
        matches={[makeMatch()]}
        refreshToken="r1"
      />,
    );

    await waitFor(() => {
      assert.ok(screen.getByText(/Start First Chapter/i));
    });

    fireEvent.click(screen.getByText(/Start First Chapter/i));

    await waitFor(() => {
      assert.ok(screen.getByLabelText('Title'));
    });

    const titleInput = screen.getByLabelText('Title') as HTMLInputElement;
    fireEvent.change(titleInput, { target: { value: 'The Youth Reset' } });
    fireEvent.click(screen.getByText('Save Chapter'));

    await waitFor(() => {
      const heading = screen.getByRole('heading', { level: 3, name: /Chapter Editor/i });
      assert.match(heading.textContent ?? '', /The Youth Reset/);
      assert.ok(screen.getByText(/Mika Godts/));
      assert.ok(screen.getByText('4.5★'));
    });

    // Export buttons work cleanly
    fireEvent.click(screen.getByText('Export Chronicle HTML'));
    fireEvent.click(screen.getByText('Export Markdown'));

    // Delete chapter returns to empty state
    fireEvent.click(screen.getByRole('button', { name: /Delete The Youth Reset/i }));
    await waitFor(() => {
      assert.ok(screen.getByText(/Start First Chapter/i));
    });
  });

  test('SeasonRecapAwardsCard renders Export HTML and Export Markdown buttons', () => {
    render(
      <SeasonRecapAwardsCard
        clubName="Ajax"
        saveDate="18/05/2027"
        players={[makePlayer()]}
        matches={[makeMatch()]}
      />,
    );

    const htmlBtn = screen.getByRole('button', { name: /Export HTML/i });
    const mdBtn = screen.getByRole('button', { name: /Export Markdown/i });
    assert.ok(htmlBtn);
    assert.ok(mdBtn);
    fireEvent.click(htmlBtn);
    fireEvent.click(mdBtn);
  });

  test('ShareReportModal lists Season Recap and Save Chronicle and exports HTML & Markdown', async () => {
    restoreDb = installInMemoryChronicleDb([], []);
    assert.ok(REPORT_HINTS.season_recap.length > 0);
    assert.ok(REPORT_HINTS.save_chronicle.length > 0);

    const toasts: string[] = [];
    render(
      <ShareReportModal
        isOpen
        onClose={() => {}}
        clubName="Ajax"
        saveDate="18/05/2027"
        players={[makePlayer()]}
        staff={[]}
        matches={[makeMatch()]}
        onToast={(msg) => toasts.push(msg)}
      />,
    );

    const recapBtn = screen.getByRole('button', { name: 'Season Recap' });
    fireEvent.click(recapBtn);

    await waitFor(() => {
      assert.ok(screen.getByText(/Export Season Recap HTML/i));
      assert.ok(screen.getByText(/Export Season Recap Markdown/i));
    });

    fireEvent.click(screen.getByText(/Export Season Recap HTML/i));
    fireEvent.click(screen.getByText(/Export Season Recap Markdown/i));

    const chronicleBtn = screen.getByRole('button', { name: 'Save Chronicle' });
    fireEvent.click(chronicleBtn);

    await waitFor(() => {
      assert.ok(screen.getByText(/Export Save Chronicle HTML/i));
      assert.ok(screen.getByText(/Export Save Chronicle Markdown/i));
    });

    fireEvent.click(screen.getByText(/Export Save Chronicle HTML/i));
    fireEvent.click(screen.getByText(/Export Save Chronicle Markdown/i));

    await waitFor(() => {
      assert.ok(toasts.some((t) => /Season Recap HTML saved/i.test(t)));
      assert.ok(toasts.some((t) => /Save Chronicle Markdown saved/i.test(t)));
    });
  });

  test('R424: Demo Mode isolates SaveChroniclePanel and ShareReportModal in memory, never writes IndexedDB, and clears on sessionResetNonce change', async () => {
    const realChapter: ChronicleChapter = {
      id: 'real-idb-ch-1',
      clubScope: 'ajax',
      title: 'Real IndexedDB Chapter',
      kicker: '2026/27',
      pullQuote: 'Real club quote',
      body: 'Real club story',
      startDate: '01/08/2026',
      endDate: '18/05/2027',
      sortOrder: 0,
      createdAt: '2026-08-01T10:00:00.000Z',
      updatedAt: '2027-05-18T10:00:00.000Z',
    };
    restoreDb = installInMemoryChronicleDb([realChapter], []);

    const { rerender } = render(
      <WorkspaceSessionProvider isDemoMode clubKey="club:ajax" sessionResetNonce={1}>
        <SaveChroniclePanel
          clubName="Ajax"
          saveDate="18/05/2027"
          players={[makePlayer()]}
          matches={[makeMatch()]}
          refreshToken="demo-1"
        />
        <ShareReportModal
          isOpen
          onClose={() => {}}
          clubName="Ajax"
          saveDate="18/05/2027"
          players={[makePlayer()]}
          staff={[]}
          matches={[makeMatch()]}
          initialKind="save_chronicle"
        />
      </WorkspaceSessionProvider>,
    );

    // Demo Mode starts empty and never exposes real IndexedDB chapters
    await waitFor(() => {
      assert.ok(screen.getByText(/Start First Chapter/i));
    });
    assert.equal(screen.queryByText('Real IndexedDB Chapter'), null);

    // Create two demo chapters, edit title, reorder, and delete one
    fireEvent.click(screen.getByText(/Start First Chapter/i));
    await waitFor(() => {
      assert.ok(screen.getByLabelText(/^Title$/i));
    });
    const titleInput = screen.getByLabelText(/^Title$/i) as HTMLInputElement;
    fireEvent.change(titleInput, { target: { value: 'Demo First Era' } });
    fireEvent.click(screen.getByRole('button', { name: /Save Chapter/i }));
    await waitFor(() => {
      assert.ok(screen.getByText('Demo First Era'));
    });

    fireEvent.click(screen.getByRole('button', { name: /Add Chapter/i }));
    await waitFor(() => {
      assert.ok(screen.getByText(/2 Chapters/i));
    });
    fireEvent.click(screen.getByRole('button', { name: /Move .* up/i }));

    // Re-open ShareReportModal in same Demo Mode session to confirm it reads in-memory demo chapters
    rerender(
      <WorkspaceSessionProvider isDemoMode clubKey="club:ajax" sessionResetNonce={1}>
        <SaveChroniclePanel
          clubName="Ajax"
          saveDate="18/05/2027"
          players={[makePlayer()]}
          matches={[makeMatch()]}
          refreshToken="demo-1"
        />
        <ShareReportModal
          isOpen
          onClose={() => {}}
          clubName="Ajax"
          saveDate="18/05/2027"
          players={[makePlayer()]}
          staff={[]}
          matches={[makeMatch()]}
          initialKind="save_chronicle"
        />
      </WorkspaceSessionProvider>,
    );

    await waitFor(() => {
      assert.ok(screen.getByText(/2 chapters/i));
    });

    // Delete one demo chapter
    fireEvent.click(screen.getByRole('button', { name: /Delete /i }));
    await waitFor(() => {
      assert.ok(screen.getByText(/1 Chapter/i));
    });

    // IndexedDB must still contain ONLY the untouched real chapter
    const idbChapters = await listAllChronicleChapters();
    assert.deepEqual(
      idbChapters.map((c) => c.id),
      ['real-idb-ch-1'],
    );

    // Changing sessionResetNonce clears Demo Mode chapters cleanly
    rerender(
      <WorkspaceSessionProvider isDemoMode clubKey="club:ajax" sessionResetNonce={2}>
        <SaveChroniclePanel
          clubName="Ajax"
          saveDate="18/05/2027"
          players={[makePlayer()]}
          matches={[makeMatch()]}
          refreshToken="demo-2"
        />
      </WorkspaceSessionProvider>,
    );

    await waitFor(() => {
      assert.ok(screen.getByText(/Start First Chapter/i));
    });
  });

  test('R440: direct HTML and Markdown chronicle exports emit report_exported with report_kind save_chronicle and zero PII', async () => {
    const events: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
    await initTelemetry(
      { posthogKey: 'phc_r440_chronicle' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            events.push({ event, properties });
          },
        }),
      },
    );

    const originalCreateObjectURL = URL.createObjectURL;
    const originalRevokeObjectURL = URL.revokeObjectURL;
    URL.createObjectURL = () => 'blob:chronicle-test';
    URL.revokeObjectURL = () => {};

    const restoreIdb = installInMemoryChronicleDb([], []);
    try {
      render(
        <WorkspaceSessionProvider isDemoMode={false} clubKey="club:ajax" sessionResetNonce={1}>
          <SaveChroniclePanel
            clubName="Ajax"
            saveDate="18/05/2027"
            players={[makePlayer()]}
            matches={[makeMatch()]}
            refreshToken="r440-export"
          />
        </WorkspaceSessionProvider>,
      );

      fireEvent.click(screen.getByRole('button', { name: /Export Chronicle HTML/i }));
      fireEvent.click(screen.getByRole('button', { name: /Export Markdown/i }));

      assert.deepEqual(events, [
        { event: 'report_exported', properties: { report_kind: 'save_chronicle', format: 'html' } },
        {
          event: 'report_exported',
          properties: { report_kind: 'save_chronicle', format: 'markdown' },
        },
      ]);

      const serialized = JSON.stringify(events);
      assert.doesNotMatch(serialized, /Ajax|Brobbey/i);
    } finally {
      restoreIdb();
      URL.createObjectURL = originalCreateObjectURL;
      URL.revokeObjectURL = originalRevokeObjectURL;
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });
});
