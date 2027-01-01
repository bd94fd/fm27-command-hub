/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { useState } from 'react';
import {
  act,
  createComponentTestHarness,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
  type ComponentTestHarness,
} from '../test/domTestHarness';
import { activateAndAssertFocusPreserved } from '../test/focusPreservation';
import type { MatchLogEntry, PlayerRecord } from '../types/fm27';
import {
  CHRONICLE_CHAPTERS_CLUB_INDEX,
  CHRONICLE_CHAPTERS_STORE,
  createSaveHistoryPoint,
  listAllChronicleChapters,
  putChronicleChapter,
  SAVE_CACHE_STORE,
  SNAPSHOT_HISTORY_STORE,
  type ChronicleChapter,
  type SaveHistoryPoint,
} from '../services/saveCache';
import { WorkspaceSessionProvider } from '../context/WorkspaceSessionContext';
import { injectLazyModuleFault, resetLazyModuleFaults } from '../utils/lazyModuleCache';
import { SaveChroniclePanel } from './SaveChroniclePanel';
import { SeasonRecapAwardsCard } from './SeasonRecapAwardsCard';
import {
  BEST_XI_MIN_PILL_GAP_PX,
  BestXiPitchCard,
  computeBestXiPitchNodePosition,
  computeBestXiPitchPillLayouts,
  groupBestXiSlotsByLine,
  truncateBestXiPillName,
} from './BestXiPitchCard';
import { FORMATION_SLOT_COORDS } from '../utils/formationCoords';
import { compareBestXiFormations, selectBestXiLineup } from '../utils/bestXiPitch';
import { REPORT_HINTS, ShareReportModal } from './ShareReportModal';
import { initTelemetry, resetTelemetryStateForTests } from '../utils/telemetry';
import { resetUsageSignalStateForTests } from '../utils/usageSignals';
import {
  __resetFeedbackBusForTests,
  subscribeFeedback,
  type FeedbackMessage,
} from '../utils/feedbackBus';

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
  options: { failPut?: () => boolean; failDelete?: () => boolean } = {},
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

  function makeStore(
    name: string,
    tx?: {
      error: DOMException | null;
      failed?: boolean;
      onerror: ((ev: Event) => void) | null;
    },
  ) {
    const map = stores.get(name)!;
    return {
      indexNames: { contains: () => true },
      createIndex: () => ({}),
      get: (k: string) => makeReq(() => map.get(String(k))),
      getAll: () => makeReq(() => [...map.values()].map((v) => structuredClone(v))),
      put: (val: unknown, key?: string) =>
        makeReq(() => {
          if (options.failPut?.()) {
            const err = new DOMException('Simulated write failure', 'QuotaExceededError');
            if (tx) {
              tx.error = err;
              tx.failed = true;
            }
            throw err;
          }
          const rec = val as Record<string, unknown>;
          const k = String(key ?? rec.id ?? rec.cacheKey ?? rec.key ?? '');
          map.set(k, structuredClone(val));
          return k;
        }),
      delete: (k: string) =>
        makeReq(() => {
          if (options.failDelete?.()) {
            const err = new DOMException('Simulated delete failure', 'UnknownError');
            if (tx) {
              tx.error = err;
              tx.failed = true;
            }
            throw err;
          }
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
        failed: false,
        oncomplete: null as ((ev: Event) => void) | null,
        onerror: null as ((ev: Event) => void) | null,
        onabort: null as ((ev: Event) => void) | null,
        objectStore: (n: string) => makeStore(n, tx),
      };
      setTimeout(() => {
        if (tx.failed) {
          tx.onerror?.({ target: tx } as unknown as Event);
        } else {
          tx.oncomplete?.({ target: tx } as unknown as Event);
        }
      }, 0);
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
      const htmlBtn = screen.getByRole('button', {
        name: /Export Season Recap HTML/i,
      }) as HTMLButtonElement;
      const mdBtn = screen.getByRole('button', {
        name: /Export Season Recap Markdown/i,
      }) as HTMLButtonElement;
      assert.equal(htmlBtn.disabled, false);
      assert.equal(mdBtn.disabled, false);
    });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Export Season Recap HTML/i }));
      await harness.flushMicrotasks(8);
    });
    await waitFor(() => {
      assert.ok(toasts.some((t) => /Season Recap HTML saved/i.test(t)));
      assert.equal(
        (screen.getByRole('button', { name: /Export Season Recap HTML/i }) as HTMLButtonElement)
          .disabled,
        false,
      );
    });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Export Season Recap Markdown/i }));
      await harness.flushMicrotasks(8);
    });
    await waitFor(() => {
      assert.ok(toasts.some((t) => /Season Recap Markdown saved/i.test(t)));
      assert.equal(
        (screen.getByRole('button', { name: /Export Season Recap Markdown/i }) as HTMLButtonElement)
          .disabled,
        false,
      );
    });

    const chronicleBtn = screen.getByRole('button', { name: 'Save Chronicle' });
    fireEvent.click(chronicleBtn);

    await waitFor(() => {
      const htmlBtn = screen.getByRole('button', {
        name: /Export Save Chronicle HTML/i,
      }) as HTMLButtonElement;
      const mdBtn = screen.getByRole('button', {
        name: /Export Save Chronicle Markdown/i,
      }) as HTMLButtonElement;
      assert.equal(htmlBtn.disabled, false);
      assert.equal(mdBtn.disabled, false);
    });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Export Save Chronicle HTML/i }));
      await harness.flushMicrotasks(8);
    });
    await waitFor(() => {
      assert.ok(toasts.some((t) => /Save Chronicle HTML saved/i.test(t)));
      assert.equal(
        (screen.getByRole('button', { name: /Export Save Chronicle HTML/i }) as HTMLButtonElement)
          .disabled,
        false,
      );
    });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Export Save Chronicle Markdown/i }));
      await harness.flushMicrotasks(8);
    });
    await waitFor(() => {
      assert.ok(toasts.some((t) => /Save Chronicle Markdown saved/i.test(t)));
      assert.equal(
        (
          screen.getByRole('button', {
            name: /Export Save Chronicle Markdown/i,
          }) as HTMLButtonElement
        ).disabled,
        false,
      );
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

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /Export Chronicle HTML/i }));
        await harness.flushMicrotasks(8);
      });
      await waitFor(() => {
        assert.equal(events.length, 1);
      });
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /Export Markdown/i }));
        await harness.flushMicrotasks(8);
      });
      await waitFor(() => {
        assert.equal(events.length, 2);
      });

      assert.deepEqual(events, [
        {
          event: 'report_exported',
          properties: {
            app_version: '1.0.0',
            report_kind: 'save_chronicle',
            format: 'html',
            chronicle_scope: 'club',
          },
        },
        {
          event: 'report_exported',
          properties: {
            app_version: '1.0.0',
            report_kind: 'save_chronicle',
            format: 'markdown',
            chronicle_scope: 'club',
          },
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

  test('R454: filters snapshots to active club outside Demo Mode and uses plain Football Manager copy', async () => {
    const otherClubSnap1 = createSaveHistoryPoint({
      saveName: 'other_1.fm',
      inGameDate: '01/08/2025',
      clubName: 'Feyenoord',
      leaguePosition: 2,
      balanceNum: 8_000_000,
      players: [makePlayer({ uid: 2001, name: 'Other Player' })],
    });
    const otherClubSnap2 = createSaveHistoryPoint({
      saveName: 'other_2.fm',
      inGameDate: '15/01/2026',
      clubName: 'Feyenoord',
      leaguePosition: 1,
      balanceNum: 12_000_000,
      players: [makePlayer({ uid: 2001, name: 'Other Player' })],
    });
    const ajaxSnap1 = createSaveHistoryPoint({
      saveName: 'ajax_1.fm',
      inGameDate: '01/08/2026',
      clubName: 'Ajax',
      leaguePosition: 5,
      balanceNum: 10_000_000,
      players: [makePlayer({ uid: 1001, name: 'Brian Brobbey' })],
    });
    const ajaxSnap2 = createSaveHistoryPoint({
      saveName: 'ajax_2.fm',
      inGameDate: '18/05/2027',
      clubName: 'Ajax',
      leaguePosition: 1,
      points: 78,
      balanceNum: 24_000_000,
      players: [
        makePlayer({ uid: 1001, name: 'Brian Brobbey' }),
        makePlayer({ uid: 1002, name: 'Mika Godts', ability: 4.5 }),
      ],
    });
    restoreDb = installInMemoryChronicleDb(
      [],
      [otherClubSnap1, otherClubSnap2, ajaxSnap1, ajaxSnap2],
    );

    render(
      <WorkspaceSessionProvider isDemoMode={false} clubKey="club:ajax" sessionResetNonce={1}>
        <SaveChroniclePanel
          clubName="Ajax"
          saveDate="18/05/2027"
          players={[makePlayer()]}
          matches={[makeMatch()]}
          refreshToken="r454-club-scope"
        />
      </WorkspaceSessionProvider>,
    );

    await waitFor(() => {
      assert.ok(screen.getByText(/2 saved checkpoints/i));
    });
    const emptyText = document.body.textContent ?? '';
    assert.doesNotMatch(emptyText, /4 saved checkpoints/i);
    assert.doesNotMatch(emptyText, /cached snapshots/i);
    assert.doesNotMatch(emptyText, /auto-enrich/i);

    // Default start date should come from Ajax's earliest snapshot (01/08/2026), not Feyenoord's (01/08/2025)
    fireEvent.click(screen.getByText(/Start First Chapter/i));
    await waitFor(() => {
      const startInput = screen.getByLabelText('Start Date') as HTMLInputElement;
      assert.equal(startInput.value, '01/08/2026');
    });

    assert.ok(screen.getByRole('heading', { level: 3, name: 'Save Milestones' }));
    const snapshotLabel = screen.getByText('Saved Snapshot · 2027-05-18');
    assert.ok(snapshotLabel);
    assert.match(snapshotLabel.className, /\btabular-nums\b/);
    assert.ok(screen.getByText('2026-08-01 to 2027-05-18'));
    const editorText = document.body.textContent ?? '';
    assert.doesNotMatch(editorText, /Auto-Enriched/i);
    assert.doesNotMatch(editorText, /Cached Snapshot/i);
  });

  test('R454: flushes unsaved edits before reordering chapters and aborts reorder if persistence fails', async () => {
    const ch1: ChronicleChapter = {
      id: 'ch-1',
      clubScope: 'ajax',
      title: 'Chapter One',
      kicker: '2026/27',
      pullQuote: '',
      body: 'Initial body',
      startDate: '01/08/2026',
      endDate: '31/12/2026',
      sortOrder: 0,
      createdAt: '2026-08-01T10:00:00.000Z',
      updatedAt: '2026-08-01T10:00:00.000Z',
    };
    const ch2: ChronicleChapter = {
      id: 'ch-2',
      clubScope: 'ajax',
      title: 'Chapter Two',
      kicker: '2027/28',
      pullQuote: '',
      body: 'Second body',
      startDate: '01/01/2027',
      endDate: '18/05/2027',
      sortOrder: 1,
      createdAt: '2027-01-01T10:00:00.000Z',
      updatedAt: '2027-01-01T10:00:00.000Z',
    };

    let shouldFailPut = false;
    restoreDb = installInMemoryChronicleDb([ch1, ch2], [], {
      failPut: () => shouldFailPut,
    });

    render(
      <WorkspaceSessionProvider isDemoMode={false} clubKey="club:ajax" sessionResetNonce={1}>
        <SaveChroniclePanel
          clubName="Ajax"
          saveDate="18/05/2027"
          players={[makePlayer()]}
          matches={[makeMatch()]}
          refreshToken="r454-reorder"
        />
      </WorkspaceSessionProvider>,
    );

    await waitFor(() => {
      assert.equal((screen.getByLabelText('Title') as HTMLInputElement).value, 'Chapter One');
    });

    // Edit title without saving or blurring, then move Chapter One down
    const titleInput = screen.getByLabelText('Title') as HTMLInputElement;
    fireEvent.change(titleInput, { target: { value: 'Chapter One — Edited' } });
    fireEvent.click(screen.getByRole('button', { name: /Move Chapter One — Edited down/i }));

    await waitFor(async () => {
      const stored = await listAllChronicleChapters();
      const sorted = [...stored].sort((a, b) => a.sortOrder - b.sortOrder);
      assert.deepEqual(
        sorted.map((c) => c.title),
        ['Chapter Two', 'Chapter One — Edited'],
      );
      assert.ok(screen.getByRole('button', { name: /Move Chapter One — Edited up/i }));
      assert.ok(screen.getByText('Saved'));
      assert.equal(
        (screen.getByLabelText('Title') as HTMLInputElement).value,
        'Chapter One — Edited',
      );
    });

    // Now simulate a storage write failure and verify reorder aborts while keeping dirty draft
    shouldFailPut = true;
    fireEvent.change(screen.getByLabelText('Title'), {
      target: { value: 'Chapter One — Unsaved Fail' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Move Chapter One — Unsaved Fail up/i }));

    await waitFor(() => {
      assert.ok(screen.getByText('Unsaved'));
    });
    assert.equal(
      (screen.getByLabelText('Title') as HTMLInputElement).value,
      'Chapter One — Unsaved Fail',
    );
    const afterFail = (await listAllChronicleChapters()).sort((a, b) => a.sortOrder - b.sortOrder);
    assert.deepEqual(
      afterFail.map((c) => c.id),
      ['ch-2', 'ch-1'],
    );
  });

  test('R454: deleting a chapter emits feedback.undo and Undo restores chapter edits and original order', async () => {
    __resetFeedbackBusForTests();
    const messages: FeedbackMessage[] = [];
    const unsubscribe = subscribeFeedback((msg) => {
      messages.push(msg);
    });

    const ch1: ChronicleChapter = {
      id: 'ch-undo-1',
      clubScope: 'ajax',
      title: 'First Era',
      kicker: '2026/27',
      pullQuote: '',
      body: 'Original notes',
      startDate: '01/08/2026',
      endDate: '31/12/2026',
      sortOrder: 0,
      createdAt: '2026-08-01T10:00:00.000Z',
      updatedAt: '2026-08-01T10:00:00.000Z',
    };
    const ch2: ChronicleChapter = {
      id: 'ch-undo-2',
      clubScope: 'ajax',
      title: 'Second Era',
      kicker: '2027/28',
      pullQuote: '',
      body: 'Second notes',
      startDate: '01/01/2027',
      endDate: '18/05/2027',
      sortOrder: 1,
      createdAt: '2027-01-01T10:00:00.000Z',
      updatedAt: '2027-01-01T10:00:00.000Z',
    };

    restoreDb = installInMemoryChronicleDb([ch1, ch2], []);
    try {
      render(
        <WorkspaceSessionProvider isDemoMode={false} clubKey="club:ajax" sessionResetNonce={1}>
          <SaveChroniclePanel
            clubName="Ajax"
            saveDate="18/05/2027"
            players={[makePlayer()]}
            matches={[makeMatch()]}
            refreshToken="r454-undo"
          />
        </WorkspaceSessionProvider>,
      );

      await waitFor(() => {
        assert.equal((screen.getByLabelText('Title') as HTMLInputElement).value, 'First Era');
      });

      // Make an unsaved edit before deleting
      fireEvent.change(screen.getByLabelText('Title'), {
        target: { value: 'First Era — Unsaved' },
      });
      fireEvent.click(screen.getByRole('button', { name: /Delete First Era — Unsaved/i }));

      await waitFor(() => {
        assert.ok(screen.getByText(/1 Chapter/i));
      });

      const undoMsg = messages.find((m) => m.action?.label === 'Undo');
      assert.ok(undoMsg?.action, 'Expected feedback.undo action after deleting chapter');
      assert.match(undoMsg.text, /First Era — Unsaved/);

      await act(async () => {
        await undoMsg.action!.run();
      });

      await waitFor(() => {
        assert.ok(screen.getByText(/2 Chapters/i));
        assert.equal(
          (screen.getByLabelText('Title') as HTMLInputElement).value,
          'First Era — Unsaved',
        );
      });

      const restored = (await listAllChronicleChapters()).sort((a, b) => a.sortOrder - b.sortOrder);
      assert.deepEqual(
        restored.map((c) => ({ id: c.id, title: c.title })),
        [
          { id: 'ch-undo-1', title: 'First Era — Unsaved' },
          { id: 'ch-undo-2', title: 'Second Era' },
        ],
      );
    } finally {
      unsubscribe();
      __resetFeedbackBusForTests();
    }
  });

  test('R454: validates start and end dates inline with aria-invalid and aria-describedby while allowing blank dates', async () => {
    const ch: ChronicleChapter = {
      id: 'ch-date-1',
      clubScope: 'ajax',
      title: 'Date Check Era',
      kicker: '2026/27',
      pullQuote: '',
      body: '',
      startDate: '01/08/2026',
      endDate: '18/05/2027',
      sortOrder: 0,
      createdAt: '2026-08-01T10:00:00.000Z',
      updatedAt: '2026-08-01T10:00:00.000Z',
    };
    restoreDb = installInMemoryChronicleDb([ch], []);

    render(
      <WorkspaceSessionProvider isDemoMode={false} clubKey="club:ajax" sessionResetNonce={1}>
        <SaveChroniclePanel
          clubName="Ajax"
          saveDate="18/05/2027"
          players={[makePlayer()]}
          matches={[makeMatch()]}
          refreshToken="r454-dates"
        />
      </WorkspaceSessionProvider>,
    );

    await waitFor(() => {
      assert.ok(screen.getByLabelText('Start Date'));
    });

    const startInput = screen.getByLabelText('Start Date') as HTMLInputElement;
    const endInput = screen.getByLabelText('End Date') as HTMLInputElement;

    // Initially valid
    assert.equal(startInput.getAttribute('aria-invalid'), null);
    assert.equal(endInput.getAttribute('aria-invalid'), null);

    // Invalid start date shows error and stays visible on blur
    fireEvent.change(startInput, { target: { value: 'not-a-date' } });
    fireEvent.blur(startInput);
    await waitFor(() => {
      assert.ok(screen.getByText('Saved'));
      assert.equal(startInput.getAttribute('aria-invalid'), 'true');
      assert.equal(startInput.getAttribute('aria-describedby'), 'chronicle-chapter-start-error');
      assert.ok(screen.getByText(/Use DD\/MM\/YYYY or YYYY-MM-DD/i));
    });
    assert.equal(startInput.value, 'not-a-date');

    // Inverted range (start > end) marks both inputs invalid with range error
    fireEvent.change(startInput, { target: { value: '18/05/2027' } });
    fireEvent.change(endInput, { target: { value: '01/08/2026' } });
    await waitFor(() => {
      assert.equal(startInput.getAttribute('aria-invalid'), 'true');
      assert.equal(endInput.getAttribute('aria-invalid'), 'true');
      assert.equal(
        startInput.getAttribute('aria-describedby'),
        'chronicle-chapter-date-range-error',
      );
      assert.equal(endInput.getAttribute('aria-describedby'), 'chronicle-chapter-date-range-error');
      assert.ok(screen.getByText(/Start date must be on or before end date/i));
    });

    // Blank dates remain valid for open-ended ranges
    fireEvent.change(startInput, { target: { value: '' } });
    fireEvent.change(endInput, { target: { value: '' } });
    await waitFor(() => {
      assert.equal(startInput.getAttribute('aria-invalid'), null);
      assert.equal(endInput.getAttribute('aria-invalid'), null);
      assert.equal(startInput.getAttribute('aria-describedby'), null);
      assert.equal(endInput.getAttribute('aria-describedby'), null);
    });
  });

  test('R454: disables HTML and Markdown exports when no chapters or save recap data exist', async () => {
    restoreDb = installInMemoryChronicleDb([], []);
    let objectUrlCalls = 0;
    URL.createObjectURL = () => {
      objectUrlCalls += 1;
      return 'blob:unexpected';
    };

    render(
      <WorkspaceSessionProvider isDemoMode={false} clubKey="club:ajax" sessionResetNonce={1}>
        <SaveChroniclePanel
          clubName="Ajax"
          saveDate="--"
          players={[]}
          matches={[]}
          refreshToken="r454-empty-export"
        />
      </WorkspaceSessionProvider>,
    );

    await waitFor(() => {
      assert.ok(screen.getByText(/Start First Chapter/i));
    });

    const htmlBtn = screen.getByRole('button', {
      name: /Export Chronicle HTML/i,
    }) as HTMLButtonElement;
    const mdBtn = screen.getByRole('button', { name: /Export Markdown/i }) as HTMLButtonElement;

    assert.equal(htmlBtn.disabled, true);
    assert.equal(mdBtn.disabled, true);
    assert.ok(htmlBtn.title.length > 0);
    assert.ok(mdBtn.title.length > 0);

    fireEvent.click(htmlBtn);
    fireEvent.click(mdBtn);
    assert.equal(objectUrlCalls, 0);

    // Adding a chapter enables both export buttons
    fireEvent.click(screen.getByText(/Start First Chapter/i));
    await waitFor(() => {
      assert.equal(htmlBtn.disabled, false);
      assert.equal(mdBtn.disabled, false);
      assert.equal(htmlBtn.title, '');
      assert.equal(mdBtn.title, '');
    });
  });

  test('R464: Chapter timeline renders as semantic section and deleting chapters moves focus to next, previous, or Add Chapter button', async () => {
    const initialChapters: ChronicleChapter[] = [
      {
        id: 'ch-1',
        clubScope: 'ajax',
        kicker: 'Chapter 1',
        title: 'Pre-Season Rebuild',
        startDate: '01/07/2026',
        endDate: '31/08/2026',
        pullQuote: '',
        body: 'Opening chapter.',
        sortOrder: 0,
        createdAt: '2026-07-01T10:00:00.000Z',
        updatedAt: '2026-07-01T10:00:00.000Z',
      },
      {
        id: 'ch-2',
        clubScope: 'ajax',
        kicker: 'Chapter 2',
        title: 'Winter Title Push',
        startDate: '01/09/2026',
        endDate: '31/12/2026',
        pullQuote: '',
        body: 'Middle chapter.',
        sortOrder: 1,
        createdAt: '2026-09-01T10:00:00.000Z',
        updatedAt: '2026-09-01T10:00:00.000Z',
      },
      {
        id: 'ch-3',
        clubScope: 'ajax',
        kicker: 'Chapter 3',
        title: 'Spring Run-In',
        startDate: '01/01/2027',
        endDate: '18/05/2027',
        pullQuote: '',
        body: 'Final chapter.',
        sortOrder: 2,
        createdAt: '2027-01-01T10:00:00.000Z',
        updatedAt: '2027-01-01T10:00:00.000Z',
      },
    ];
    restoreDb = installInMemoryChronicleDb(initialChapters, []);

    render(
      <WorkspaceSessionProvider isDemoMode={false} clubKey="club:ajax" sessionResetNonce={1}>
        <SaveChroniclePanel
          clubName="Ajax"
          saveDate="18/05/2027"
          players={[makePlayer()]}
          matches={[makeMatch()]}
          refreshToken="r464-focus"
        />
      </WorkspaceSessionProvider>,
    );

    const getChapterButtons = () =>
      Array.from(
        harness.document.querySelectorAll(
          'section[aria-label="Chapter timeline"] button[aria-pressed]',
        ),
      ) as HTMLButtonElement[];

    await waitFor(() => {
      const section = harness.document.querySelector('section[aria-label="Chapter timeline"]');
      assert.ok(section, 'Expected Chapter timeline to render as a <section> landmark');
      assert.equal(getChapterButtons().length, 3);
    });

    // 1. Delete middle chapter (ch-2) -> selects and focuses next chapter (ch-3)
    fireEvent.click(getChapterButtons()[1]);
    const deleteCh2 = await waitFor(() => {
      const btn = harness.document.querySelector(
        'button[aria-label="Delete Winter Title Push"]',
      ) as HTMLButtonElement | null;
      assert.ok(btn);
      return btn;
    });
    fireEvent.click(deleteCh2);

    await waitFor(() => {
      const remaining = getChapterButtons();
      assert.equal(remaining.length, 2);
      const ch3Button = remaining[1];
      assert.match(ch3Button.textContent ?? '', /Spring Run-In/);
      assert.equal(ch3Button.getAttribute('aria-pressed'), 'true');
      assert.ok(
        harness.document.activeElement === ch3Button,
        'Deleting middle chapter must focus the next chapter button',
      );
    });

    // 2. Delete last chapter (ch-3) -> selects and focuses previous chapter (ch-1)
    const deleteCh3 = harness.document.querySelector(
      'button[aria-label="Delete Spring Run-In"]',
    ) as HTMLButtonElement | null;
    assert.ok(deleteCh3);
    fireEvent.click(deleteCh3);

    await waitFor(() => {
      const remaining = getChapterButtons();
      assert.equal(remaining.length, 1);
      const ch1Button = remaining[0];
      assert.match(ch1Button.textContent ?? '', /Pre-Season Rebuild/);
      assert.equal(ch1Button.getAttribute('aria-pressed'), 'true');
      assert.ok(
        harness.document.activeElement === ch1Button,
        'Deleting last chapter must focus the preceding chapter button',
      );
    });

    // 3. Delete only remaining chapter (ch-1) -> hides header Add Chapter and moves focus to Start First Chapter (not document.body)
    const deleteCh1 = harness.document.querySelector(
      'button[aria-label="Delete Pre-Season Rebuild"]',
    ) as HTMLButtonElement | null;
    assert.ok(deleteCh1);
    fireEvent.click(deleteCh1);

    await waitFor(() => {
      assert.equal(getChapterButtons().length, 0);
      assert.equal(
        screen.queryByRole('button', { name: 'Add Chapter' }),
        null,
        'Header Add Chapter button must be hidden when zero chapters exist',
      );
      const startFirstChapterBtn = screen.getByRole('button', { name: 'Start First Chapter' });
      assert.ok(
        harness.document.activeElement === startFirstChapterBtn,
        'Deleting the final chapter must focus the Start First Chapter button',
      );
    });
  });

  test('R466: SaveChroniclePanel announces save state transitions via live StatusBadge without moving focus', async () => {
    const ch: ChronicleChapter = {
      id: 'ch-live-1',
      clubScope: 'ajax',
      kicker: 'Chapter 1',
      title: 'Season One',
      startDate: '15/09/2026',
      endDate: '15/09/2026',
      pullQuote: '',
      body: 'Initial notes',
      sortOrder: 0,
      createdAt: '2026-09-15T10:00:00.000Z',
      updatedAt: '2026-09-15T10:00:00.000Z',
    };
    restoreDb = installInMemoryChronicleDb([ch], []);

    render(
      <WorkspaceSessionProvider isDemoMode={false} clubKey="club:ajax" sessionResetNonce={1}>
        <SaveChroniclePanel
          clubName="Ajax"
          saveDate="15/09/2026"
          players={[makePlayer()]}
          matches={[makeMatch()]}
          refreshToken="r466-live-status"
        />
      </WorkspaceSessionProvider>,
    );

    const statusBadge = await waitFor(() => {
      const badge = screen
        .getAllByRole('status')
        .find((el: HTMLElement) => el.textContent?.trim() === 'Saved');
      assert.ok(badge, 'Expected live Saved status badge');
      return badge;
    });
    assert.equal(statusBadge.getAttribute('aria-live'), 'polite');
    assert.equal(statusBadge.getAttribute('aria-atomic'), 'true');

    // Editing chapter title transitions badge to Unsaved without moving focus
    const titleInput = harness.document.getElementById(
      'chronicle-chapter-title',
    ) as HTMLInputElement;
    assert.ok(titleInput);
    titleInput.focus();
    fireEvent.change(titleInput, { target: { value: 'Season One — Revised' } });

    assert.equal(statusBadge.textContent?.trim(), 'Unsaved');
    assert.equal(harness.document.activeElement, titleInput);

    // Saving transitions badge back to Saved
    const saveBtn = screen.getByRole('button', { name: 'Save Chapter' });
    fireEvent.click(saveBtn);
    await waitFor(() => {
      assert.equal(statusBadge.textContent?.trim(), 'Saved');
    });
  });

  test('R487: SaveChroniclePanel reloads on external chronicleChapters invalidation, protects unsaved drafts, and isolates Demo Mode', async () => {
    const { CROSS_TAB_IDB_BEACON_KEYS, resetCrossTabSyncForTests } =
      await import('../services/crossTabSync');
    const { putChronicleChapter } = await import('../services/saveCache');
    resetCrossTabSyncForTests('tab-chronicle-ui-b');

    const ch1: ChronicleChapter = {
      id: 'ch-sync-1',
      clubScope: 'ajax',
      kicker: 'Chapter 1',
      title: 'Original Chapter Title',
      startDate: '15/09/2026',
      endDate: '15/09/2026',
      pullQuote: '',
      body: 'Initial text',
      sortOrder: 0,
      createdAt: '2026-09-15T10:00:00.000Z',
      updatedAt: '2026-09-15T10:00:00.000Z',
    };
    restoreDb = installInMemoryChronicleDb([ch1], []);

    const emitExternalChronicleUpdate = (revision: number) => {
      const StorageEventCtor = harness.window.StorageEvent;
      harness.window.dispatchEvent(
        new StorageEventCtor('storage', {
          key: CROSS_TAB_IDB_BEACON_KEYS.chronicleChapters,
          newValue: JSON.stringify({
            storeId: 'chronicleChapters',
            revision,
            sourceTabId: 'tab-remote-editor',
            syncedAt: new Date(Date.now() + revision * 1000).toISOString(),
          }),
        }),
      );
    };

    try {
      const { unmount } = render(
        <WorkspaceSessionProvider isDemoMode={false} clubKey="club:ajax" sessionResetNonce={1}>
          <SaveChroniclePanel
            clubName="Ajax"
            saveDate="15/09/2026"
            players={[makePlayer()]}
            matches={[makeMatch()]}
            refreshToken="r487-live"
          />
        </WorkspaceSessionProvider>,
      );

      await waitFor(() => {
        const input = harness.document.getElementById(
          'chronicle-chapter-title',
        ) as HTMLInputElement | null;
        assert.equal(input?.value, 'Original Chapter Title');
      });

      // External tab updates the chapter in IndexedDB and broadcasts invalidation
      await putChronicleChapter({ ...ch1, title: 'Updated From Sibling Tab' });
      await act(async () => {
        emitExternalChronicleUpdate(1);
        await harness.flushMicrotasks(8);
      });

      await waitFor(() => {
        const input = harness.document.getElementById(
          'chronicle-chapter-title',
        ) as HTMLInputElement | null;
        assert.equal(input?.value, 'Updated From Sibling Tab');
      });

      // Dirty draft protection: user starts editing locally, then another external update arrives
      const titleInput = harness.document.getElementById(
        'chronicle-chapter-title',
      ) as HTMLInputElement;
      fireEvent.change(titleInput, { target: { value: 'Unsaved Local Draft Title' } });
      await putChronicleChapter({ ...ch1, title: 'Competing Remote Title' });
      await act(async () => {
        emitExternalChronicleUpdate(2);
        await new Promise((r) => setTimeout(r, 30));
      });
      assert.equal(
        titleInput.value,
        'Unsaved Local Draft Title',
        'external invalidation must not discard an unsaved chapter draft',
      );
      unmount();

      // Demo Mode tab ignores external invalidations completely
      render(
        <WorkspaceSessionProvider isDemoMode={true} clubKey="club:ajax" sessionResetNonce={2}>
          <SaveChroniclePanel
            clubName="Ajax"
            saveDate="15/09/2026"
            players={[makePlayer()]}
            matches={[makeMatch()]}
            refreshToken="r487-demo"
          />
        </WorkspaceSessionProvider>,
      );

      await waitFor(() => {
        assert.ok(screen.getByText(/Start First Chapter/i));
      });
      await act(async () => {
        emitExternalChronicleUpdate(3);
        await new Promise((r) => setTimeout(r, 30));
      });
      assert.ok(
        screen.getByText(/Start First Chapter/i),
        'Demo Mode must stay isolated from external IndexedDB chronicle invalidations',
      );
    } finally {
      resetCrossTabSyncForTests();
    }
  });

  test('R487: ShareReportModal refreshes Save Chronicle chapters on external invalidation when not in Demo Mode', async () => {
    const { CROSS_TAB_IDB_BEACON_KEYS, resetCrossTabSyncForTests } =
      await import('../services/crossTabSync');
    const { putChronicleChapter } = await import('../services/saveCache');
    resetCrossTabSyncForTests('tab-share-modal-b');

    const ch1: ChronicleChapter = {
      id: 'ch-share-1',
      clubScope: 'ajax',
      kicker: 'Chapter 1',
      title: 'Initial Share Chapter',
      startDate: '15/09/2026',
      endDate: '15/09/2026',
      pullQuote: '',
      body: 'Body 1',
      sortOrder: 0,
      createdAt: '2026-09-15T10:00:00.000Z',
      updatedAt: '2026-09-15T10:00:00.000Z',
    };
    const ch2: ChronicleChapter = {
      ...ch1,
      id: 'ch-share-2',
      kicker: 'Chapter 2',
      title: 'Added In Sibling Tab',
      sortOrder: 1,
    };
    restoreDb = installInMemoryChronicleDb([ch1], []);

    const downloadedContents: string[] = [];
    const origCreateObjectURLForTest = URL.createObjectURL;
    URL.createObjectURL = (blob: Blob | MediaSource) => {
      if (blob instanceof Blob) {
        void blob.text().then((txt) => downloadedContents.push(txt));
      }
      return 'blob:mock-r487';
    };

    let financesLoadSettled = false;
    let chronicleStorageLoads = 0;
    const loaders = {
      loadFinances: async () => {
        const mod = await import('../utils/clubFinances');
        financesLoadSettled = true;
        return mod;
      },
      loadChronicleStorage: async () => {
        chronicleStorageLoads += 1;
        return import('../services/chronicleStorage');
      },
    };

    const getExportMarkdownButton = () =>
      screen.getByRole('button', {
        name: /Export Save Chronicle Markdown/i,
      }) as HTMLButtonElement;

    try {
      render(
        <WorkspaceSessionProvider isDemoMode={false} clubKey="club:ajax" sessionResetNonce={1}>
          <ShareReportModal
            isOpen={true}
            onClose={() => {}}
            clubName="Ajax"
            saveDate="15/09/2026"
            players={[makePlayer()]}
            staff={[]}
            matches={[makeMatch()]}
            initialKind="save_chronicle"
            loaders={loaders}
          />
        </WorkspaceSessionProvider>,
      );

      // Deterministically wait for all initial ShareReportModal async effects
      // (finances, season_recap, save_chronicle IDB load, and crossTabSync subscription)
      // to settle before mutating IndexedDB.
      await waitFor(() => {
        assert.equal(financesLoadSettled, true);
        assert.equal(chronicleStorageLoads, 1);
        assert.equal(getExportMarkdownButton().disabled, false);
        assert.equal(screen.queryByText(/Loading Save Chronicle report/i), null);
      });
      await act(async () => {
        await import('../services/crossTabSync');
        await harness.flushMicrotasks(4);
      });

      await putChronicleChapter(ch2);
      const StorageEventCtor = harness.window.StorageEvent;
      await act(async () => {
        harness.window.dispatchEvent(
          new StorageEventCtor('storage', {
            key: CROSS_TAB_IDB_BEACON_KEYS.chronicleChapters,
            newValue: JSON.stringify({
              storeId: 'chronicleChapters',
              revision: 1,
              sourceTabId: 'tab-remote-share',
              syncedAt: new Date().toISOString(),
            }),
          }),
        );
        await harness.flushMicrotasks(8);
      });

      // Deterministically wait for the cross-tab chronicle reload to settle
      await waitFor(() => {
        assert.ok(chronicleStorageLoads >= 2);
        assert.equal(getExportMarkdownButton().disabled, false);
        assert.equal(screen.queryByText(/Loading Save Chronicle report/i), null);
      });

      await act(async () => {
        fireEvent.click(getExportMarkdownButton());
        await harness.flushMicrotasks(8);
      });

      await waitFor(() => {
        assert.equal(getExportMarkdownButton().disabled, false);
        assert.ok(
          downloadedContents.some((txt) => txt.includes('Added In Sibling Tab')),
          'ShareReportModal export must include chapter added in sibling tab without reopening modal',
        );
      });
    } finally {
      URL.createObjectURL = origCreateObjectURLForTest;
      resetCrossTabSyncForTests();
    }
  });

  test('R541: draft title/body edits update display and live export while date edits refresh milestones', async () => {
    const ch1: ChronicleChapter = {
      id: 'ch-r541',
      clubScope: 'ajax',
      title: 'Autumn Surge',
      kicker: '2026/27',
      pullQuote: '',
      body: 'Initial notes',
      startDate: '01/08/2026',
      endDate: '30/09/2026',
      sortOrder: 0,
      createdAt: '2026-08-01T10:00:00.000Z',
      updatedAt: '2026-08-01T10:00:00.000Z',
    };
    const matches: MatchLogEntry[] = [
      makeMatch({ id: 'm1', date: '15/09/2026', opponent: 'NEC', score: '5-0', result: 'W' }),
      makeMatch({ id: 'm2', date: '20/11/2026', opponent: 'PSV', score: '6-0', result: 'W' }),
    ];

    const exportedMarkdown: string[] = [];
    const origCreateObjectURLForTest = URL.createObjectURL;
    URL.createObjectURL = ((blob: Blob) => {
      void blob.text().then((txt) => exportedMarkdown.push(txt));
      return 'blob:r541-draft-export';
    }) as typeof URL.createObjectURL;

    restoreDb = installInMemoryChronicleDb([ch1], []);
    try {
      render(
        <WorkspaceSessionProvider isDemoMode={false} clubKey="club:ajax" sessionResetNonce={1}>
          <SaveChroniclePanel
            clubName="Ajax"
            saveDate="30/11/2026"
            players={[makePlayer()]}
            matches={matches}
            refreshToken="r541-draft"
          />
        </WorkspaceSessionProvider>,
      );

      await waitFor(() => {
        assert.equal((screen.getByLabelText('Title') as HTMLInputElement).value, 'Autumn Surge');
        assert.ok(screen.getByText(/Biggest Win 5-0 vs NEC/i));
      });

      // Edit title and body without saving: display and live export must reflect unsaved draft
      fireEvent.change(screen.getByLabelText('Title'), {
        target: { value: 'Autumn Surge — Draft Title' },
      });
      fireEvent.change(screen.getByLabelText('Narrative'), {
        target: { value: 'Unsaved tactical reflection body' },
      });

      await waitFor(() => {
        const heading = screen.getByRole('heading', { level: 3, name: /Chapter Editor/i });
        assert.match(heading.textContent ?? '', /Autumn Surge — Draft Title/);
        assert.ok(screen.getByText(/Biggest Win 5-0 vs NEC/i));
      });

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /Export Markdown/i }));
        await harness.flushMicrotasks(8);
      });
      await waitFor(() => {
        assert.ok(
          exportedMarkdown.some(
            (md) =>
              md.includes('Autumn Surge — Draft Title') &&
              md.includes('Unsaved tactical reflection body'),
          ),
          'Live Markdown export must include unsaved draft title and body',
        );
      });

      // Now extend End Date to include the 6-0 PSV win: milestones must refresh live
      fireEvent.change(screen.getByLabelText('End Date'), {
        target: { value: '30/11/2026' },
      });

      await waitFor(() => {
        assert.ok(screen.getByText(/Biggest Win 6-0 vs PSV/i));
      });
    } finally {
      URL.createObjectURL = origCreateObjectURLForTest;
    }
  });

  test('R565: chapter save, create, delete, undo restore, reorder, and export failures report to Sentry and failure telemetry', async () => {
    const sentryCalls: Array<{ exception: unknown; context?: { tags?: Record<string, string> } }> =
      [];
    const posthogCalls: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();

    const feedbackMessages: Array<{
      text: string;
      tone: string;
      action?: { run: () => void | Promise<void> };
    }> = [];
    const { subscribeFeedback } = await import('../utils/feedbackBus');
    const unsubscribe = subscribeFeedback((m) =>
      feedbackMessages.push({ text: m.text, tone: m.tone, action: m.action }),
    );

    const origCreateObjectURL = URL.createObjectURL;
    let shouldFailPut = false;
    let shouldFailDelete = false;

    const ch1: ChronicleChapter = {
      id: 'ch-r565-1',
      clubScope: 'ajax',
      kicker: 'Season 1',
      title: 'Opening Run',
      pullQuote: '',
      body: 'Secret chapter narrative',
      startDate: '01/08/2026',
      endDate: '31/12/2026',
      sortOrder: 0,
      createdAt: '2026-08-01T10:00:00.000Z',
      updatedAt: '2026-12-31T10:00:00.000Z',
    };
    const ch2: ChronicleChapter = {
      ...ch1,
      id: 'ch-r565-2',
      title: 'Title Push',
      sortOrder: 1,
    };

    restoreDb = installInMemoryChronicleDb([ch1, ch2], [], {
      failPut: () => shouldFailPut,
      failDelete: () => shouldFailDelete,
    });

    try {
      await initTelemetry(
        {
          sentryDsn: 'https://public@o123.ingest.sentry.io/456',
          posthogKey: 'phc_r565_chronicle',
        },
        {
          loadSentry: async () => ({
            init: () => {},
            captureException: (exception, context) => {
              sentryCalls.push({ exception, context });
            },
          }),
          loadPostHog: async () => ({
            init: () => {},
            capture: (event, properties) => {
              posthogCalls.push({ event, properties });
            },
          }),
        },
      );

      render(
        <WorkspaceSessionProvider isDemoMode={false} clubKey="club:ajax" sessionResetNonce={1}>
          <SaveChroniclePanel
            clubName="Ajax"
            saveDate="18/05/2027"
            players={[makePlayer()]}
            matches={[makeMatch()]}
            refreshToken="r565-failures"
          />
        </WorkspaceSessionProvider>,
      );

      await waitFor(() => {
        assert.equal((screen.getByLabelText('Title') as HTMLInputElement).value, 'Opening Run');
      });

      const hasStage = (expected: string) =>
        sentryCalls.some((c) => `${c.context?.tags?.scope}:${c.context?.tags?.stage}` === expected);
      const waitForCondition = async (predicate: () => boolean, label: string) => {
        const deadline = Date.now() + 2000;
        while (!predicate()) {
          if (Date.now() > deadline) {
            throw new Error(`Timed out waiting for ${label}`);
          }
          await new Promise((r) => setTimeout(r, 5));
          await harness.flushMicrotasks(8);
        }
      };

      // 1. Save chapter failure (blur dirty title)
      shouldFailPut = true;
      fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Edited Title' } });
      await act(async () => {
        fireEvent.blur(screen.getByLabelText('Title'));
        await waitForCondition(
          () => hasStage('save_chronicle.storage:save_chapter'),
          'save_chapter telemetry',
        );
      });

      // 2. Create chapter failure
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /Add Chapter/i }));
        await waitForCondition(
          () => hasStage('save_chronicle.storage:create_chapter'),
          'create_chapter telemetry',
        );
      });

      // 3. Reorder failure (first allow draft save if needed, then fail reorder put)
      shouldFailPut = false;
      await act(async () => {
        fireEvent.blur(screen.getByLabelText('Title'));
        await waitForCondition(
          () => posthogCalls.some((e) => e.event === 'chronicle_chapter_saved'),
          'draft save completion',
        );
      });
      shouldFailPut = true;
      await act(async () => {
        fireEvent.click(screen.getAllByRole('button', { name: /Move .* down/i })[0]);
        await waitForCondition(
          () => hasStage('save_chronicle.storage:reorder_chapters'),
          'reorder_chapters telemetry',
        );
      });

      // 4. Delete chapter failure
      shouldFailDelete = true;
      await act(async () => {
        fireEvent.click(screen.getAllByRole('button', { name: /Delete /i })[0]);
        await waitForCondition(
          () => hasStage('save_chronicle.storage:delete_chapter'),
          'delete_chapter telemetry',
        );
      });

      // 5. Delete succeeds, then Undo restore fails
      shouldFailDelete = false;
      shouldFailPut = true;
      await act(async () => {
        fireEvent.click(screen.getAllByRole('button', { name: /Delete /i })[0]);
        await waitForCondition(
          () => feedbackMessages.some((m) => Boolean(m.action)),
          'delete undo feedback action',
        );
      });
      const undoMsg = [...feedbackMessages].reverse().find((m) => m.action);
      assert.ok(undoMsg?.action, 'Expected undo action after chapter delete');
      await act(async () => {
        await undoMsg.action!.run();
        await waitForCondition(
          () => hasStage('save_chronicle.storage:undo_restore_chapter'),
          'undo_restore_chapter telemetry',
        );
      });

      // 6. Export download failure
      URL.createObjectURL = () => {
        throw new Error('Blob URL blocked');
      };
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /Export Chronicle HTML/i }));
        await waitForCondition(
          () => hasStage('save_chronicle.export:download'),
          'export download telemetry',
        );
      });

      const stages = sentryCalls.map((c) => `${c.context?.tags?.scope}:${c.context?.tags?.stage}`);
      assert.ok(stages.includes('save_chronicle.storage:save_chapter'));
      assert.ok(stages.includes('save_chronicle.storage:create_chapter'));
      assert.ok(stages.includes('save_chronicle.storage:reorder_chapters'));
      assert.ok(stages.includes('save_chronicle.storage:delete_chapter'));
      assert.ok(stages.includes('save_chronicle.storage:undo_restore_chapter'));
      assert.ok(stages.includes('save_chronicle.export:download'));

      assert.ok(
        posthogCalls.some(
          (e) =>
            e.event === 'report_export_failed' &&
            e.properties?.report_kind === 'save_chronicle' &&
            e.properties?.format === 'html',
        ),
      );
      assert.ok(
        posthogCalls.some(
          (e) =>
            e.event === 'storage_write_failed' &&
            e.properties?.store === 'save_chronicle' &&
            e.properties?.operation === 'delete',
        ),
      );

      const serialized = JSON.stringify({
        messages: sentryCalls.map((c) => (c.exception as Error).message),
        events: posthogCalls,
      });
      assert.doesNotMatch(serialized, /Ajax|Opening Run|Secret chapter narrative/i);
    } finally {
      unsubscribe();
      URL.createObjectURL = origCreateObjectURL;
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });

  test('R716: BestXiPitchCard renders null when empty and renders SVG pitch, legend, and ratings when populated', () => {
    const { container, rerender } = render(<BestXiPitchCard lineup={null} />);
    assert.equal(container.innerHTML, '');

    const squad = [
      {
        uid: 1,
        name: 'Koen Casteels',
        position: 'GK',
        rating: 7.3,
        minutes: 2700,
        goals: 0,
        assists: 0,
        ability: 3.5,
      },
      {
        uid: 2,
        name: 'Timothy Castagne',
        position: 'D (R)',
        rating: 7.2,
        minutes: 2400,
        goals: 1,
        assists: 4,
        ability: 3.5,
      },
      {
        uid: 3,
        name: 'Jan Vertonghen',
        position: 'D (C)',
        rating: 7.4,
        minutes: 2600,
        goals: 2,
        assists: 1,
        ability: 3.5,
      },
      {
        uid: 4,
        name: 'Wout Faes',
        position: 'D (C)',
        rating: 7.1,
        minutes: 2500,
        goals: 1,
        assists: 0,
        ability: 3.5,
      },
      {
        uid: 5,
        name: 'Maxim De Cuyper',
        position: 'D (L)',
        rating: 7.35,
        minutes: 2450,
        goals: 3,
        assists: 6,
        ability: 3.5,
      },
      {
        uid: 6,
        name: 'Amadou Onana',
        position: 'DM',
        rating: 7.3,
        minutes: 2550,
        goals: 2,
        assists: 2,
        ability: 3.5,
      },
      {
        uid: 7,
        name: 'Youri Tielemans',
        position: 'M (C)',
        rating: 7.5,
        minutes: 2600,
        goals: 6,
        assists: 7,
        ability: 4.0,
      },
      {
        uid: 8,
        name: 'Kevin De Bruyne',
        position: 'AM (C)',
        rating: 7.8,
        minutes: 2300,
        goals: 9,
        assists: 14,
        ability: 4.5,
      },
      {
        uid: 9,
        name: 'Jeremy Doku',
        position: 'AM (R)',
        rating: 7.45,
        minutes: 2200,
        goals: 7,
        assists: 9,
        ability: 4.0,
      },
      {
        uid: 10,
        name: 'Leandro Trossard',
        position: 'AM (L)',
        rating: 7.4,
        minutes: 2150,
        goals: 10,
        assists: 6,
        ability: 4.0,
      },
      {
        uid: 11,
        name: 'Romelu Lukaku',
        position: 'ST (C)',
        rating: 0,
        minutes: 2400,
        goals: 22,
        assists: 3,
        ability: 4.0,
      },
    ];

    const lineup = selectBestXiLineup(squad, {
      tacticFormation: '4-3-3 DM Wide',
      arrivalUids: new Set([11]),
    });
    assert.ok(lineup);

    rerender(<BestXiPitchCard lineup={lineup} title="Chapter Best XI" />);
    assert.ok(screen.getByTestId('best-xi-pitch-card'));
    const headingEl = screen.getByRole('heading', { level: 3, name: 'Chapter Best XI' });
    assert.ok(headingEl.className.split(/\s+/).includes('heading-card'));
    const formationBadge = screen.getByText('4-3-3 DM Wide');
    assert.match(formationBadge.className, /\bfont-mono\b/);
    assert.match(formationBadge.className, /\bbg-sky-500\/15\b/);
    assert.ok(screen.getByText(/New arrival \(1\)/));
    const pitchSvg = screen.getByRole('img', { name: 'Chapter Best XI (4-3-3 DM Wide)' });
    assert.ok(pitchSvg);
    assert.equal(pitchSvg.getAttribute('width'), '440');
    const svgTextEls = Array.from(pitchSvg.querySelectorAll('text')) as Element[];
    assert.ok(svgTextEls.length >= 22, 'Expected position, name, and rating SVG text layers');
    for (const textEl of svgTextEls) {
      assert.equal(
        textEl.getAttribute('font-size'),
        '12',
        `Expected all BestXiPitchCard SVG text layers to render at fontSize 12, got ${textEl.getAttribute('font-size')}`,
      );
    }

    // R763: SVG pitch exposes aria-describedby referencing a visually hidden <ol> of all 11 starters
    const describedById = pitchSvg.getAttribute('aria-describedby');
    assert.ok(describedById, 'Pitch SVG should reference a screen-reader lineup description');
    const descriptionEl = document.getElementById(describedById);
    assert.ok(descriptionEl, 'aria-describedby target should exist in the DOM');
    assert.ok(descriptionEl.className.split(/\s+/).includes('sr-only'));
    const starterItems = Array.from(descriptionEl.querySelectorAll('ol > li'));
    assert.equal(starterItems.length, 11, 'Screen-reader lineup should list all 11 starters');
    const casteelsItem = starterItems.find((li) => li.textContent?.includes('Koen Casteels'));
    assert.ok(casteelsItem, 'Expected Koen Casteels in screen-reader lineup');
    assert.match(casteelsItem.textContent ?? '', /GK: Koen Casteels/);
    assert.match(casteelsItem.textContent ?? '', /rating 7\.30/);
    assert.match(casteelsItem.textContent ?? '', /Returning starter/);
    const lukakuItem = starterItems.find((li) => li.textContent?.includes('Romelu Lukaku'));
    assert.ok(lukakuItem, 'Expected Romelu Lukaku in screen-reader lineup');
    assert.doesNotMatch(
      lukakuItem.textContent ?? '',
      /rating/i,
      'Players with null rating should omit rating text cleanly',
    );
    assert.match(lukakuItem.textContent ?? '', /New arrival/);

    const lineupWithoutArrivals = selectBestXiLineup(squad, {
      tacticFormation: '4-3-3 DM Wide',
    });
    assert.ok(lineupWithoutArrivals);
    rerender(<BestXiPitchCard lineup={lineupWithoutArrivals} title="Season Best XI" />);
    assert.equal(screen.queryByText(/New arrival/), null);
    const hiddenLegendItems = Array.from(
      document
        .getElementById(
          screen
            .getByRole('img', { name: 'Season Best XI (4-3-3 DM Wide)' })
            .getAttribute('aria-describedby') ?? '',
        )
        ?.querySelectorAll('ol > li') ?? [],
    );
    assert.equal(hiddenLegendItems.length, 11);
    for (const item of hiddenLegendItems) {
      assert.doesNotMatch(item.textContent ?? '', /New arrival|Returning starter/);
    }
  });

  test('R747: BestXiPitchCard separates GK from center-backs across all formations and toggles cleanly between List and Pitch views', () => {
    // 1. Verify zero GK / center-back vertical overlap across all formation presets
    for (const [formation, slots] of Object.entries(FORMATION_SLOT_COORDS)) {
      const gk = slots.find((s) => s.slotId === 'GK');
      assert.ok(gk, `Expected GK slot in ${formation}`);
      const gkPos = computeBestXiPitchNodePosition(gk);
      const gkCircleTop = gkPos.cy - 14;
      const defenders = slots.filter((s) => s.slotId !== 'GK' && s.y >= 70);
      assert.ok(defenders.length >= 3, `Expected defenders in ${formation}`);
      for (const def of defenders) {
        const defPos = computeBestXiPitchNodePosition(def);
        const defRatingBottom = defPos.cy + 41;
        assert.ok(
          gkCircleTop > defRatingBottom,
          `${formation}: GK circle top (${gkCircleTop}) must clear ${def.slotId} rating bottom (${defRatingBottom})`,
        );
      }
    }

    const squad = [
      {
        uid: 1,
        name: 'Koen Casteels',
        position: 'GK',
        rating: 7.3,
        minutes: 2700,
        goals: 0,
        assists: 0,
        ability: 3.5,
      },
      {
        uid: 2,
        name: 'Timothy Castagne',
        position: 'D (R)',
        rating: 7.2,
        minutes: 2400,
        goals: 1,
        assists: 4,
        ability: 3.5,
      },
      {
        uid: 3,
        name: 'Jan Vertonghen',
        position: 'D (C)',
        rating: 7.4,
        minutes: 2600,
        goals: 2,
        assists: 1,
        ability: 3.5,
      },
      {
        uid: 4,
        name: 'Wout Faes',
        position: 'D (C)',
        rating: 7.1,
        minutes: 2500,
        goals: 1,
        assists: 0,
        ability: 3.5,
      },
      {
        uid: 5,
        name: 'Maxim De Cuyper',
        position: 'D (L)',
        rating: 7.35,
        minutes: 2450,
        goals: 3,
        assists: 6,
        ability: 3.5,
      },
      {
        uid: 6,
        name: 'Amadou Onana',
        position: 'DM',
        rating: 7.3,
        minutes: 2550,
        goals: 2,
        assists: 2,
        ability: 3.5,
      },
      {
        uid: 7,
        name: 'Youri Tielemans',
        position: 'M (C)',
        rating: 7.5,
        minutes: 2600,
        goals: 6,
        assists: 7,
        ability: 4.0,
      },
      {
        uid: 8,
        name: 'Kevin De Bruyne',
        position: 'AM (C)',
        rating: 7.8,
        minutes: 2300,
        goals: 9,
        assists: 14,
        ability: 4.5,
      },
      {
        uid: 9,
        name: 'Jeremy Doku',
        position: 'AM (R)',
        rating: 7.45,
        minutes: 2200,
        goals: 7,
        assists: 9,
        ability: 4.0,
      },
      {
        uid: 10,
        name: 'Leandro Trossard',
        position: 'AM (L)',
        rating: 7.4,
        minutes: 2150,
        goals: 10,
        assists: 6,
        ability: 4.0,
      },
      {
        uid: 11,
        name: 'Romelu Lukaku',
        position: 'ST (C)',
        rating: 7.6,
        minutes: 2400,
        goals: 22,
        assists: 3,
        ability: 4.0,
      },
    ];
    const lineup = selectBestXiLineup(squad, {
      tacticFormation: '4-3-3 DM Wide',
      arrivalUids: new Set([11]),
    });
    assert.ok(lineup);

    // 2. Verify line grouping covers all 11 players in GK -> DEF -> MID -> FWD order
    const grouped = groupBestXiSlotsByLine(lineup.slots);
    assert.deepEqual(
      grouped.map((g) => g.line),
      ['GK', 'DEF', 'MID', 'FWD'],
    );
    assert.equal(
      grouped.reduce((sum, g) => sum + g.slots.length, 0),
      11,
    );

    // 3. Toggle between Pitch and List views via 44px-tall view mode controls
    render(<BestXiPitchCard lineup={lineup} title="Season Best XI" />);
    const card = screen.getByTestId('best-xi-pitch-card');
    assert.match(card.className, /\bp-3 sm:p-4\b/);

    const listBtn = screen.getByRole('button', { name: 'List' });
    const pitchBtn = screen.getByRole('button', { name: 'Pitch' });
    assert.ok(listBtn.className.split(/\s+/).includes('min-h-[44px]'));
    assert.ok(pitchBtn.className.split(/\s+/).includes('min-h-[44px]'));

    fireEvent.click(listBtn);
    const listView = screen.getByTestId('best-xi-pitch-card-list');
    assert.ok(listView.textContent?.includes('Koen Casteels'));
    assert.ok(listView.textContent?.includes('Romelu Lukaku'));
    assert.ok(listView.textContent?.includes('7.60'));
    assert.ok(listView.textContent?.includes('New'));
    assert.equal(screen.queryByRole('img', { name: 'Season Best XI (4-3-3 DM Wide)' }), null);

    fireEvent.click(pitchBtn);
    assert.ok(screen.getByRole('img', { name: 'Season Best XI (4-3-3 DM Wide)' }));
  });

  test('R787: BestXiPitchCard preserves single-column layout without formationComparison and prevents pill overlap across all 7 formations', () => {
    // 1. Verify zero bounding-box pill overlap across all 7 formation presets with long names
    const longName = 'V. Vennegoor-Hesselink';
    const widthsToVerify: Array<[number, number]> = [
      [360, 480],
      [440, 587],
      [560, 460],
    ];

    for (const [pitchWidth, pitchHeight] of widthsToVerify) {
      for (const [formation, coords] of Object.entries(FORMATION_SLOT_COORDS)) {
        const slots = coords.map((c) => ({ x: c.x, y: c.y, shortName: longName }));
        const layouts = computeBestXiPitchPillLayouts(slots, pitchWidth, pitchHeight);
        assert.equal(layouts.length, 11);

        for (let i = 0; i < layouts.length; i += 1) {
          const a = layouts[i];
          assert.ok(
            a.pillX >= 4,
            `${formation} @ ${pitchWidth}: pill ${i} left edge out of bounds`,
          );
          assert.ok(
            a.pillX + a.pillWidth <= pitchWidth - 4,
            `${formation} @ ${pitchWidth}: pill ${i} right edge out of bounds`,
          );

          for (let j = i + 1; j < layouts.length; j += 1) {
            const b = layouts[j];
            const verticalOverlap =
              a.pillY < b.pillY + b.pillHeight && b.pillY < a.pillY + a.pillHeight;
            const horizontalOverlap =
              a.pillX < b.pillX + b.pillWidth && b.pillX < a.pillX + a.pillWidth;
            assert.equal(
              verticalOverlap && horizontalOverlap,
              false,
              `${formation} @ ${pitchWidth}: pills ${coords[i].label} and ${coords[j].label} overlapped`,
            );

            if (verticalOverlap) {
              const horizontalGap = Math.max(
                a.pillX - (b.pillX + b.pillWidth),
                b.pillX - (a.pillX + a.pillWidth),
              );
              assert.ok(
                horizontalGap >= BEST_XI_MIN_PILL_GAP_PX - 1,
                `${formation} @ ${pitchWidth}: expected >= ${BEST_XI_MIN_PILL_GAP_PX}px gap between ${coords[i].label} and ${coords[j].label}, got ${horizontalGap}px`,
              );
            }
          }
        }
      }
    }

    // 2. Verify clean ellipsis truncation when pillWidth is narrow
    assert.equal(truncateBestXiPillName('B. Saka', 100), 'B. Saka');
    const truncated = truncateBestXiPillName('V. Vennegoor-Hesselink', 64);
    assert.ok(truncated.endsWith('…'));
    assert.ok(truncated.length < 'V. Vennegoor-Hesselink'.length);

    // 3. Verify SaveChroniclePanel-style usage (no formationComparison) keeps single-column centered layout
    const squad = Array.from({ length: 11 }, (_, idx) => ({
      uid: 300 + idx,
      name: idx === 0 ? 'David Raya' : `Defender Player ${idx}`,
      position: idx === 0 ? 'GK' : idx <= 3 ? 'D (C)' : idx <= 7 ? 'M (C)' : 'ST (C)',
      rating: 7.2,
      minutes: 2200,
      goals: 2,
      assists: 2,
      ability: 3.5,
    }));
    const lineup = selectBestXiLineup(squad, { tacticFormation: '3-4-3' });
    assert.ok(lineup);

    render(<BestXiPitchCard lineup={lineup} title="Chapter Best XI" testId="chronicle-best-xi" />);
    assert.equal(screen.queryByTestId('chronicle-best-xi-layout'), null);
    assert.equal(screen.queryByTestId('chronicle-best-xi-formation-strip'), null);
    const svg = screen.getByRole('img', { name: 'Chapter Best XI (3-4-3)' });
    assert.equal(svg.getAttribute('width'), '440');
  });

  test('R747: BestXiPitchCard automatically defaults to List view on compact mobile viewports', () => {
    const prevMatchMedia = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      matches: query === '(max-width: 639px)',
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    })) as typeof window.matchMedia;

    try {
      const squad = [
        {
          uid: 1,
          name: 'Koen Casteels',
          position: 'GK',
          rating: 7.3,
          minutes: 2700,
          goals: 0,
          assists: 0,
          ability: 3.5,
        },
        {
          uid: 2,
          name: 'Timothy Castagne',
          position: 'D (R)',
          rating: 7.2,
          minutes: 2400,
          goals: 1,
          assists: 4,
          ability: 3.5,
        },
        {
          uid: 3,
          name: 'Jan Vertonghen',
          position: 'D (C)',
          rating: 7.4,
          minutes: 2600,
          goals: 2,
          assists: 1,
          ability: 3.5,
        },
        {
          uid: 4,
          name: 'Wout Faes',
          position: 'D (C)',
          rating: 7.1,
          minutes: 2500,
          goals: 1,
          assists: 0,
          ability: 3.5,
        },
        {
          uid: 5,
          name: 'Maxim De Cuyper',
          position: 'D (L)',
          rating: 7.35,
          minutes: 2450,
          goals: 3,
          assists: 6,
          ability: 3.5,
        },
        {
          uid: 6,
          name: 'Amadou Onana',
          position: 'DM',
          rating: 7.3,
          minutes: 2550,
          goals: 2,
          assists: 2,
          ability: 3.5,
        },
        {
          uid: 7,
          name: 'Youri Tielemans',
          position: 'M (C)',
          rating: 7.5,
          minutes: 2600,
          goals: 6,
          assists: 7,
          ability: 4.0,
        },
        {
          uid: 8,
          name: 'Kevin De Bruyne',
          position: 'AM (C)',
          rating: 7.8,
          minutes: 2300,
          goals: 9,
          assists: 14,
          ability: 4.5,
        },
        {
          uid: 9,
          name: 'Jeremy Doku',
          position: 'AM (R)',
          rating: 7.45,
          minutes: 2200,
          goals: 7,
          assists: 9,
          ability: 4.0,
        },
        {
          uid: 10,
          name: 'Leandro Trossard',
          position: 'AM (L)',
          rating: 7.4,
          minutes: 2150,
          goals: 10,
          assists: 6,
          ability: 4.0,
        },
        {
          uid: 11,
          name: 'Romelu Lukaku',
          position: 'ST (C)',
          rating: 7.6,
          minutes: 2400,
          goals: 22,
          assists: 3,
          ability: 4.0,
        },
      ];
      const lineup = selectBestXiLineup(squad, { tacticFormation: '4-3-3 DM Wide' });
      assert.ok(lineup);

      render(<BestXiPitchCard lineup={lineup} title="Mobile Best XI" />);
      assert.ok(screen.getByTestId('best-xi-pitch-card-list'));
      assert.equal(
        screen.getByRole('button', { name: 'List' }).getAttribute('aria-pressed'),
        'true',
      );
      assert.equal(screen.queryByRole('img', { name: 'Mobile Best XI (4-3-3 DM Wide)' }), null);
    } finally {
      window.matchMedia = prevMatchMedia;
    }
  });

  test('R757: SeasonRecapAwardsCard, SaveChroniclePanel, and ShareReportModal emit fm27-demo- filenames and Demo Mode banners/disclaimers in Demo Mode', async () => {
    restoreDb = installInMemoryChronicleDb([], []);
    const captured: Array<{ filename: string; content: string }> = [];
    const blobByUrl = new Map<string, Blob>();
    let urlCounter = 0;

    const originalCreateObjectURL = URL.createObjectURL;
    const originalRevokeObjectURL = URL.revokeObjectURL;
    const originalCreateElement = harness.document.createElement.bind(harness.document);

    URL.createObjectURL = (blob: Blob | MediaSource) => {
      const url = `blob:r757-${++urlCounter}`;
      if (blob instanceof Blob) {
        blobByUrl.set(url, blob);
      }
      return url;
    };
    URL.revokeObjectURL = () => undefined;
    harness.document.createElement = ((tag: string, options?: ElementCreationOptions) => {
      const el = originalCreateElement(tag, options);
      if (tag === 'a') {
        const anchor = el as HTMLAnchorElement;
        anchor.click = () => {
          const blob = blobByUrl.get(anchor.href);
          if (blob) {
            void blob.text().then((content) => {
              captured.push({ filename: anchor.download, content });
            });
          }
        };
      }
      return el;
    }) as typeof harness.document.createElement;

    try {
      // 1. SeasonRecapAwardsCard with isDemoMode={true}
      const { unmount: unmountRecap } = render(
        <SeasonRecapAwardsCard
          clubName="Ajax"
          saveDate="18/05/2027"
          players={[makePlayer()]}
          matches={[makeMatch()]}
          isDemoMode
        />,
      );
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /Export HTML/i }));
        await harness.flushMicrotasks(8);
      });
      await waitFor(() => {
        assert.equal(captured.length, 1);
      });
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /Export Markdown/i }));
        await harness.flushMicrotasks(8);
      });
      await waitFor(() => {
        assert.equal(captured.length, 2);
      });
      assert.equal(captured[0].filename, 'fm27-demo-ajax-18-05-2027-season-recap.html');
      assert.ok(captured[0].content.includes('DEMO SAMPLE CLUB'));
      assert.ok(captured[0].content.includes('class="demo-notice"'));
      assert.equal(captured[1].filename, 'fm27-demo-ajax-18-05-2027-season-recap.md');
      assert.ok(captured[1].content.includes('> **Demo Mode:**'));
      assert.ok(captured[1].content.includes('_Demo Mode sample club data'));
      unmountRecap();

      // 2. SaveChroniclePanel under Demo Mode WorkspaceSessionProvider
      const { unmount: unmountChronicle } = render(
        <WorkspaceSessionProvider isDemoMode clubKey="club:ajax" sessionResetNonce={1}>
          <SaveChroniclePanel
            clubName="Ajax"
            saveDate="18/05/2027"
            players={[makePlayer()]}
            matches={[makeMatch()]}
            refreshToken="demo-r757"
          />
        </WorkspaceSessionProvider>,
      );
      await waitFor(() => {
        const btn = screen.getByRole('button', {
          name: /Export Chronicle HTML/i,
        }) as HTMLButtonElement;
        assert.equal(btn.disabled, false);
      });
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /Export Chronicle HTML/i }));
        await harness.flushMicrotasks(8);
      });
      await waitFor(() => {
        assert.equal(captured.length, 3);
      });
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /Export Markdown/i }));
        await harness.flushMicrotasks(8);
      });
      await waitFor(() => {
        assert.equal(captured.length, 4);
      });
      assert.equal(captured[2].filename, 'fm27-demo-ajax-18-05-2027-save-chronicle.html');
      assert.ok(captured[2].content.includes('DEMO SAMPLE CLUB'));
      assert.ok(captured[2].content.includes('class="demo-notice"'));
      assert.equal(captured[3].filename, 'fm27-demo-ajax-18-05-2027-save-chronicle.md');
      assert.ok(captured[3].content.includes('> **Demo Mode:**'));
      assert.ok(captured[3].content.includes('_Demo Mode sample club data'));
      unmountChronicle();

      // 3. ShareReportModal under Demo Mode WorkspaceSessionProvider (Season Recap & Save Chronicle)
      const { unmount: unmountShare } = render(
        <WorkspaceSessionProvider isDemoMode clubKey="club:ajax" sessionResetNonce={1}>
          <ShareReportModal
            isOpen
            onClose={() => {}}
            clubName="Ajax"
            saveDate="18/05/2027"
            players={[makePlayer()]}
            staff={[]}
            matches={[makeMatch()]}
          />
        </WorkspaceSessionProvider>,
      );

      fireEvent.click(screen.getByRole('button', { name: 'Season Recap' }));
      await waitFor(() => {
        assert.equal(
          (screen.getByRole('button', { name: /Export Season Recap HTML/i }) as HTMLButtonElement)
            .disabled,
          false,
        );
      });
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /Export Season Recap HTML/i }));
        await harness.flushMicrotasks(8);
      });
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /Export Season Recap Markdown/i }));
        await harness.flushMicrotasks(8);
      });

      fireEvent.click(screen.getByRole('button', { name: 'Save Chronicle' }));
      await waitFor(() => {
        assert.equal(
          (screen.getByRole('button', { name: /Export Save Chronicle HTML/i }) as HTMLButtonElement)
            .disabled,
          false,
        );
      });
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /Export Save Chronicle HTML/i }));
        await harness.flushMicrotasks(8);
      });
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /Export Save Chronicle Markdown/i }));
        await harness.flushMicrotasks(8);
      });

      await waitFor(() => {
        assert.equal(captured.length, 8);
      });
      assert.equal(captured[4].filename, 'fm27-demo-ajax-18-05-2027-season-recap.html');
      assert.ok(captured[4].content.includes('class="demo-notice"'));
      assert.equal(captured[5].filename, 'fm27-demo-ajax-18-05-2027-season-recap.md');
      assert.ok(captured[5].content.includes('> **Demo Mode:**'));
      assert.equal(captured[6].filename, 'fm27-demo-ajax-18-05-2027-save-chronicle.html');
      assert.ok(captured[6].content.includes('class="demo-notice"'));
      assert.equal(captured[7].filename, 'fm27-demo-ajax-18-05-2027-save-chronicle.md');
      assert.ok(captured[7].content.includes('> **Demo Mode:**'));
      unmountShare();
    } finally {
      URL.createObjectURL = originalCreateObjectURL;
      URL.revokeObjectURL = originalRevokeObjectURL;
      harness.document.createElement = originalCreateElement;
    }
  });

  test('R791: SeasonRecapAwardsCard is memoized with React.memo and SaveChroniclePanel mounts cleanly with lightweight recap mode', async () => {
    const memoSymbol = Symbol.for('react.memo');
    assert.equal(
      (SeasonRecapAwardsCard as unknown as { $$typeof?: symbol }).$$typeof,
      memoSymbol,
      'SeasonRecapAwardsCard must be wrapped in React.memo',
    );

    const stablePlayers = [
      makePlayer({ id: 'p-stable', uid: 2001, minutes: 0, rating: null, goals: 0 }),
    ];
    const stableMatches: MatchLogEntry[] = [];
    const stableAsk = () => {};

    function ParentHarness() {
      const [parentTicks, setParentTicks] = useState(0);
      return (
        <div>
          <button type="button" onClick={() => setParentTicks((n) => n + 1)}>
            Parent Tick ({parentTicks})
          </button>
          <SeasonRecapAwardsCard
            clubName="Ajax"
            saveDate="18/05/2027"
            players={stablePlayers}
            matches={stableMatches}
            onAskAnalyst={stableAsk}
          />
          <SaveChroniclePanel
            clubName="Ajax"
            saveDate="18/05/2027"
            players={stablePlayers}
            matches={stableMatches}
            refreshToken="r791-lightweight"
          />
        </div>
      );
    }

    const { unmount } = render(<ParentHarness />);
    await waitFor(() => {
      assert.equal(
        (screen.getByRole('button', { name: /Export HTML/i }) as HTMLButtonElement).disabled,
        false,
        'SaveChroniclePanel should preserve canExport parity via activePlayers in lightweight mode',
      );
    });

    fireEvent.click(screen.getByRole('button', { name: 'Parent Tick (0)' }));
    assert.ok(screen.getByRole('button', { name: 'Parent Tick (1)' }));
    unmount();
  });

  test('R792: handleMoveChapter preserves prior UI chapter order and emits error toast when saveChaptersOrder fails', async () => {
    __resetFeedbackBusForTests();
    const feedbackMessages: FeedbackMessage[] = [];
    const unsubFeedback = subscribeFeedback((msg) => {
      feedbackMessages.push(msg);
    });

    const ch1: ChronicleChapter = {
      id: 'ch-r792-1',
      clubScope: 'ajax',
      title: 'First Era',
      kicker: '2026/27',
      pullQuote: '',
      body: 'Opening chapter',
      startDate: '01/08/2026',
      endDate: '31/12/2026',
      sortOrder: 0,
      createdAt: '2026-08-01T10:00:00.000Z',
      updatedAt: '2026-08-01T10:00:00.000Z',
    };
    const ch2: ChronicleChapter = {
      id: 'ch-r792-2',
      clubScope: 'ajax',
      title: 'Second Era',
      kicker: '2027/28',
      pullQuote: '',
      body: 'Follow-up chapter',
      startDate: '01/01/2027',
      endDate: '18/05/2027',
      sortOrder: 1,
      createdAt: '2027-01-01T10:00:00.000Z',
      updatedAt: '2027-01-01T10:00:00.000Z',
    };

    restoreDb = installInMemoryChronicleDb([ch1, ch2], [], {
      failPut: () => true,
    });

    try {
      const { unmount } = render(
        <WorkspaceSessionProvider isDemoMode={false} clubKey="club:ajax" sessionResetNonce={1}>
          <SaveChroniclePanel
            clubName="Ajax"
            saveDate="18/05/2027"
            players={[makePlayer()]}
            matches={[makeMatch()]}
            refreshToken="r792-reorder-fail"
          />
        </WorkspaceSessionProvider>,
      );

      await waitFor(() => {
        assert.equal((screen.getByLabelText('Title') as HTMLInputElement).value, 'First Era');
      });

      const moveFirstDown = screen.getByRole('button', { name: /Move First Era down/i });
      const moveFirstUp = screen.getByRole('button', { name: /Move First Era up/i });
      assert.equal((moveFirstUp as HTMLButtonElement).disabled, true);
      assert.equal((moveFirstDown as HTMLButtonElement).disabled, false);

      await act(async () => {
        fireEvent.click(moveFirstDown);
      });

      await waitFor(() => {
        assert.ok(
          feedbackMessages.some(
            (m) => m.tone === 'error' && m.text === 'Could not save chapter order.',
          ),
          'Expected error toast when chapter reorder persistence fails',
        );
      });

      // UI order must remain unchanged: First Era is still index 0 (Move up disabled, Move down enabled)
      assert.equal(
        (screen.getByRole('button', { name: /Move First Era up/i }) as HTMLButtonElement).disabled,
        true,
        'First Era must remain at the top after failed reorder',
      );
      assert.equal(
        (screen.getByRole('button', { name: /Move First Era down/i }) as HTMLButtonElement)
          .disabled,
        false,
        'First Era must still have Move down enabled after failed reorder',
      );
      unmount();
    } finally {
      unsubFeedback();
    }
  });

  test('R806: BestXiPitchCard supports interactive mouse/keyboard selection for matched players while preserving read-only role=img', () => {
    const positions = ['GK', 'DL', 'DC', 'DC', 'DR', 'DM', 'MC', 'MC', 'AML', 'AMR', 'STC'];
    const squad = positions.map((pos, idx) => ({
      id: `p-${1001 + idx}`,
      uid: 1001 + idx,
      name: idx === 0 ? 'Remko Pasveer' : idx === 10 ? 'Brian Brobbey' : `Ajax Starter ${idx}`,
      position: pos,
      rating: 7.1 + idx * 0.03,
      minutes: 2000 + idx * 50,
      goals: idx === 10 ? 24 : 2,
      assists: 4,
      ability: 4.0,
    }));
    const lineup = selectBestXiLineup(squad, { tacticFormation: '4-3-3 DM Wide' });
    assert.ok(lineup);

    // 1. Read-only mode (no onSelectPlayer) preserves role="img" on pitch SVG
    const { rerender } = render(<BestXiPitchCard lineup={lineup} />);
    fireEvent.click(screen.getByRole('button', { name: 'Pitch' }));
    assert.ok(screen.getByRole('img', { name: /Best XI \(4-3-3 DM Wide\)/i }));

    // 2. Interactive mode with selectablePlayerUids only enables matched UID (Brian Brobbey = 1011)
    const selectedUids: number[] = [];
    rerender(
      <BestXiPitchCard
        lineup={lineup}
        onSelectPlayer={(uid) => selectedUids.push(uid)}
        selectablePlayerUids={new Set([1011])}
      />,
    );

    // Pitch SVG switches to role="group" when interactive buttons are present
    assert.ok(screen.getByRole('group', { name: /Best XI \(4-3-3 DM Wide\)/i }));
    const brobbeyNode = screen.getByRole('button', { name: /Brobbey/i });
    fireEvent.click(brobbeyNode);
    fireEvent.keyDown(brobbeyNode, { key: 'Enter' });
    fireEvent.keyDown(brobbeyNode, { key: ' ' });
    assert.deepEqual(selectedUids, [1011, 1011, 1011]);

    // Unmatched UID (1001 = Remko Pasveer) stays static (no button role)
    assert.ok(screen.queryByRole('button', { name: /Pasveer/i }) === null);

    // List view renders native button for matched UID and static row for unmatched UID
    fireEvent.click(screen.getByRole('button', { name: 'List' }));
    const brobbeyRowBtn = screen.getByRole('button', { name: /Brian Brobbey/i });
    fireEvent.click(brobbeyRowBtn);
    assert.deepEqual(selectedUids, [1011, 1011, 1011, 1011]);
    assert.ok(screen.queryByRole('button', { name: /Remko Pasveer/i }) === null);
  });

  test('R812: BestXiPitchCard formation comparison labels wrap cleanly without truncate', () => {
    const positions = ['GK', 'DL', 'DC', 'DC', 'DR', 'DM', 'MC', 'MC', 'AML', 'AMR', 'STC'];
    const squad = positions.map((pos, idx) => ({
      id: `p-${2001 + idx}`,
      uid: 2001 + idx,
      name: `Starter ${idx + 1}`,
      position: pos,
      rating: 7.2 + idx * 0.02,
      minutes: 2100,
      goals: idx === 10 ? 18 : 2,
      assists: 4,
      ability: 4.0,
    }));
    const comparison = compareBestXiFormations(squad, { tacticFormation: '4-3-3 DM Wide' });
    assert.ok(comparison);
    assert.ok(comparison.rankings.length >= 7);

    render(
      <BestXiPitchCard lineup={comparison.rankings[0].lineup} formationComparison={comparison} />,
    );

    const strip = screen.getByTestId('best-xi-pitch-card-formation-strip');
    const buttons = strip.querySelectorAll('button');
    assert.equal(buttons.length, comparison.rankings.length);

    for (const btn of buttons) {
      assert.match(btn.className, /\bmin-w-0\b/);
      const headerRow = btn.firstElementChild;
      assert.ok(headerRow);
      assert.match(headerRow.className, /\bflex-wrap\b/);
      assert.match(headerRow.className, /\bmin-w-0\b/);
      const [labelSpan, scoreSpan] = headerRow.querySelectorAll('span');
      assert.ok(labelSpan);
      assert.ok(scoreSpan);
      assert.doesNotMatch(labelSpan.className, /\btruncate\b/);
      assert.match(labelSpan.className, /\bmin-w-0\b/);
      assert.match(labelSpan.className, /\bbreak-words\b/);
      assert.match(scoreSpan.className, /\bshrink-0\b/);
      assert.match(scoreSpan.className, /\btabular-nums\b/);
    }
  });

  test('R834: SaveChroniclePanel forwards isFastSync into recapReport so exported HTML and Markdown include Fast Sync disclaimers and avoid 0W-0D-0L', async () => {
    const captured: Array<{ filename: string; content: string }> = [];
    const origCreateObjectURL = URL.createObjectURL;
    const origRevokeObjectURL = URL.revokeObjectURL;
    const origCreateElement = harness.document.createElement.bind(harness.document);
    const blobStore = new Map<string, Blob>();
    let seq = 0;

    URL.createObjectURL = ((blob: Blob) => {
      const url = `blob:r834-chronicle-${++seq}`;
      blobStore.set(url, blob);
      return url;
    }) as typeof URL.createObjectURL;
    URL.revokeObjectURL = (() => {}) as typeof URL.revokeObjectURL;
    harness.document.createElement = ((tagName: string) => {
      const el = origCreateElement(tagName);
      if (tagName.toLowerCase() === 'a') {
        const anchor = el as HTMLAnchorElement;
        anchor.click = () => {
          const blob = blobStore.get(anchor.href);
          if (blob) {
            void blob.text().then((content) => {
              captured.push({ filename: anchor.download, content });
            });
          }
        };
      }
      return el;
    }) as typeof harness.document.createElement;

    try {
      render(
        <SaveChroniclePanel
          clubName="KVV Zelzate"
          saveDate="18/05/2027"
          players={[makePlayer({ minutes: 0, rating: null, goals: 0, assists: 0 })]}
          matches={[]}
          isFastSync
          refreshToken="fast-sync-r834"
        />,
      );

      await waitFor(() => {
        const btn = screen.getByRole('button', {
          name: /Export Chronicle HTML/i,
        }) as HTMLButtonElement;
        assert.equal(btn.disabled, false);
      });

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /Export Chronicle HTML/i }));
        await harness.flushMicrotasks(8);
      });
      await waitFor(() => {
        assert.equal(captured.length, 1);
      });

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /Export Markdown/i }));
        await harness.flushMicrotasks(8);
      });
      await waitFor(() => {
        assert.equal(captured.length, 2);
      });

      assert.ok(captured[0].content.includes('class="fast-sync-notice"'));
      assert.equal(
        captured[0].content.includes('0W-0D-0L competitive record across 0 matches'),
        false,
      );
      assert.ok(captured[1].content.includes('> **Fast Sync:**'));
      assert.equal(
        captured[1].content.includes('0W-0D-0L competitive record across 0 matches'),
        false,
      );
    } finally {
      URL.createObjectURL = origCreateObjectURL;
      URL.revokeObjectURL = origRevokeObjectURL;
      harness.document.createElement = origCreateElement;
    }
  });

  test('R836: SaveChroniclePanel maps export module load failures to PostHog stage prepare while keeping download failures as stage download', async () => {
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
    const posthogEvents: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    const sentryCalls: Array<{ exception: unknown; context?: { tags?: Record<string, string> } }> =
      [];
    await initTelemetry(
      {
        sentryDsn: 'https://public@o123.ingest.sentry.io/456',
        posthogKey: 'phc_r836_save_chronicle_export',
      },
      {
        loadSentry: async () => ({
          init: () => {},
          captureException: (exception, context) => {
            sentryCalls.push({ exception, context });
          },
        }),
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            posthogEvents.push({ event, properties });
          },
        }),
      },
    );

    const origCreateObjectURL = URL.createObjectURL;
    const origPromiseAll = Promise.all;
    try {
      render(
        <SaveChroniclePanel
          clubName="KVV Zelzate"
          saveDate="18/05/2027"
          players={[makePlayer()]}
          matches={[]}
          refreshToken="r836-export-stages"
        />,
      );

      await waitFor(() => {
        const btn = screen.getByRole('button', {
          name: /Export Chronicle HTML/i,
        }) as HTMLButtonElement;
        assert.equal(btn.disabled, false);
      });

      // 1. Export module load failure -> Sentry stage 'load_export_module', PostHog stage 'prepare'
      await act(async () => {
        Promise.all = (() =>
          Promise.reject(new Error('ChunkLoadError: chronicleExport'))) as typeof Promise.all;
        try {
          fireEvent.click(screen.getByRole('button', { name: /Export Chronicle HTML/i }));
        } finally {
          Promise.all = origPromiseAll;
        }
        await harness.flushMicrotasks(8);
      });
      await waitFor(() => {
        assert.equal(posthogEvents.filter((e) => e.event === 'report_export_failed').length, 1);
      });
      assert.deepEqual(
        posthogEvents.find((e) => e.event === 'report_export_failed'),
        {
          event: 'report_export_failed',
          properties: {
            app_version: '1.0.0',
            report_kind: 'save_chronicle',
            format: 'html',
            stage: 'prepare',
            chronicle_scope: 'club',
          },
        },
      );
      assert.equal(sentryCalls[0]?.context?.tags?.scope, 'save_chronicle.export');
      assert.equal(sentryCalls[0]?.context?.tags?.stage, 'load_export_module');

      // 2. Download adapter failure -> Sentry stage 'download', PostHog stage 'download'
      URL.createObjectURL = () => {
        throw new Error('Blob URL blocked');
      };
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /Export Markdown/i }));
        await harness.flushMicrotasks(8);
      });
      await waitFor(() => {
        assert.equal(posthogEvents.filter((e) => e.event === 'report_export_failed').length, 2);
      });
      const exportFailures = posthogEvents.filter((e) => e.event === 'report_export_failed');
      assert.deepEqual(exportFailures[1], {
        event: 'report_export_failed',
        properties: {
          app_version: '1.0.0',
          report_kind: 'save_chronicle',
          format: 'markdown',
          stage: 'download',
          chronicle_scope: 'club',
        },
      });
      assert.equal(sentryCalls[1]?.context?.tags?.scope, 'save_chronicle.export');
      assert.equal(sentryCalls[1]?.context?.tags?.stage, 'download');
    } finally {
      Promise.all = origPromiseAll;
      URL.createObjectURL = origCreateObjectURL;
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });

  test('R883: SaveChroniclePanel supports All Clubs scope, Road to Here strip, unsaved draft preservation, spell filtering, and club-scoped reordering', async () => {
    const wrexhamSnap1 = {
      ...createSaveHistoryPoint({
        saveName: 'wrexham_1.fm',
        inGameDate: '01/08/2025',
        clubName: 'Wrexham AFC',
        divisionName: 'National League',
        seasonLabel: '2025/26',
        leaguePosition: 3,
        points: 18,
        balanceNum: 1_200_000,
        players: [makePlayer({ uid: 101, name: 'Paul Mullin', ability: 3.5 })],
      }),
      capturedAt: '2025-08-01T10:00:00.000Z',
    };
    const wrexhamSnap2 = {
      ...createSaveHistoryPoint({
        saveName: 'wrexham_2.fm',
        inGameDate: '15/05/2026',
        clubName: 'Wrexham AFC',
        divisionName: 'National League',
        seasonLabel: '2025/26',
        leaguePosition: 1,
        points: 98,
        balanceNum: 3_400_000,
        players: [makePlayer({ uid: 101, name: 'Paul Mullin', ability: 3.5 })],
      }),
      capturedAt: '2026-05-15T10:00:00.000Z',
    };
    const coventrySnap = {
      ...createSaveHistoryPoint({
        saveName: 'coventry_1.fm',
        inGameDate: '10/01/2029',
        clubName: 'Coventry City',
        divisionName: 'Championship',
        seasonLabel: '2028/29',
        leaguePosition: 7,
        points: 42,
        balanceNum: 8_500_000,
        players: [makePlayer({ uid: 201, name: 'Ben Sheaf', ability: 4.0 })],
      }),
      capturedAt: '2029-01-10T10:00:00.000Z',
    };

    const initialChapters: ChronicleChapter[] = [
      {
        id: 'wrx-ch-1',
        clubScope: 'wrexham_afc',
        title: 'Day One at the Racecourse',
        kicker: '2025/26 · Opener',
        pullQuote: '',
        body: 'Started the journeyman save in North Wales.',
        startDate: '01/08/2025',
        endDate: '31/12/2025',
        sortOrder: 0,
        createdAt: '2025-08-01T10:00:00.000Z',
        updatedAt: '2025-08-01T10:00:00.000Z',
      },
      {
        id: 'wrx-ch-2',
        clubScope: 'wrexham_afc',
        title: 'Unbeaten Run to the Title',
        kicker: '2025/26 · Title',
        pullQuote: '',
        body: 'Clinched the National League title.',
        startDate: '01/01/2026',
        endDate: '15/05/2026',
        sortOrder: 1,
        createdAt: '2026-05-15T10:00:00.000Z',
        updatedAt: '2026-05-15T10:00:00.000Z',
      },
    ];

    restoreDb = installInMemoryChronicleDb(initialChapters, [
      wrexhamSnap1,
      wrexhamSnap2,
      coventrySnap,
    ]);

    render(
      <WorkspaceSessionProvider isDemoMode={false} clubKey="coventry city" sessionResetNonce={0}>
        <SaveChroniclePanel
          clubName="Coventry City"
          saveDate="10/01/2029"
          players={[makePlayer({ uid: 201, name: 'Ben Sheaf', ability: 4.0 })]}
          matches={[makeMatch({ date: '10/01/2029', opponent: 'Leeds' })]}
          refreshToken="r883-multi-1"
        />
      </WorkspaceSessionProvider>,
    );

    // 1. Even with 0 chapters and only 1 snapshot at Coventry City, Road to Here is visible
    await waitFor(() => {
      assert.ok(screen.getByRole('region', { name: 'Road to Here' }));
    });
    assert.ok(screen.getByText('Wrexham AFC'));
    assert.ok(screen.getByText('Coventry City'));
    assert.ok(screen.getByText('Title Finish'));
    assert.ok(screen.getByText('Club Move'));
    assert.ok(screen.getByText('0 Chapters'));

    // 2. Switch to All Clubs -> immediately displays prior club chapters instead of empty state
    fireEvent.click(screen.getByRole('button', { name: 'All Clubs' }));
    await waitFor(() => {
      assert.ok(screen.getByText('Day One at the Racecourse'));
      assert.ok(screen.getByText('Unbeaten Run to the Title'));
    });
    assert.ok(screen.getByText('2 Chapters · 2 Clubs'));

    // 3. Edit draft without blurring, switch to This Club and back to All Clubs -> auto-persisted
    const titleInput = screen.getByLabelText('Title') as HTMLInputElement;
    fireEvent.change(titleInput, { target: { value: 'Day One Unsaved Edit' } });
    assert.ok(screen.getByText('Unsaved'));

    fireEvent.click(screen.getByRole('button', { name: 'This Club' }));
    await waitFor(() => {
      assert.ok(screen.getByText('0 Chapters'));
    });

    fireEvent.click(screen.getByRole('button', { name: 'All Clubs' }));
    await waitFor(() => {
      const restoredInput = screen.getByLabelText('Title') as HTMLInputElement;
      assert.equal(restoredInput.value, 'Day One Unsaved Edit');
    });
    assert.ok(screen.getByText('Saved'));

    // 4. Add a chapter at Coventry City via spell click -> creates chapter scoped to Coventry without corrupting Wrexham sortOrder
    const coventrySpellBtn = screen
      .getByRole('region', { name: 'Road to Here' })
      .querySelectorAll('button')[1] as HTMLButtonElement;
    fireEvent.click(coventrySpellBtn);
    await waitFor(() => {
      assert.ok(screen.getByText(/No chapters written for Coventry City yet/i));
    });
    fireEvent.click(screen.getByRole('button', { name: /Start First Chapter/i }));
    await waitFor(() => {
      assert.ok(screen.getByText('1 Chapter · 2 Clubs'));
    });

    // Clear spell filter to view all 3 chapters
    fireEvent.click(screen.getByRole('button', { name: /Show all spells/i }));
    await waitFor(() => {
      assert.ok(screen.getByText('3 Chapters · 2 Clubs'));
    });

    // Select first Wrexham chapter (persisted title) and move it down within Wrexham's club group
    fireEvent.click(screen.getByRole('button', { name: /Day One Unsaved Edit/i }));
    await waitFor(() => {
      assert.ok(screen.getByRole('button', { name: /Move Day One Unsaved Edit down/i }));
    });
    fireEvent.click(screen.getByRole('button', { name: /Move Day One Unsaved Edit down/i }));

    await waitFor(async () => {
      const stored = await listAllChronicleChapters();
      const wrexhamStored = stored.filter((c) => c.clubScope === 'wrexham_afc');
      const coventryStored = stored.filter((c) => c.clubScope === 'coventry_city');
      assert.equal(wrexhamStored.length, 2);
      assert.equal(wrexhamStored[0].id, 'wrx-ch-2');
      assert.equal(wrexhamStored[0].sortOrder, 0);
      assert.equal(wrexhamStored[1].id, 'wrx-ch-1');
      assert.equal(wrexhamStored[1].sortOrder, 1);
      // Coventry chapter sortOrder remains untouched at 0
      assert.equal(coventryStored.length, 1);
      assert.equal(coventryStored[0].sortOrder, 0);
    });
  });

  test('R888: SaveChroniclePanel BestXiPitchCard chunk rejection triggers Chapter Best XI LazyBoundary and recovers on Reload View', async () => {
    const origError = console.error;
    console.error = () => {};
    try {
      const players = [
        makePlayer({ id: 'p-gk', uid: 1, name: 'Remko Pasveer', position: 'GK' }),
        makePlayer({ id: 'p-dr', uid: 2, name: 'Devyne Rensch', position: 'D (R)' }),
        makePlayer({ id: 'p-dc1', uid: 3, name: 'Josip Sutalo', position: 'D (C)' }),
        makePlayer({ id: 'p-dc2', uid: 4, name: 'Jorrel Hato', position: 'D (C)' }),
        makePlayer({ id: 'p-dl', uid: 5, name: 'Owen Wijndal', position: 'D (L)' }),
        makePlayer({ id: 'p-dm', uid: 6, name: 'Jordan Henderson', position: 'DM' }),
        makePlayer({ id: 'p-mc1', uid: 7, name: 'Kenneth Taylor', position: 'M (C)' }),
        makePlayer({ id: 'p-mc2', uid: 8, name: 'Kian Fitz-Jim', position: 'M (C)' }),
        makePlayer({ id: 'p-amr', uid: 9, name: 'Bertrand Traore', position: 'AM (R)' }),
        makePlayer({ id: 'p-aml', uid: 10, name: 'Mika Godts', position: 'AM (L)' }),
        makePlayer({ id: 'p-st', uid: 11, name: 'Brian Brobbey', position: 'ST (C)' }),
      ];
      const snap = createSaveHistoryPoint({
        saveName: 'ajax_r888.fm',
        inGameDate: '15/09/2026',
        clubName: 'Ajax',
        leaguePosition: 1,
        points: 18,
        balanceNum: 25_000_000,
        players,
      });
      restoreDb = installInMemoryChronicleDb([], [snap]);

      const clearFault = injectLazyModuleFault({
        kind: 'component',
        key: 'SaveChroniclePanel:BestXiPitchCard',
        error: new Error('Simulated SaveChroniclePanel BestXiPitchCard chunk failure'),
        times: Number.POSITIVE_INFINITY,
      });

      render(
        <SaveChroniclePanel
          clubName="Ajax"
          saveDate="15/09/2026"
          players={players}
          matches={[makeMatch()]}
          refreshToken="r888"
        />,
      );

      await waitFor(() => {
        assert.ok(screen.getByText(/Start First Chapter/i));
      });
      fireEvent.click(screen.getByText(/Start First Chapter/i));

      await waitFor(() => {
        assert.ok(screen.getByText(/Chapter Best XI encountered an unexpected data issue/i));
      });

      clearFault();
      fireEvent.click(screen.getByRole('button', { name: 'Reload View' }));

      await waitFor(() => {
        assert.equal(
          screen.queryByText(/Chapter Best XI encountered an unexpected data issue/i),
          null,
        );
        assert.ok(screen.getByTestId('chronicle-chapter-best-xi-pitch'));
      });
    } finally {
      console.error = origError;
      resetLazyModuleFaults();
    }
  });

  test('sessionResetNonce clears unsaved drafts so restored chapters render and blur does not clobber IndexedDB', async () => {
    const initialChapter: ChronicleChapter = {
      id: 'ch-restore-1',
      clubScope: 'ajax',
      title: 'Original Title',
      kicker: '2026/27 · Start',
      pullQuote: '',
      startDate: '01/08/2026',
      endDate: '15/09/2026',
      body: 'Original body notes',
      sortOrder: 0,
      createdAt: '2026-09-15T10:00:00.000Z',
      updatedAt: '2026-09-15T10:00:00.000Z',
    };
    restoreDb = installInMemoryChronicleDb([initialChapter], []);

    const { rerender } = render(
      <WorkspaceSessionProvider isDemoMode={false} clubKey="ajax" sessionResetNonce={0}>
        <SaveChroniclePanel
          clubName="Ajax"
          saveDate="15/09/2026"
          players={[makePlayer()]}
          matches={[makeMatch()]}
          refreshToken="r-sess-0"
        />
      </WorkspaceSessionProvider>,
    );

    const titleInput = (await waitFor(() => {
      const el = screen.getByLabelText(/^Title$/i) as HTMLInputElement;
      assert.equal(el.value, 'Original Title');
      return el;
    })) as HTMLInputElement;

    // Edit title without blurring (marks dirtyRef.current = true)
    fireEvent.change(titleInput, { target: { value: 'Unsaved Stale Draft Title' } });
    assert.equal(titleInput.value, 'Unsaved Stale Draft Title');

    // Simulate backup restore replacing chapter in IndexedDB, then bumping sessionResetNonce
    await putChronicleChapter({
      ...initialChapter,
      title: 'Restored Backup Title',
      body: 'Restored backup body',
      updatedAt: '2026-09-16T10:00:00.000Z',
    });

    rerender(
      <WorkspaceSessionProvider isDemoMode={false} clubKey="ajax" sessionResetNonce={1}>
        <SaveChroniclePanel
          clubName="Ajax"
          saveDate="15/09/2026"
          players={[makePlayer()]}
          matches={[makeMatch()]}
          refreshToken="r-sess-0"
        />
      </WorkspaceSessionProvider>,
    );

    await waitFor(() => {
      const updatedTitle = screen.getByLabelText(/^Title$/i) as HTMLInputElement;
      const updatedBody = screen.getByLabelText(/^Narrative$/i) as HTMLTextAreaElement;
      assert.equal(updatedTitle.value, 'Restored Backup Title');
      assert.equal(updatedBody.value, 'Restored backup body');
    });

    // Blurring the title input after session reset must NOT overwrite IndexedDB with stale text
    fireEvent.blur(screen.getByLabelText(/^Title$/i));
    await new Promise((r) => setTimeout(r, 20));
    const storedAfterBlur = await listAllChronicleChapters();
    assert.equal(storedAfterBlur.length, 1);
    assert.equal(storedAfterBlur[0].title, 'Restored Backup Title');
    assert.equal(storedAfterBlur[0].body, 'Restored backup body');
  });

  test('sessionResetNonce and Demo Mode transitions reset All Clubs scope and selected career spell', async () => {
    const ajaxChapter: ChronicleChapter = {
      id: 'ch-ajax',
      clubScope: 'ajax',
      title: 'Ajax Spell',
      kicker: '2026/27 · Ajax',
      pullQuote: '',
      startDate: '01/08/2026',
      endDate: '15/09/2026',
      body: 'Ajax notes',
      sortOrder: 0,
      createdAt: '2026-09-15T10:00:00.000Z',
      updatedAt: '2026-09-15T10:00:00.000Z',
    };
    const psvChapter: ChronicleChapter = {
      id: 'ch-psv',
      clubScope: 'psv',
      title: 'PSV Spell',
      kicker: '2025/26 · PSV',
      pullQuote: '',
      startDate: '01/08/2025',
      endDate: '15/05/2026',
      body: 'PSV notes',
      sortOrder: 0,
      createdAt: '2026-05-15T10:00:00.000Z',
      updatedAt: '2026-05-15T10:00:00.000Z',
    };
    const ajaxSnap = createSaveHistoryPoint({
      saveName: 'ajax.fm',
      inGameDate: '15/09/2026',
      clubName: 'Ajax',
      leaguePosition: 1,
      points: 18,
      balanceNum: 25_000_000,
      players: [makePlayer()],
    });
    const psvSnap = createSaveHistoryPoint({
      saveName: 'psv.fm',
      inGameDate: '15/05/2026',
      clubName: 'PSV',
      leaguePosition: 2,
      points: 70,
      balanceNum: 20_000_000,
      players: [makePlayer()],
    });
    restoreDb = installInMemoryChronicleDb([ajaxChapter, psvChapter], [psvSnap, ajaxSnap]);

    const { rerender } = render(
      <WorkspaceSessionProvider isDemoMode={false} clubKey="ajax" sessionResetNonce={0}>
        <SaveChroniclePanel
          clubName="Ajax"
          saveDate="15/09/2026"
          players={[makePlayer()]}
          matches={[makeMatch()]}
          refreshToken="r-scope-0"
        />
      </WorkspaceSessionProvider>,
    );

    await waitFor(() => {
      assert.ok(screen.getByRole('button', { name: /All Clubs/i }));
    });

    // Switch to All Clubs scope
    const allClubsBtn = screen.getByRole('button', { name: /All Clubs/i });
    fireEvent.click(allClubsBtn);
    await waitFor(() => {
      assert.equal(allClubsBtn.getAttribute('aria-pressed'), 'true');
    });

    // Increment sessionResetNonce -> resets scope back to active club ('club')
    rerender(
      <WorkspaceSessionProvider isDemoMode={false} clubKey="ajax" sessionResetNonce={1}>
        <SaveChroniclePanel
          clubName="Ajax"
          saveDate="15/09/2026"
          players={[makePlayer()]}
          matches={[makeMatch()]}
          refreshToken="r-scope-0"
        />
      </WorkspaceSessionProvider>,
    );

    await waitFor(() => {
      const clubBtn = screen.getByRole('button', { name: /This Club/i });
      assert.equal(clubBtn.getAttribute('aria-pressed'), 'true');
      assert.equal(
        screen.getByRole('button', { name: /All Clubs/i }).getAttribute('aria-pressed'),
        'false',
      );
    });

    // Switch back to All Clubs and then enter Demo Mode -> Demo Mode resets scope and isolates real chapters
    fireEvent.click(screen.getByRole('button', { name: /All Clubs/i }));
    await waitFor(() => {
      assert.equal(
        screen.getByRole('button', { name: /All Clubs/i }).getAttribute('aria-pressed'),
        'true',
      );
    });

    rerender(
      <WorkspaceSessionProvider isDemoMode={true} clubKey="ajax" sessionResetNonce={1}>
        <SaveChroniclePanel
          clubName="Ajax"
          saveDate="15/09/2026"
          players={[makePlayer()]}
          matches={[makeMatch()]}
          refreshToken="r-scope-demo"
        />
      </WorkspaceSessionProvider>,
    );

    await waitFor(() => {
      assert.ok(screen.getByText(/Start First Chapter/i));
      assert.ok(screen.queryByDisplayValue('Ajax Spell') === null);
    });
  });

  test('in-flight persistChapter resolving after session transition does not mutate new session state or emit feedback', async () => {
    const initialChapter: ChronicleChapter = {
      id: 'ch-slow-1',
      clubScope: 'ajax',
      title: 'Before Slow Save',
      kicker: '2026/27 · Slow',
      pullQuote: '',
      startDate: '01/08/2026',
      endDate: '15/09/2026',
      body: 'Notes',
      sortOrder: 0,
      createdAt: '2026-09-15T10:00:00.000Z',
      updatedAt: '2026-09-15T10:00:00.000Z',
    };

    // Custom IndexedDB that holds the first putChapter transaction until released
    let releasePut: (() => void) | null = null;
    const prevIdb = globalThis.indexedDB;
    const chapterMap = new Map<string, ChronicleChapter>([[initialChapter.id, initialChapter]]);
    const fakeIdb = {
      open: () => {
        const db = {
          objectStoreNames: { contains: () => true },
          transaction: (_stores: string | string[]) => {
            const tx: Record<string, unknown> = {
              error: null,
              oncomplete: null as (() => void) | null,
              onerror: null as (() => void) | null,
              onabort: null as (() => void) | null,
              objectStore: (name: string) => ({
                indexNames: { contains: () => false },
                getAll: () => {
                  const req: Record<string, unknown> = {
                    result: name === CHRONICLE_CHAPTERS_STORE ? [...chapterMap.values()] : [],
                    onsuccess: null as (() => void) | null,
                    onerror: null as (() => void) | null,
                  };
                  queueMicrotask(() => {
                    (req.onsuccess as (() => void) | null)?.();
                    (tx.oncomplete as (() => void) | null)?.();
                  });
                  return req;
                },
                put: () => {
                  const req: Record<string, unknown> = {
                    result: undefined,
                    onsuccess: null as (() => void) | null,
                    onerror: null as (() => void) | null,
                  };
                  // Hold completion until test releases it (simulating slow IDB write that fails after session switch)
                  releasePut = () => {
                    tx.error = new DOMException('Delayed failure', 'AbortError');
                    (tx.onabort as (() => void) | null)?.();
                  };
                  return req;
                },
              }),
            };
            return tx;
          },
          close: () => {},
        };
        const req: Record<string, unknown> = { result: db };
        queueMicrotask(() => (req.onsuccess as (() => void) | null)?.());
        return req;
      },
    };
    Object.defineProperty(globalThis, 'indexedDB', {
      configurable: true,
      writable: true,
      value: fakeIdb,
    });
    restoreDb = () => {
      Object.defineProperty(globalThis, 'indexedDB', {
        configurable: true,
        writable: true,
        value: prevIdb,
      });
    };

    __resetFeedbackBusForTests();
    const toasts: FeedbackMessage[] = [];
    const offFeedback = subscribeFeedback((msg) => toasts.push(msg));

    try {
      const { rerender } = render(
        <WorkspaceSessionProvider isDemoMode={false} clubKey="ajax" sessionResetNonce={0}>
          <SaveChroniclePanel
            clubName="Ajax"
            saveDate="15/09/2026"
            players={[makePlayer()]}
            matches={[makeMatch()]}
            refreshToken="r-slow-0"
          />
        </WorkspaceSessionProvider>,
      );

      const titleInput = (await waitFor(() => {
        const el = screen.getByLabelText(/^Title$/i) as HTMLInputElement;
        assert.equal(el.value, 'Before Slow Save');
        return el;
      })) as HTMLInputElement;

      // Edit and blur to start an in-flight persistChapter write
      fireEvent.change(titleInput, { target: { value: 'In-Flight Old Session Edit' } });
      fireEvent.blur(titleInput);
      await waitFor(() => {
        assert.ok(releasePut !== null, 'Expected in-flight putChapter transaction');
      });

      // Transition into Demo Mode while old persistChapter is still in flight
      rerender(
        <WorkspaceSessionProvider isDemoMode={true} clubKey="ajax" sessionResetNonce={1}>
          <SaveChroniclePanel
            clubName="Ajax"
            saveDate="15/09/2026"
            players={[makePlayer()]}
            matches={[makeMatch()]}
            refreshToken="r-slow-1"
          />
        </WorkspaceSessionProvider>,
      );

      await waitFor(() => {
        assert.ok(screen.getByText(/Start First Chapter/i));
      });

      // Now complete the stale old-session putChapter with an error
      await act(async () => {
        releasePut?.();
        await Promise.resolve();
        await new Promise((r) => setTimeout(r, 20));
      });

      // Stale completion must NOT emit an error toast or restore old session chapters
      assert.equal(
        toasts.filter((t) => t.tone === 'error').length,
        0,
        'Stale persistChapter completion must not emit error feedback in the new session',
      );
      assert.ok(screen.getByText(/Start First Chapter/i));
    } finally {
      offFeedback();
      __resetFeedbackBusForTests();
    }
  });

  test('R905: SaveChroniclePanel emits chronicle_scope_changed, chronicle_spell_filter_changed, and chronicle_scope on exports without PII', async () => {
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    await initTelemetry(
      { posthogKey: 'phc_r905_chronicle_scope' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            captured.push({ event, properties });
          },
        }),
      },
    );

    const wrexhamSnap = {
      ...createSaveHistoryPoint({
        saveName: 'wrexham_1.fm',
        inGameDate: '01/08/2025',
        clubName: 'Wrexham AFC',
        divisionName: 'National League',
        seasonLabel: '2025/26',
        leaguePosition: 1,
        points: 98,
        balanceNum: 3_400_000,
        players: [makePlayer({ uid: 101, name: 'Paul Mullin', ability: 3.5 })],
      }),
      capturedAt: '2025-08-01T10:00:00.000Z',
    };
    const coventrySnap = {
      ...createSaveHistoryPoint({
        saveName: 'coventry_1.fm',
        inGameDate: '10/01/2029',
        clubName: 'Coventry City',
        divisionName: 'Championship',
        seasonLabel: '2028/29',
        leaguePosition: 7,
        points: 42,
        balanceNum: 8_500_000,
        players: [makePlayer({ uid: 201, name: 'Ben Sheaf', ability: 4.0 })],
      }),
      capturedAt: '2029-01-10T10:00:00.000Z',
    };

    const origCreateObjectURL = URL.createObjectURL;
    const origRevokeObjectURL = URL.revokeObjectURL;
    URL.createObjectURL = () => 'blob:chronicle-r905';
    URL.revokeObjectURL = () => {};

    restoreDb = installInMemoryChronicleDb([], [wrexhamSnap, coventrySnap]);
    try {
      render(
        <WorkspaceSessionProvider isDemoMode={false} clubKey="coventry city" sessionResetNonce={0}>
          <SaveChroniclePanel
            clubName="Coventry City"
            saveDate="10/01/2029"
            players={[makePlayer({ uid: 201, name: 'Ben Sheaf', ability: 4.0 })]}
            matches={[makeMatch({ date: '10/01/2029', opponent: 'Leeds' })]}
            refreshToken="r905-chronicle-telemetry"
          />
        </WorkspaceSessionProvider>,
      );

      await waitFor(() => {
        assert.ok(screen.getByRole('region', { name: 'Road to Here' }));
      });

      // Clicking already-active This Club does not emit
      fireEvent.click(screen.getByRole('button', { name: 'This Club' }));
      assert.equal(captured.filter((e) => e.event === 'chronicle_scope_changed').length, 0);

      // Switch to All Clubs
      fireEvent.click(screen.getByRole('button', { name: 'All Clubs' }));
      assert.deepEqual(
        captured.find((e) => e.event === 'chronicle_scope_changed'),
        {
          event: 'chronicle_scope_changed',
          properties: { app_version: '1.0.0', scope: 'all', spell_count: 2 },
        },
      );

      // Click spell card to select, then click again to deselect, then re-select and click Show all spells
      const roadRegion = screen.getByRole('region', { name: 'Road to Here' });
      const spellBtns = roadRegion.querySelectorAll('button');
      fireEvent.click(spellBtns[0]!);
      fireEvent.click(spellBtns[0]!);
      fireEvent.click(spellBtns[1]!);
      fireEvent.click(screen.getByRole('button', { name: /Show all spells/i }));

      const spellEvents = captured.filter((e) => e.event === 'chronicle_spell_filter_changed');
      assert.deepEqual(
        spellEvents.map((e) => e.properties),
        [
          {
            app_version: '1.0.0',
            action: 'selected',
            source: 'spell_card',
            is_current_club: false,
            spell_count: 2,
          },
          {
            app_version: '1.0.0',
            action: 'cleared',
            source: 'spell_card',
            is_current_club: false,
            spell_count: 2,
          },
          {
            app_version: '1.0.0',
            action: 'selected',
            source: 'spell_card',
            is_current_club: true,
            spell_count: 2,
          },
          {
            app_version: '1.0.0',
            action: 'cleared',
            source: 'reset_button',
            is_current_club: true,
            spell_count: 2,
          },
        ],
      );

      // Export in All Clubs scope -> chronicle_scope: 'all'
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /Export Chronicle HTML/i }));
        await harness.flushMicrotasks(8);
      });
      await waitFor(() => {
        assert.equal(captured.filter((e) => e.event === 'report_exported').length, 1);
      });
      assert.deepEqual(
        captured.find((e) => e.event === 'report_exported'),
        {
          event: 'report_exported',
          properties: {
            app_version: '1.0.0',
            report_kind: 'save_chronicle',
            format: 'html',
            chronicle_scope: 'all',
          },
        },
      );

      const serialized = JSON.stringify(captured);
      assert.doesNotMatch(serialized, /Wrexham|Coventry|Mullin|Sheaf/i);
    } finally {
      URL.createObjectURL = origCreateObjectURL;
      URL.revokeObjectURL = origRevokeObjectURL;
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });

  test('R906: All-Clubs export ignores active spell filter, keeps export enabled on empty filtered spell, and flushes dirty drafts before exporting', async () => {
    const wrexhamSnap = {
      ...createSaveHistoryPoint({
        saveName: 'wrexham.fm',
        inGameDate: '15/05/2026',
        clubName: 'Wrexham AFC',
        divisionName: 'National League',
        seasonLabel: '2025/26',
        leaguePosition: 1,
        points: 98,
        players: [makePlayer({ uid: 101, name: 'Paul Mullin', ability: 3.5 })],
      }),
      capturedAt: '2026-05-15T10:00:00.000Z',
    };
    const coventrySnap = {
      ...createSaveHistoryPoint({
        saveName: 'coventry.fm',
        inGameDate: '10/01/2029',
        clubName: 'Coventry City',
        divisionName: 'Championship',
        seasonLabel: '2028/29',
        leaguePosition: 7,
        points: 42,
        players: [makePlayer({ uid: 201, name: 'Ben Sheaf', ability: 4.0 })],
      }),
      capturedAt: '2029-01-10T10:00:00.000Z',
    };
    const wrexhamChapter: ChronicleChapter = {
      id: 'wrx-export-1',
      clubScope: 'wrexham_afc',
      title: 'Wrexham Title Run',
      kicker: '2025/26',
      pullQuote: '',
      body: 'Original Wrexham narrative.',
      startDate: '01/08/2025',
      endDate: '15/05/2026',
      sortOrder: 0,
      createdAt: '2025-08-01T10:00:00.000Z',
      updatedAt: '2026-05-15T10:00:00.000Z',
    };

    const blobs: string[] = [];
    const origCreateObjectURL = URL.createObjectURL;
    const origRevokeObjectURL = URL.revokeObjectURL;
    URL.createObjectURL = (blob: Blob | MediaSource) => {
      if (blob instanceof Blob) {
        void blob.text().then((txt) => blobs.push(txt));
      }
      return 'blob:r906-export';
    };
    URL.revokeObjectURL = () => {};

    restoreDb = installInMemoryChronicleDb([wrexhamChapter], [wrexhamSnap, coventrySnap]);
    try {
      // No players or matches so recapReport.hasData is false -> export relies on allChapters.length > 0
      render(
        <WorkspaceSessionProvider isDemoMode={false} clubKey="coventry city" sessionResetNonce={0}>
          <SaveChroniclePanel
            clubName="Coventry City"
            saveDate="10/01/2029"
            players={[]}
            matches={[]}
            refreshToken="r906-spell-export"
          />
        </WorkspaceSessionProvider>,
      );

      await waitFor(() => {
        assert.ok(screen.getByRole('region', { name: 'Road to Here' }));
      });

      // Switch to All Clubs, edit Wrexham chapter without blurring, then select empty Coventry spell
      fireEvent.click(screen.getByRole('button', { name: 'All Clubs' }));
      const titleInput = (await waitFor(() => screen.getByLabelText('Title'))) as HTMLInputElement;
      fireEvent.change(titleInput, { target: { value: 'Wrexham Updated Before Spell Switch' } });

      // Clicking Coventry spell persists the dirty Wrexham draft and filters list to 0 chapters
      const spellBtns = screen
        .getByRole('region', { name: 'Road to Here' })
        .querySelectorAll('button');
      fireEvent.click(spellBtns[1]!);

      await waitFor(() => {
        assert.ok(screen.getByText(/No chapters written for Coventry City yet/i));
      });

      // Verify Wrexham edit was persisted to IndexedDB
      const storedAfterSpell = await listAllChronicleChapters();
      assert.equal(storedAfterSpell[0]?.title, 'Wrexham Updated Before Spell Switch');

      // Export buttons remain enabled in All Clubs mode even though active spell has 0 chapters
      const htmlBtn = screen.getByRole('button', {
        name: /Export Chronicle HTML/i,
      }) as HTMLButtonElement;
      const mdBtn = screen.getByRole('button', { name: /Export Markdown/i }) as HTMLButtonElement;
      assert.equal(htmlBtn.disabled, false);
      assert.equal(mdBtn.disabled, false);

      await act(async () => {
        fireEvent.click(htmlBtn);
        await harness.flushMicrotasks(10);
      });
      await waitFor(() => {
        assert.equal(blobs.length, 1);
      });
      await act(async () => {
        fireEvent.click(mdBtn);
        await harness.flushMicrotasks(10);
      });
      await waitFor(() => {
        assert.equal(blobs.length, 2);
      });

      // Both HTML and Markdown include Wrexham's updated chapter and full Road to Here
      assert.match(blobs[0], /Wrexham Updated Before Spell Switch/);
      assert.match(blobs[0], /Road to Here/);
      assert.match(blobs[0], /Wrexham AFC/);
      assert.match(blobs[0], /Coventry City/);
      assert.match(blobs[1], /Wrexham Updated Before Spell Switch/);
      assert.match(blobs[1], /## Road to Here/);
    } finally {
      URL.createObjectURL = origCreateObjectURL;
      URL.revokeObjectURL = origRevokeObjectURL;
    }
  });

  test('R906: storage failure retains pending draft, warns on beforeunload, and overlays latest text on export', async () => {
    const ch1: ChronicleChapter = {
      id: 'fail-ch-1',
      clubScope: 'ajax',
      title: 'Stored Ajax Title',
      kicker: '2026/27',
      pullQuote: '',
      body: 'Stored Ajax body.',
      startDate: '01/08/2026',
      endDate: '15/05/2027',
      sortOrder: 0,
      createdAt: '2026-08-01T10:00:00.000Z',
      updatedAt: '2027-05-15T10:00:00.000Z',
    };
    const ch2: ChronicleChapter = {
      id: 'fail-ch-2',
      clubScope: 'psv',
      title: 'Stored PSV Title',
      kicker: '2025/26',
      pullQuote: '',
      body: 'Stored PSV body.',
      startDate: '01/08/2025',
      endDate: '15/05/2026',
      sortOrder: 0,
      createdAt: '2025-08-01T10:00:00.000Z',
      updatedAt: '2026-05-15T10:00:00.000Z',
    };

    const blobs: string[] = [];
    const origCreateObjectURL = URL.createObjectURL;
    const origRevokeObjectURL = URL.revokeObjectURL;
    URL.createObjectURL = (blob: Blob | MediaSource) => {
      if (blob instanceof Blob) {
        void blob.text().then((txt) => blobs.push(txt));
      }
      return 'blob:r906-fail';
    };
    URL.revokeObjectURL = () => {};

    const toasts: FeedbackMessage[] = [];
    const unsubFeedback = subscribeFeedback((evt) => {
      toasts.push(evt);
    });

    restoreDb = installInMemoryChronicleDb([ch1, ch2], [], { failPut: () => true });
    try {
      render(
        <WorkspaceSessionProvider isDemoMode={false} clubKey="ajax" sessionResetNonce={0}>
          <SaveChroniclePanel
            clubName="Ajax"
            saveDate="15/05/2027"
            players={[makePlayer()]}
            matches={[makeMatch()]}
            refreshToken="r906-storage-fail"
          />
        </WorkspaceSessionProvider>,
      );

      const titleInput = (await waitFor(() => screen.getByLabelText('Title'))) as HTMLInputElement;

      // Clean state -> beforeunload does not preventDefault
      const cleanEvent = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(cleanEvent);
      assert.equal(cleanEvent.defaultPrevented, false);

      // Edit chapter 1 without blurring -> dirty -> beforeunload warns
      fireEvent.change(titleInput, { target: { value: 'In-Memory Unpersisted Title' } });
      const dirtyEvent = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(dirtyEvent);
      assert.equal(dirtyEvent.defaultPrevented, true);

      // Switch to All Clubs -> putChapter fails, error toast shown, switch not blocked, state remains Unsaved
      fireEvent.click(screen.getByRole('button', { name: 'All Clubs' }));
      await waitFor(() => {
        assert.ok(toasts.some((t) => t.tone === 'error' && /Could not save chapter/i.test(t.text)));
      });
      assert.equal(
        screen.getByRole('button', { name: 'All Clubs' }).getAttribute('aria-pressed'),
        'true',
      );
      assert.ok(screen.getByText('Unsaved'));

      // beforeunload still warns because pendingDraftsRef is non-empty
      const afterSwitchEvent = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(afterSwitchEvent);
      assert.equal(afterSwitchEvent.defaultPrevented, true);

      // Export Markdown -> attempts flush (fails), still overlays latest in-memory draft text
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /Export Markdown/i }));
        await harness.flushMicrotasks(10);
      });
      await waitFor(() => {
        assert.ok(blobs.length >= 1);
      });
      assert.match(blobs[0], /In-Memory Unpersisted Title/);
      assert.match(blobs[0], /Stored PSV Title/);
    } finally {
      unsubFeedback();
      URL.createObjectURL = origCreateObjectURL;
      URL.revokeObjectURL = origRevokeObjectURL;
    }
  });

  test('R906: anchors past-spell chapter 1 & 2+ dates to spell bounds so Save Milestones match immediately, and Show all spells switches scope to All Clubs', async () => {
    const wrexhamSnap1 = {
      ...createSaveHistoryPoint({
        saveName: 'wrexham_1.fm',
        inGameDate: '01/08/2025',
        clubName: 'Wrexham AFC',
        divisionName: 'National League',
        seasonLabel: '2025/26',
        leaguePosition: 3,
        points: 18,
        balanceNum: 1_200_000,
        players: [makePlayer({ uid: 101, name: 'Paul Mullin', ability: 3.5 })],
      }),
      capturedAt: '2025-08-01T10:00:00.000Z',
    };
    const wrexhamSnap2 = {
      ...createSaveHistoryPoint({
        saveName: 'wrexham_2.fm',
        inGameDate: '15/05/2026',
        clubName: 'Wrexham AFC',
        divisionName: 'National League',
        seasonLabel: '2025/26',
        leaguePosition: 1,
        points: 98,
        balanceNum: 3_400_000,
        players: [makePlayer({ uid: 101, name: 'Paul Mullin', ability: 3.5 })],
      }),
      capturedAt: '2026-05-15T10:00:00.000Z',
    };
    const coventrySnap = {
      ...createSaveHistoryPoint({
        saveName: 'coventry_1.fm',
        inGameDate: '10/01/2029',
        clubName: 'Coventry City',
        divisionName: 'Championship',
        seasonLabel: '2028/29',
        leaguePosition: 7,
        points: 42,
        balanceNum: 8_500_000,
        players: [makePlayer({ uid: 201, name: 'Ben Sheaf', ability: 4.0 })],
      }),
      capturedAt: '2029-01-10T10:00:00.000Z',
    };

    restoreDb = installInMemoryChronicleDb([], [wrexhamSnap1, wrexhamSnap2, coventrySnap]);
    render(
      <WorkspaceSessionProvider isDemoMode={false} clubKey="coventry city" sessionResetNonce={0}>
        <SaveChroniclePanel
          clubName="Coventry City"
          saveDate="10/01/2029"
          players={[makePlayer({ uid: 201, name: 'Ben Sheaf', ability: 4.0 })]}
          matches={[makeMatch({ date: '10/01/2029', opponent: 'Leeds' })]}
          refreshToken="r906-past-spell-dates"
        />
      </WorkspaceSessionProvider>,
    );

    const roadRegion = await waitFor(() => screen.getByRole('region', { name: 'Road to Here' }));
    // Start in This Club scope, click current club spell card (Coventry), then click Show all spells -> switches to All Clubs
    assert.equal(
      screen.getByRole('button', { name: 'This Club' }).getAttribute('aria-pressed'),
      'true',
    );
    const spellBtns = roadRegion.querySelectorAll('button');
    fireEvent.click(spellBtns[1]!);
    const showAllBtn = await waitFor(() =>
      screen.getByRole('button', { name: /Show all spells/i }),
    );
    fireEvent.click(showAllBtn);
    await waitFor(() => {
      assert.equal(
        screen.getByRole('button', { name: 'All Clubs' }).getAttribute('aria-pressed'),
        'true',
      );
    });

    // Select past spell (Wrexham AFC) and create Chapter 1 -> anchored to 01/08/2025 .. 15/05/2026
    const wrexhamSpellBtn = screen
      .getByRole('region', { name: 'Road to Here' })
      .querySelectorAll('button')[0] as HTMLButtonElement;
    fireEvent.click(wrexhamSpellBtn);
    fireEvent.click(
      await waitFor(() => screen.getByRole('button', { name: /Start First Chapter/i })),
    );

    await waitFor(() => {
      assert.equal((screen.getByLabelText('Start Date') as HTMLInputElement).value, '01/08/2025');
      assert.equal((screen.getByLabelText('End Date') as HTMLInputElement).value, '15/05/2026');
    });
    assert.ok(screen.getByText(/Saved Snapshot · 2026-05-15/));
    assert.equal(screen.queryByText(/No snapshot matched in range/i), null);

    // Create Chapter 2 for the same past spell -> anchored to 15/05/2026 .. 15/05/2026 (matches snapshot immediately)
    fireEvent.click(screen.getByRole('button', { name: /Add Chapter/i }));
    await waitFor(() => {
      assert.equal((screen.getByLabelText('Start Date') as HTMLInputElement).value, '15/05/2026');
      assert.equal((screen.getByLabelText('End Date') as HTMLInputElement).value, '15/05/2026');
    });
    assert.ok(screen.getByText(/Saved Snapshot · 2026-05-15/));
    assert.equal(screen.queryByText(/No snapshot matched in range/i), null);
  });

  test('Road to Here spell cards, Chapter Timeline header, and Chapter Editor header wrap cleanly on mobile and 200% text scale', async () => {
    const wrexhamSnap = {
      ...createSaveHistoryPoint({
        saveName: 'wrexham_wrap.fm',
        inGameDate: '15/05/2026',
        clubName: 'Wrexham AFC',
        divisionName: 'National League',
        seasonLabel: '2025/26',
        leaguePosition: 1,
        points: 98,
        balanceNum: 3_400_000,
        players: [makePlayer({ uid: 101, name: 'Paul Mullin', ability: 3.5 })],
      }),
      capturedAt: '2026-05-15T10:00:00.000Z',
    };
    const arsenalSnap = {
      ...createSaveHistoryPoint({
        saveName: 'arsenal_wrap.fm',
        inGameDate: '15/05/2027',
        clubName: 'Arsenal',
        divisionName: 'Premier League',
        seasonLabel: '2026/27',
        leaguePosition: 1,
        points: 89,
        balanceNum: 90_000_000,
        players: [makePlayer({ uid: 201, name: 'Bukayo Saka', ability: 4.5 })],
      }),
      capturedAt: '2027-05-15T10:00:00.000Z',
    };

    const initialChapter: ChronicleChapter = {
      id: 'ch-wrap-1',
      clubScope: 'arsenal',
      title: 'Title Charge in North London',
      kicker: '2026/27 · Title',
      pullQuote: '',
      body: 'Unbeaten run at home.',
      startDate: '01/08/2026',
      endDate: '15/05/2027',
      sortOrder: 0,
      createdAt: '2027-05-15T10:00:00.000Z',
      updatedAt: '2027-05-15T10:00:00.000Z',
    };

    restoreDb = installInMemoryChronicleDb([initialChapter], [wrexhamSnap, arsenalSnap]);

    render(
      <WorkspaceSessionProvider isDemoMode={false} clubKey="arsenal" sessionResetNonce={0}>
        <SaveChroniclePanel
          clubName="Arsenal"
          saveDate="15/05/2027"
          players={[makePlayer({ uid: 201, name: 'Bukayo Saka', ability: 4.5 })]}
          matches={[makeMatch({ date: '15/05/2027', opponent: 'Chelsea' })]}
          refreshToken="wrap-test-1"
        />
      </WorkspaceSessionProvider>,
    );

    // 1. Road to Here spell card responsive min-w, wrapping top row, basis-[9rem] club block, unwrapped badges, wrapping footer
    const roadRegion = await waitFor(() => screen.getByRole('region', { name: 'Road to Here' }));
    const spellButtons = Array.from(roadRegion.querySelectorAll('button[aria-pressed]'));
    assert.equal(spellButtons.length, 2);
    const arsenalBtn = spellButtons[1] as HTMLButtonElement;
    assert.ok(arsenalBtn.classList.contains('min-w-0'));
    assert.ok(arsenalBtn.classList.contains('lg:min-w-[210px]'));
    assert.ok(!arsenalBtn.classList.contains('min-w-[210px]'));

    const clubNameEl = within(arsenalBtn).getByText('Arsenal');
    assert.ok(clubNameEl.classList.contains('break-words'));
    assert.equal(clubNameEl.getAttribute('title'), 'Arsenal');
    const divisionEl = within(arsenalBtn).getByText('Premier League');
    assert.equal(divisionEl.getAttribute('title'), 'Premier League');
    const clubBlock = clubNameEl.parentElement;
    assert.ok(clubBlock?.classList.contains('min-w-0'));

    const spellHeaderStack = clubBlock?.parentElement;
    assert.ok(spellHeaderStack?.classList.contains('flex-col'));
    assert.ok(spellHeaderStack?.classList.contains('min-w-0'));

    const currentBadge = within(arsenalBtn).getByText('Current Club');
    const badgeContainer = currentBadge.parentElement;
    assert.ok(badgeContainer?.classList.contains('flex-wrap'));
    assert.ok(badgeContainer?.classList.contains('items-center'));
    assert.ok(badgeContainer?.classList.contains('min-w-0'));
    assert.ok(badgeContainer?.classList.contains('max-w-full'));
    assert.ok(!badgeContainer?.classList.contains('shrink-0'));

    const seasonLabel = within(arsenalBtn).getByText('2026/27');
    const footerRow = seasonLabel.parentElement;
    assert.ok(footerRow?.classList.contains('flex-wrap'));
    assert.ok(footerRow?.classList.contains('gap-y-1'));

    // 2. Chapter Timeline kicker/date row wraps cleanly without shrink-0 date overflow
    const timelineRegion = screen.getByRole('region', { name: 'Chapter timeline' });
    const kickerEl = within(timelineRegion).getByText('2026/27 · Title');
    assert.ok(kickerEl.classList.contains('min-w-0'));
    const kickerRow = kickerEl.parentElement;
    assert.ok(kickerRow?.classList.contains('flex-wrap'));
    assert.ok(kickerRow?.classList.contains('gap-y-1'));
    const dateRangeEl = kickerRow?.children[1] as HTMLElement | undefined;
    assert.ok(dateRangeEl, 'Expected date range span');
    assert.ok(dateRangeEl.classList.contains('min-w-0'));
    assert.ok(dateRangeEl.classList.contains('max-w-full'));
    assert.ok(dateRangeEl.classList.contains('break-words'));
    assert.ok(!dateRangeEl.classList.contains('shrink-0'));

    // 3. Chapter Editor heading and save action group wrap cleanly
    const editorHeading = await waitFor(() =>
      screen.getByRole('heading', {
        level: 3,
        name: /Chapter Editor — Title Charge in North London/,
      }),
    );
    assert.ok(editorHeading.classList.contains('min-w-0'));
    assert.ok(editorHeading.classList.contains('break-words'));

    const saveBtn = screen.getByRole('button', { name: /Save Chapter/i });
    const actionGroup = saveBtn.parentElement;
    assert.ok(actionGroup?.classList.contains('flex-wrap'));
    assert.ok(actionGroup?.classList.contains('min-w-0'));
    assert.ok(actionGroup?.classList.contains('max-w-full'));
  });

  test('WCAG 2.2 SC 1.3.1 & 4.1.3: Road to Here renders h3 linked via aria-labelledby, career spells use role="group", and FilterResultsStatus stays quiet on mount then announces scope and spell changes', async () => {
    const ch1: ChronicleChapter = {
      id: 'ch-a11y-1',
      clubScope: 'arsenal',
      kicker: 'Chapter 1',
      title: 'North London Era',
      startDate: '01/08/2026',
      endDate: '31/05/2027',
      pullQuote: '',
      body: 'Title run',
      sortOrder: 0,
      createdAt: '2026-08-01T10:00:00.000Z',
      updatedAt: '2026-08-01T10:00:00.000Z',
    };
    const ch2: ChronicleChapter = {
      id: 'ch-a11y-2',
      clubScope: 'ajax',
      kicker: 'Chapter 2',
      title: 'Amsterdam Chapter',
      startDate: '01/08/2025',
      endDate: '31/05/2026',
      pullQuote: '',
      body: 'Eredivisie stint',
      sortOrder: 1,
      createdAt: '2025-08-01T10:00:00.000Z',
      updatedAt: '2025-08-01T10:00:00.000Z',
    };
    const snaps: SaveHistoryPoint[] = [
      {
        ...createSaveHistoryPoint({
          saveName: 'ajax_1.fm',
          inGameDate: '20/05/2026',
          clubName: 'Ajax',
          divisionName: 'Eredivisie',
          seasonLabel: '2025/26',
          leaguePosition: 1,
          points: 82,
          balanceNum: 45_000_000,
          players: [makePlayer({ uid: 101, name: 'Ajax Star', ability: 4.0 })],
        }),
        capturedAt: '2026-05-20T10:00:00.000Z',
      },
      {
        ...createSaveHistoryPoint({
          saveName: 'arsenal_1.fm',
          inGameDate: '20/05/2027',
          clubName: 'Arsenal',
          divisionName: 'Premier League',
          seasonLabel: '2026/27',
          leaguePosition: 2,
          points: 84,
          balanceNum: 120_000_000,
          players: [makePlayer({ uid: 202, name: 'Arsenal Star', ability: 4.5 })],
        }),
        capturedAt: '2027-05-20T10:00:00.000Z',
      },
    ];
    restoreDb = installInMemoryChronicleDb([ch1, ch2], snaps);

    render(
      <WorkspaceSessionProvider isDemoMode={false} clubKey="club:arsenal" sessionResetNonce={1}>
        <SaveChroniclePanel
          clubName="Arsenal"
          saveDate="20/05/2027"
          players={[makePlayer()]}
          matches={[makeMatch()]}
          refreshToken="a11y-road-to-here"
        />
      </WorkspaceSessionProvider>,
    );

    const statusRegion = screen.getByTestId('save-chronicle-filter-status');
    assert.equal(statusRegion.getAttribute('role'), 'status');
    assert.equal(statusRegion.getAttribute('aria-live'), 'polite');
    assert.equal(statusRegion.getAttribute('aria-atomic'), 'true');
    assert.equal(statusRegion.textContent, '', 'Chronicle status must stay quiet on initial mount');

    const roadHeading = await waitFor(() =>
      screen.getByRole('heading', { level: 3, name: 'Road to Here' }),
    );
    assert.ok(roadHeading.id, 'Road to Here heading must have a unique id');
    const roadSection = roadHeading.closest('section');
    assert.equal(roadSection?.getAttribute('aria-labelledby'), roadHeading.id);
    assert.equal(statusRegion.textContent, '', 'Initial async load must remain quiet');

    const spellsGroup = screen.getByRole('group', { name: 'Career spells filter' });
    const spellButtons = Array.from(
      spellsGroup.querySelectorAll('button[aria-pressed]'),
    ) as HTMLButtonElement[];
    assert.equal(spellButtons.length, 2);

    fireEvent.click(screen.getByRole('button', { name: 'All Clubs' }));
    await waitFor(() => {
      assert.match(statusRegion.textContent ?? '', /Showing 2 chapters across all clubs/i);
    });

    fireEvent.click(spellButtons[0]!);
    await waitFor(() => {
      assert.match(statusRegion.textContent ?? '', /Showing 1 chapter for /i);
    });
  });

  test('WCAG 2.2 SC 2.4.3: preserves keyboard focus when Show all spells unmounts', async () => {
    const ch1: ChronicleChapter = {
      id: 'ch-focus-1',
      clubScope: 'arsenal',
      kicker: 'Chapter 1',
      title: 'North London Era',
      startDate: '01/08/2026',
      endDate: '31/05/2027',
      pullQuote: '',
      body: 'Title run',
      sortOrder: 0,
      createdAt: '2026-08-01T10:00:00.000Z',
      updatedAt: '2026-08-01T10:00:00.000Z',
    };
    const ch2: ChronicleChapter = {
      id: 'ch-focus-2',
      clubScope: 'ajax',
      kicker: 'Chapter 2',
      title: 'Amsterdam Chapter',
      startDate: '01/08/2025',
      endDate: '31/05/2026',
      pullQuote: '',
      body: 'Eredivisie stint',
      sortOrder: 1,
      createdAt: '2025-08-01T10:00:00.000Z',
      updatedAt: '2025-08-01T10:00:00.000Z',
    };
    const snaps: SaveHistoryPoint[] = [
      {
        ...createSaveHistoryPoint({
          saveName: 'ajax_1.fm',
          inGameDate: '20/05/2026',
          clubName: 'Ajax',
          divisionName: 'Eredivisie',
          seasonLabel: '2025/26',
          leaguePosition: 1,
          points: 82,
          balanceNum: 45_000_000,
          players: [makePlayer({ uid: 101, name: 'Ajax Star', ability: 4.0 })],
        }),
        capturedAt: '2026-05-20T10:00:00.000Z',
      },
      {
        ...createSaveHistoryPoint({
          saveName: 'arsenal_1.fm',
          inGameDate: '20/05/2027',
          clubName: 'Arsenal',
          divisionName: 'Premier League',
          seasonLabel: '2026/27',
          leaguePosition: 2,
          points: 84,
          balanceNum: 120_000_000,
          players: [makePlayer({ uid: 202, name: 'Arsenal Star', ability: 4.5 })],
        }),
        capturedAt: '2027-05-20T10:00:00.000Z',
      },
    ];
    restoreDb = installInMemoryChronicleDb([ch1, ch2], snaps);

    render(
      <WorkspaceSessionProvider isDemoMode={false} clubKey="club:arsenal" sessionResetNonce={1}>
        <SaveChroniclePanel
          clubName="Arsenal"
          saveDate="20/05/2027"
          players={[makePlayer()]}
          matches={[makeMatch()]}
          refreshToken="a11y-focus-show-all-spells"
        />
      </WorkspaceSessionProvider>,
    );

    const spellsGroup = await waitFor(() =>
      screen.getByRole('group', { name: 'Career spells filter' }),
    );
    const spellButtons = Array.from(
      spellsGroup.querySelectorAll('button[aria-pressed]'),
    ) as HTMLButtonElement[];
    assert.equal(spellButtons.length, 2);

    // Filter to first spell so "Show all spells" button mounts
    fireEvent.click(spellButtons[0]!);
    const showAllSpellsBtn = await waitFor(() =>
      screen.getByRole('button', { name: 'Show all spells' }),
    );

    activateAndAssertFocusPreserved(showAllSpellsBtn, {
      label: 'SaveChroniclePanel Show all spells',
      expectTarget: (el) =>
        el === spellButtons[0] || el.textContent?.includes('All Clubs') === true,
      expectedDescription: 'previously active spell pill or All Clubs scope button',
    });
    assert.equal(screen.queryByRole('button', { name: 'Show all spells' }) === null, true);
  });
});
