/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import type { MatchLogEntry, PlayerRecord } from '../types/fm27.ts';
import {
  CHRONICLE_CHAPTERS_CLUB_INDEX,
  CHRONICLE_CHAPTERS_STORE,
  clearChronicleChapters,
  createSaveHistoryPoint,
  deleteChronicleChapter,
  listChronicleChapters,
  normalizeChronicleClubScope,
  putChronicleChapter,
  SAVE_CACHE_DB_VERSION,
  SAVE_CACHE_STORE,
  saveChronicleChaptersOrder,
  SNAPSHOT_HISTORY_STORE,
  type ChronicleChapter,
} from '../services/saveCache.ts';
import { openSaveCacheDb } from '../services/saveCacheDb.ts';
import { buildSeasonRecapReport } from './seasonRecapAwards.ts';
import {
  buildSaveChronicleExportPayload,
  createDraftChronicleChapter,
  enrichChronicleChapters,
  selectCareerClubSpells,
} from './saveChronicle.ts';
import {
  buildChronicleExportFilename,
  buildSaveChronicleHtml,
  buildSaveChronicleMarkdown,
  buildSeasonRecapHtml,
  buildSeasonRecapMarkdown,
  escapeHtml,
} from './chronicleExport.ts';
import {
  buildReportCardModel,
  buildReportCsv,
  buildReportRows,
  REPORT_KINDS,
  REPORT_LABELS,
} from './reportExport.ts';

function makePlayer(overrides: Partial<PlayerRecord> = {}): PlayerRecord {
  return {
    id: 'p1',
    uid: 1001,
    number: 9,
    name: 'Jorrel Hato',
    age: 20,
    position: 'DLC',
    ability: 4.0,
    potential: 5.0,
    wagePw: 25_000,
    expires: '30/06/2029',
    marketValue: 35_000_000,
    nation: 'Netherlands',
    personality: 'Model Citizen',
    status: 'Starter',
    ipRole: 'Ball Playing Defender',
    oopRole: 'Stopper',
    condition: 96,
    morale: 'Superb',
    apps: '32',
    minutes: 2800,
    goals: 4,
    xG: 2.8,
    xGPer90: 0.09,
    assists: 7,
    xA: 4.9,
    xAPer90: 0.16,
    drbPer90: 1.2,
    prPassesPer90: 6.4,
    hdrPct: 74,
    intPer90: 2.1,
    tckPct: 82,
    rating: 7.64,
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
    xGFor: 3.1,
    xGAgainst: 0.3,
    possession: 64,
    shotsFor: '21 (10)',
    shotsAgainst: '4 (1)',
    cccFor: 4,
    cccAgainst: 0,
    passCompletion: 88,
    goalTimeline: '',
    potm: 'Jorrel Hato',
    defensiveWatchpoints: '',
    tacticalAudit: '',
    ...overrides,
  };
}

/**
 * Minimal in-memory IndexedDB mock that simulates v2 -> v3 upgrade while
 * preserving existing parsed_saves and snapshot_history records.
 */
function installMockIndexedDb(initialVersion = 2) {
  let currentVersion = initialVersion;
  const stores = new Map<string, Map<string, unknown>>([
    [
      SAVE_CACHE_STORE,
      new Map([
        [
          'existing-save',
          { key: 'existing-save', cachedAt: '2026-08-01T00:00:00Z', payload: { ok: true } },
        ],
      ]),
    ],
    [
      SNAPSHOT_HISTORY_STORE,
      new Map([
        [
          'snap-1',
          { cacheKey: 'snap-1', clubName: 'Ajax', capturedAt: '2026-08-01T00:00:00Z', players: [] },
        ],
      ]),
    ],
  ]);
  const storeIndexes = new Map<string, Set<string>>([
    [SAVE_CACHE_STORE, new Set(['by_cached_at'])],
    [SNAPSHOT_HISTORY_STORE, new Set(['by_captured_at'])],
  ]);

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

  function makeStoreHandle(name: string) {
    const map = stores.get(name)!;
    const indexes = storeIndexes.get(name) ?? new Set<string>();
    return {
      indexNames: { contains: (idx: string) => indexes.has(idx) },
      createIndex: (idx: string) => {
        indexes.add(idx);
        storeIndexes.set(name, indexes);
        return {};
      },
      get: (k: string) => makeReq(() => map.get(String(k))),
      getAll: () => makeReq(() => [...map.values()].map((v) => structuredClone(v))),
      getAllKeys: () => makeReq(() => [...map.keys()]),
      count: () => makeReq(() => map.size),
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
    objectStoreNames: { contains: (name: string) => stores.has(name) },
    createObjectStore: (name: string) => {
      if (!stores.has(name)) stores.set(name, new Map());
      if (!storeIndexes.has(name)) storeIndexes.set(name, new Set());
      return makeStoreHandle(name);
    },
    transaction: (storeNames: string | string[]) => {
      const names = Array.isArray(storeNames) ? storeNames : [storeNames];
      const tx = {
        error: null as DOMException | null,
        oncomplete: null as ((ev: Event) => void) | null,
        onerror: null as ((ev: Event) => void) | null,
        onabort: null as ((ev: Event) => void) | null,
        objectStore: (n: string) => {
          if (!names.includes(n) || !stores.has(n)) throw new Error(`Missing store ${n}`);
          return makeStoreHandle(n);
        },
      };
      setTimeout(() => tx.oncomplete?.({ target: tx } as unknown as Event), 0);
      return tx;
    },
    close: () => {},
  };

  const prev = (globalThis as Record<string, unknown>).indexedDB;
  (globalThis as Record<string, unknown>).indexedDB = {
    open: (_name: string, version?: number) => {
      const req = {
        result: db as unknown as IDBDatabase,
        transaction: {
          objectStore: (n: string) => makeStoreHandle(n),
        } as unknown as IDBTransaction,
        onupgradeneeded: null as ((ev: Event) => void) | null,
        onsuccess: null as ((ev: Event) => void) | null,
        onerror: null as ((ev: Event) => void) | null,
        onblocked: null as ((ev: Event) => void) | null,
      };
      queueMicrotask(() => {
        if (typeof version === 'number' && version > currentVersion) {
          currentVersion = version;
          req.onupgradeneeded?.({ target: req } as unknown as Event);
        }
        req.onsuccess?.({ target: req } as unknown as Event);
      });
      return req;
    },
  };

  return {
    stores,
    restore: () => {
      if (prev === undefined) delete (globalThis as Record<string, unknown>).indexedDB;
      else (globalThis as Record<string, unknown>).indexedDB = prev;
    },
  };
}

test('R370: IndexedDB v2 -> v3 upgrade creates chronicle_chapters without deleting parsed_saves or snapshot_history', async () => {
  assert.equal(SAVE_CACHE_DB_VERSION, 4);
  const mock = installMockIndexedDb(2);
  try {
    const db = await openSaveCacheDb();
    assert.ok(db, 'Expected IndexedDB to open cleanly');
    assert.equal(db.objectStoreNames.contains(SAVE_CACHE_STORE), true);
    assert.equal(db.objectStoreNames.contains(SNAPSHOT_HISTORY_STORE), true);
    assert.equal(db.objectStoreNames.contains(CHRONICLE_CHAPTERS_STORE), true);
    assert.equal(mock.stores.get(SAVE_CACHE_STORE)?.has('existing-save'), true);
    assert.equal(mock.stores.get(SNAPSHOT_HISTORY_STORE)?.has('snap-1'), true);
    db.close();
  } finally {
    mock.restore();
  }
});

test('R370: chronicle_chapters CRUD supports create, edit, reorder, club scope isolation, and delete', async () => {
  const mock = installMockIndexedDb(2);
  try {
    await openSaveCacheDb();
    const ch1 = createDraftChronicleChapter({
      clubName: 'Ajax',
      existingCount: 0,
      defaultStartDate: '01/07/2026',
      defaultEndDate: '31/05/2027',
    });
    ch1.title = 'The Youth Reset';
    ch1.kicker = '2026/27 · Rebuild';
    ch1.pullQuote = 'We trusted three academy graduates.';

    const ch2 = createDraftChronicleChapter({
      clubName: 'Ajax',
      existingCount: 1,
      defaultStartDate: '01/07/2027',
      defaultEndDate: '31/05/2028',
    });
    ch2.title = 'European Breakthrough';

    const otherClub = createDraftChronicleChapter({
      clubName: 'PSV',
      existingCount: 0,
    });
    otherClub.title = 'Rival Story';

    assert.equal(await putChronicleChapter(ch1), true);
    assert.equal(await putChronicleChapter(ch2), true);
    assert.equal(await putChronicleChapter(otherClub), true);

    const ajaxChapters = await listChronicleChapters('Ajax');
    assert.equal(ajaxChapters.length, 2);
    assert.equal(ajaxChapters[0].title, 'The Youth Reset');
    assert.equal(ajaxChapters[1].title, 'European Breakthrough');

    // Reorder chapters
    assert.equal(await saveChronicleChaptersOrder('Ajax', [ch2.id, ch1.id]), true);
    const reordered = await listChronicleChapters('Ajax');
    assert.equal(reordered[0].id, ch2.id);
    assert.equal(reordered[1].id, ch1.id);

    // Edit chapter
    await putChronicleChapter({ ...ch1, title: 'The Youth Reset (Edited)' });
    const afterEdit = await listChronicleChapters('Ajax');
    assert.equal(afterEdit.find((c) => c.id === ch1.id)?.title, 'The Youth Reset (Edited)');

    // Delete chapter
    assert.equal(await deleteChronicleChapter(ch1.id), true);
    const afterDelete = await listChronicleChapters('Ajax');
    assert.equal(afterDelete.length, 1);
    assert.equal(afterDelete[0].id, ch2.id);

    // PSV chapter remains untouched
    const psvChapters = await listChronicleChapters('PSV');
    assert.equal(psvChapters.length, 1);

    // Club-scoped clear
    assert.equal(await clearChronicleChapters('Ajax'), true);
    assert.equal((await listChronicleChapters('Ajax')).length, 0);
    assert.equal((await listChronicleChapters('PSV')).length, 1);
    assert.equal(normalizeChronicleClubScope('  KVV Zelzate!  '), 'kvv_zelzate');
    const { normalizeChronicleClubScope: normalizeLeaf } = await import('./chronicleScope.ts');
    assert.equal(normalizeLeaf('  KVV Zelzate!  '), 'kvv_zelzate');
    assert.equal(normalizeLeaf('   '), 'default_club');
  } finally {
    mock.restore();
  }
});

test('R370: enrichChronicleChapters auto-detects milestones and enforces zero raw CA/PA', () => {
  const snapStart = createSaveHistoryPoint({
    saveName: 'ajax_aug.fm',
    inGameDate: '01/08/2026',
    clubName: 'Ajax',
    balanceNum: 12_000_000,
    leaguePosition: 6,
    played: 2,
    won: 1,
    drawn: 0,
    lost: 1,
    points: 3,
    goalsFor: 3,
    goalsAgainst: 2,
    players: [
      makePlayer({ uid: 1001, name: 'Jorrel Hato', ability: 4.0 }),
      makePlayer({
        uid: 1002,
        name: 'Steven Bergwijn',
        position: 'AML',
        ability: 3.5,
        marketValue: 22_500_000,
      }),
    ],
  });

  const snapEnd = createSaveHistoryPoint({
    saveName: 'ajax_may.fm',
    inGameDate: '18/05/2027',
    clubName: 'Ajax',
    balanceNum: 30_400_000,
    leaguePosition: 2,
    played: 34,
    won: 22,
    drawn: 5,
    lost: 7,
    points: 71,
    goalsFor: 68,
    goalsAgainst: 31,
    players: [
      makePlayer({ uid: 1001, name: 'Jorrel Hato', ability: 4.5 }),
      makePlayer({
        uid: 1003,
        name: 'Mika Godts',
        position: 'AML',
        ability: 4.5,
        marketValue: 4_200_000,
      }),
    ],
  });

  const matches: MatchLogEntry[] = [
    makeMatch({ id: 'm1', date: '15/09/2026', opponent: 'NEC', score: '5-0', result: 'W' }),
    makeMatch({ id: 'm2', date: '22/09/2026', opponent: 'AZ', score: '2-0', result: 'W' }),
    makeMatch({ id: 'm3', date: '01/10/2026', opponent: 'Feyenoord', score: '1-1', result: 'D' }),
    makeMatch({ id: 'm4', date: '10/10/2026', opponent: 'Utrecht', score: '3-0', result: 'W' }),
    // Friendly should be ignored
    makeMatch({
      id: 'm5',
      date: '12/08/2026',
      opponent: 'Friendly FC',
      competition: 'Friendly',
      score: '9-0',
      result: 'W',
    }),
  ];

  const chapter: ChronicleChapter = {
    id: 'ch-1',
    clubScope: 'ajax',
    title: 'The Youth Reset',
    kicker: '2026/27 · Rebuild',
    pullQuote: 'We trusted academy graduates.',
    body: 'Committed to a 4-2-3-1 high-press.',
    startDate: '01/07/2026',
    endDate: '31/05/2027',
    sortOrder: 0,
    createdAt: '2026-08-01T00:00:00Z',
    updatedAt: '2027-05-18T00:00:00Z',
  };

  const enriched = enrichChronicleChapters({
    clubName: 'Ajax',
    chapters: [chapter],
    snapshots: [snapEnd, snapStart],
    matches,
    currencySymbol: '€',
  });

  assert.equal(enriched.length, 1);
  const item = enriched[0];
  assert.equal(item.snapshotCount, 2);
  assert.deepEqual(item.leaguePositionSwing, { from: 6, to: 2, delta: 4 });
  assert.equal(item.longestUnbeatenRun, 4);
  assert.equal(item.biggestWin?.opponent, 'NEC');
  assert.equal(item.biggestWin?.score, '5-0');
  assert.equal(item.record.cleanSheets, 3);
  assert.equal(item.arrivals.length, 1);
  assert.equal(item.arrivals[0].name, 'Mika Godts');
  assert.equal(item.arrivals[0].abilityStars, '4.5★');
  assert.equal(item.departures.length, 1);
  assert.equal(item.departures[0].name, 'Steven Bergwijn');
  assert.equal(item.balanceChange?.delta, 18_400_000);
  assert.ok(
    item.milestones.some((m) => m.id === 'league_swing' && /Climbed 4 places/.test(m.label)),
  );
  assert.ok(
    item.milestones.some((m) => m.id === 'unbeaten_run' && /4-Match Unbeaten Run/.test(m.label)),
  );
  assert.ok(item.milestones.some((m) => m.id === 'biggest_win' && /5-0 vs NEC/.test(m.label)));
  assert.ok(item.milestones.some((m) => m.id === 'clean_sheets' && /3 Clean Sheets/.test(m.label)));
  assert.ok(
    item.milestones.some(
      (m) => m.id === 'squad_turnover' && /1 Arrival · 1 Departure/.test(m.label),
    ),
  );
  assert.ok(item.milestones.some((m) => m.id === 'balance_change' && /€/.test(m.label)));

  const serialized = JSON.stringify(item);
  assert.doesNotMatch(serialized, /\b(rawCa|rawPa|currentAbility|potentialAbility)\b/i);
});

test('R370: HTML exports escape malicious strings, stay offline self-contained, and Markdown formats cleanly with zero raw CA/PA', () => {
  assert.equal(
    escapeHtml(`<script>alert("x'&")</script>`),
    '&lt;script&gt;alert(&quot;x&#39;&amp;&quot;)&lt;/script&gt;',
  );

  const xssClub = 'Ajax <script>alert(1)</script>';
  const players = [
    makePlayer({ name: 'Jorrel <img onerror=alert(2)> Hato', goals: 12, xG: 8.4, rating: 7.64 }),
  ];
  const matches = [makeMatch({ opponent: 'NEC "Rivals"' })];
  const recap = buildSeasonRecapReport({
    clubName: xssClub,
    saveDate: '18/05/2027',
    players,
    matches,
    currencySymbol: '€',
    isFastSync: false,
  });

  const recapHtml = buildSeasonRecapHtml(recap);
  assert.doesNotMatch(recapHtml, /<script>alert\(1\)<\/script>/i);
  assert.doesNotMatch(recapHtml, /<img onerror=/i);
  assert.match(recapHtml, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(recapHtml, /<style>/);
  assert.doesNotMatch(
    recapHtml,
    /https?:\/\//i,
    'Offline HTML export must make zero external network requests',
  );
  assert.doesNotMatch(recapHtml, /\b(CA|PA)\s*[:=]\s*\d+/);

  const recapMd = buildSeasonRecapMarkdown(recap);
  assert.match(recapMd, /# Ajax <script>alert\(1\)<\/script> — Season Recap & Awards/);
  assert.match(recapMd, /## Competitive Record/);
  assert.match(recapMd, /## Season Awards/);
  assert.doesNotMatch(recapMd, /\b(rawCa|rawPa|CA\/PA)\b/i);

  const chapter: ChronicleChapter = {
    id: 'ch-xss',
    clubScope: 'ajax',
    title: '<b>Bold Era</b>',
    kicker: '2026/27',
    pullQuote: 'Quote with <script>evil()</script>',
    body: 'Paragraph 1\n\nParagraph 2 with "quotes" & <tags>',
    startDate: '',
    endDate: '',
    sortOrder: 0,
    createdAt: '2026-08-01T00:00:00Z',
    updatedAt: '2027-05-18T00:00:00Z',
  };
  const enriched = enrichChronicleChapters({
    clubName: xssClub,
    chapters: [chapter],
    snapshots: [],
    matches,
    recapReport: recap,
    currencySymbol: '€',
  });

  const chronicleHtml = buildSaveChronicleHtml({
    clubName: xssClub,
    saveDate: '18/05/2027',
    chapters: enriched,
    recap,
  });
  assert.doesNotMatch(chronicleHtml, /<script>evil\(\)<\/script>/i);
  assert.doesNotMatch(chronicleHtml, /<b>Bold Era<\/b>/i);
  assert.match(chronicleHtml, /&lt;b&gt;Bold Era&lt;\/b&gt;/);
  assert.doesNotMatch(chronicleHtml, /https?:\/\//i);

  const chronicleMd = buildSaveChronicleMarkdown({
    clubName: 'Ajax',
    saveDate: '18/05/2027',
    chapters: enriched,
    recap,
  });
  assert.match(chronicleMd, /# Ajax — Save Chronicle/);
  assert.match(chronicleMd, /## <b>Bold Era<\/b>/);
  assert.match(chronicleMd, /> "Quote with <script>evil\(\)<\/script>"/);

  assert.equal(
    buildChronicleExportFilename('Ajax Amsterdam', '18/05/2027', 'save-chronicle', 'html'),
    'fm27-ajax-amsterdam-18-05-2027-save-chronicle.html',
  );
  assert.equal(
    buildChronicleExportFilename('Ajax', '18/05/2027', 'season-recap', 'md'),
    'fm27-ajax-18-05-2027-season-recap.md',
  );

  // REPORT_KINDS and reportExport integration
  assert.ok(REPORT_KINDS.includes('season_recap'));
  assert.ok(REPORT_KINDS.includes('save_chronicle'));
  assert.equal(REPORT_LABELS.season_recap, 'Season Recap');
  assert.equal(REPORT_LABELS.save_chronicle, 'Save Chronicle');

  const recapRows = buildReportRows('season_recap', {
    clubName: 'Ajax',
    saveDate: '18/05/2027',
    players,
    matches,
    seasonRecap: recap,
  });
  assert.equal(recapRows[0][0], 'Award');
  assert.ok(recapRows.length > 1);

  const chronicleRows = buildReportRows('save_chronicle', {
    clubName: 'Ajax',
    saveDate: '18/05/2027',
    players,
    matches,
    chronicleChapters: enriched,
  });
  assert.equal(chronicleRows[0][0], 'Chapter');
  assert.equal(chronicleRows.length, 2);

  const recapCard = buildReportCardModel(
    { clubName: 'Ajax', saveDate: '18/05/2027', players, matches, seasonRecap: recap },
    'season_recap',
  );
  assert.equal(recapCard.title, 'Season Recap report');

  const chronicleCard = buildReportCardModel(
    { clubName: 'Ajax', saveDate: '18/05/2027', players, matches, chronicleChapters: enriched },
    'save_chronicle',
  );
  assert.equal(chronicleCard.title, 'Save Chronicle report');

  const csv = buildReportCsv('save_chronicle', {
    clubName: 'Ajax',
    saveDate: '18/05/2027',
    players,
    matches,
    chronicleChapters: enriched,
  });
  assert.match(csv, /Chapter,Kicker,Date Range/);
});

test('R541: binary-search date slicing handles exact boundaries, open bounds, inverted ranges, unparseable dates, and snapshot tie-breaking', () => {
  const snapInvalid = {
    ...createSaveHistoryPoint({
      saveName: 'ajax_invalid.fm',
      inGameDate: 'not-a-date',
      clubName: 'Ajax',
      leaguePosition: 10,
      players: [makePlayer({ uid: 1001 })],
    }),
    capturedAt: '2026-07-01T00:00:00Z',
  };
  const snapSameDayLate = {
    ...createSaveHistoryPoint({
      saveName: 'ajax_aug_late.fm',
      inGameDate: '01/08/2026',
      clubName: 'Ajax',
      leaguePosition: 4,
      balanceNum: 15_000_000,
      players: [makePlayer({ uid: 1001 }), makePlayer({ uid: 1002, name: 'Late Arrival' })],
    }),
    capturedAt: '2026-08-01T20:00:00Z',
  };
  const snapSameDayEarly = {
    ...createSaveHistoryPoint({
      saveName: 'ajax_aug_early.fm',
      inGameDate: '01/08/2026',
      clubName: 'Ajax',
      leaguePosition: 8,
      balanceNum: 10_000_000,
      players: [makePlayer({ uid: 1001 })],
    }),
    capturedAt: '2026-08-01T08:00:00Z',
  };
  const snapSep = {
    ...createSaveHistoryPoint({
      saveName: 'ajax_sep.fm',
      inGameDate: '15/09/2026',
      clubName: 'Ajax',
      leaguePosition: 2,
      balanceNum: 20_000_000,
      players: [makePlayer({ uid: 1001 }), makePlayer({ uid: 1002, name: 'Late Arrival' })],
    }),
    capturedAt: '2026-09-15T12:00:00Z',
  };

  const matches: MatchLogEntry[] = [
    makeMatch({ id: 'm-invalid', date: 'unknown', opponent: 'Unknown FC', score: '1-0' }),
    makeMatch({ id: 'm-aug', date: '01/08/2026', opponent: 'Aug FC', score: '2-0' }),
    makeMatch({ id: 'm-sep', date: '15/09/2026', opponent: 'Sep FC', score: '3-0' }),
    makeMatch({ id: 'm-oct', date: '20/10/2026', opponent: 'Oct FC', score: '4-0' }),
  ];

  const makeChapter = (
    id: string,
    startDate: string,
    endDate: string,
    sortOrder: number,
  ): ChronicleChapter => ({
    id,
    clubScope: 'ajax',
    title: id,
    kicker: id,
    pullQuote: '',
    body: '',
    startDate,
    endDate,
    sortOrder,
    createdAt: `2026-08-0${sortOrder + 1}T00:00:00Z`,
    updatedAt: `2026-08-0${sortOrder + 1}T00:00:00Z`,
  });

  const chapters: ChronicleChapter[] = [
    makeChapter('exact-single-day', '01/08/2026', '01/08/2026', 0),
    makeChapter('open-both', '', '', 1),
    makeChapter('open-end', '15/09/2026', '', 2),
    makeChapter('open-start', '', '15/09/2026', 3),
    makeChapter('inverted', '20/10/2026', '01/08/2026', 4),
  ];

  const enriched = enrichChronicleChapters({
    clubName: 'Ajax',
    chapters,
    snapshots: [snapSep, snapSameDayLate, snapInvalid, snapSameDayEarly],
    matches,
    currencySymbol: '€',
  });

  const byId = new Map(enriched.map((e) => [e.chapter.id, e]));

  // Exact single-day range includes both same-day snapshots ordered by capturedAt (8th -> 4th = +4)
  const exact = byId.get('exact-single-day')!;
  assert.equal(exact.snapshotCount, 2);
  assert.deepEqual(exact.leaguePositionSwing, { from: 8, to: 4, delta: 4 });
  assert.equal(exact.record.played, 1);
  assert.equal(exact.biggestWin?.opponent, 'Aug FC');

  // Open-both includes unparseable date entries too (all 4 snapshots, all 4 matches)
  const openBoth = byId.get('open-both')!;
  assert.equal(openBoth.snapshotCount, 4);
  assert.equal(openBoth.record.played, 4);

  // Open-end (startDate set, endDate empty) excludes unparseable dates
  const openEnd = byId.get('open-end')!;
  assert.equal(openEnd.snapshotCount, 1);
  assert.equal(openEnd.record.played, 2);

  // Open-start (startDate empty, endDate set) excludes unparseable dates
  const openStart = byId.get('open-start')!;
  assert.equal(openStart.snapshotCount, 3);
  assert.equal(openStart.record.played, 2);

  // Inverted range returns empty slices
  const inverted = byId.get('inverted')!;
  assert.equal(inverted.snapshotCount, 0);
  assert.equal(inverted.record.played, 0);
});

test('R548: enrichChronicleChapters breaks equal-margin biggestWin ties by higher goalsFor without preferring away wins', () => {
  const chapter: ChronicleChapter = {
    id: 'ch-tie',
    clubScope: 'ajax',
    title: 'Tie-Break Chapter',
    kicker: '2026/27',
    pullQuote: '',
    body: '',
    startDate: '01/08/2026',
    endDate: '31/12/2026',
    sortOrder: 0,
    createdAt: '2026-08-01T00:00:00Z',
    updatedAt: '2026-12-31T00:00:00Z',
  };

  // Same margin (3) and same goalsFor (3): keeps earlier home win (preferAwayWinOnMarginTie: false)
  const sameGfMatches: MatchLogEntry[] = [
    makeMatch({
      id: 'h1',
      date: '10/09/2026',
      opponent: 'Home Victim',
      venue: 'H',
      score: '3-0',
      result: 'W',
    }),
    makeMatch({
      id: 'a1',
      date: '20/09/2026',
      opponent: 'Away Victim',
      venue: 'A',
      score: '3-0',
      result: 'W',
    }),
  ];
  const [resSameGf] = enrichChronicleChapters({
    clubName: 'Ajax',
    chapters: [chapter],
    snapshots: [],
    matches: sameGfMatches,
  });
  assert.equal(resSameGf.biggestWin?.opponent, 'Home Victim');
  assert.equal(resSameGf.biggestWin?.margin, 3);

  // Same margin (3), higher goalsFor (4-1 vs 3-0): higher goalsFor wins
  const higherGfMatches: MatchLogEntry[] = [
    ...sameGfMatches,
    makeMatch({
      id: 'h2',
      date: '30/09/2026',
      opponent: 'High Score FC',
      venue: 'H',
      score: '4-1',
      result: 'W',
    }),
  ];
  const [resHigherGf] = enrichChronicleChapters({
    clubName: 'Ajax',
    chapters: [chapter],
    snapshots: [],
    matches: higherGfMatches,
  });
  assert.equal(resHigherGf.biggestWin?.opponent, 'High Score FC');
  assert.equal(resHigherGf.biggestWin?.score, '4-1');
  assert.equal(resHigherGf.biggestWin?.margin, 3);
});

test('R738: enrichChronicleChapters excludes onTrial players from transfers and clears capped/unset/zero marketValueLabel', () => {
  const chapter: ChronicleChapter = {
    id: 'ch-r738',
    clubScope: 'ajax',
    title: 'Clean Transfer Chronicle',
    kicker: '2026/27',
    pullQuote: '',
    body: '',
    startDate: '01/08/2026',
    endDate: '31/12/2026',
    sortOrder: 0,
    createdAt: '2026-08-01T00:00:00Z',
    updatedAt: '2026-12-31T00:00:00Z',
  };

  const earlySnap = {
    ...createSaveHistoryPoint({
      saveName: 'ajax_early.fm',
      inGameDate: '01/08/2026',
      clubName: 'Ajax',
      players: [
        makePlayer({ uid: 1, name: 'Core Captain', marketValue: 5_000_000 }),
        makePlayer({
          uid: 2,
          name: 'Departing Trialist',
          onTrial: true,
          marketValue: 1_000_000,
        }),
        makePlayer({
          uid: 3,
          name: 'Departing Unset',
          marketValue: 2_000_000,
          marketValueState: 'unset',
        }),
      ],
    }),
    capturedAt: '2026-08-01T10:00:00Z',
  };

  const lateSnap = {
    ...createSaveHistoryPoint({
      saveName: 'ajax_late.fm',
      inGameDate: '31/12/2026',
      clubName: 'Ajax',
      players: [
        makePlayer({ uid: 1, name: 'Core Captain', marketValue: 5_000_000 }),
        makePlayer({
          uid: 4,
          name: 'Arriving Trialist',
          onTrial: true,
          marketValue: 2_000_000,
        }),
        makePlayer({
          uid: 5,
          name: 'Capped Academy Star',
          marketValue: 300_000_000,
          marketValueState: 'capped',
        }),
        makePlayer({
          uid: 6,
          name: 'Zero State Signing',
          marketValue: 1_500_000,
          marketValueState: 'zero',
        }),
        makePlayer({
          uid: 7,
          name: 'Valid Signing',
          marketValue: 4_500_000,
          marketValueState: 'ok',
        }),
      ],
    }),
    capturedAt: '2026-12-31T10:00:00Z',
  };

  const [enriched] = enrichChronicleChapters({
    clubName: 'Ajax',
    chapters: [chapter],
    snapshots: [earlySnap, lateSnap],
    matches: [],
    currencySymbol: '£',
  });

  assert.deepEqual(enriched.arrivals.map((a) => a.name).sort(), [
    'Capped Academy Star',
    'Valid Signing',
    'Zero State Signing',
  ]);
  assert.deepEqual(
    enriched.departures.map((d) => d.name),
    ['Departing Unset'],
  );
  assert.equal(
    enriched.arrivals.find((a) => a.name === 'Capped Academy Star')?.marketValueLabel,
    null,
  );
  assert.equal(
    enriched.arrivals.find((a) => a.name === 'Zero State Signing')?.marketValueLabel,
    null,
  );
  assert.equal(
    enriched.arrivals.find((a) => a.name === 'Valid Signing')?.marketValueLabel,
    '£4.50M',
  );
  assert.equal(
    enriched.departures.find((d) => d.name === 'Departing Unset')?.marketValueLabel,
    null,
  );
});

test('R861: enrichChronicleChapters formats zero/NaN ability as -- and sorts transfers deterministically', () => {
  const chapter: ChronicleChapter = {
    id: 'chap-r861',
    clubScope: 'ajax',
    title: 'Sentinel Transfer Sort',
    kicker: '2026/27',
    pullQuote: '',
    body: '',
    startDate: '01/08/2026',
    endDate: '31/12/2026',
    sortOrder: 0,
    createdAt: '2026-08-01T00:00:00Z',
    updatedAt: '2026-12-31T00:00:00Z',
  };

  const earlySnap = {
    ...createSaveHistoryPoint({
      saveName: 'ajax_early.fm',
      inGameDate: '01/08/2026',
      clubName: 'Ajax',
      players: [
        makePlayer({ uid: 1, name: 'Core Captain', ability: 4.0 }),
        makePlayer({ uid: 10, name: 'Zed Zero', ability: 0 }),
        makePlayer({ uid: 11, name: 'Alpha NaN', ability: Number.NaN }),
        makePlayer({ uid: 12, name: 'Beta Four', ability: 4.0 }),
        makePlayer({ uid: 13, name: 'Aaron Four', ability: 4.0 }),
      ],
    }),
    capturedAt: '2026-08-01T10:00:00Z',
  };

  const lateSnap = {
    ...createSaveHistoryPoint({
      saveName: 'ajax_late.fm',
      inGameDate: '31/12/2026',
      clubName: 'Ajax',
      players: [
        makePlayer({ uid: 1, name: 'Core Captain', ability: 4.0 }),
        makePlayer({ uid: 20, name: 'Zero Signing', ability: 0 }),
        makePlayer({ uid: 21, name: 'NaN Signing', ability: Number.NaN }),
        makePlayer({ uid: 22, name: 'Mid Signing', ability: 3.5 }),
        makePlayer({ uid: 23, name: 'Top Signing', ability: 4.5 }),
        makePlayer({ uid: 24, name: 'Alpha Signing', ability: 3.5 }),
      ],
    }),
    capturedAt: '2026-12-31T10:00:00Z',
  };

  const [enriched] = enrichChronicleChapters({
    clubName: 'Ajax',
    chapters: [chapter],
    snapshots: [earlySnap, lateSnap],
    matches: [],
    currencySymbol: '£',
  });

  // Valid stars sort descending ahead of '--' entries, breaking ties alphabetically by name
  assert.deepEqual(
    enriched.arrivals.map((a) => [a.name, a.abilityStars]),
    [
      ['Top Signing', '4.5★'],
      ['Alpha Signing', '3.5★'],
      ['Mid Signing', '3.5★'],
      ['NaN Signing', '--'],
      ['Zero Signing', '--'],
    ],
  );
  assert.deepEqual(
    enriched.departures.map((d) => [d.name, d.abilityStars]),
    [
      ['Aaron Four', '4.0★'],
      ['Beta Four', '4.0★'],
      ['Alpha NaN', '--'],
      ['Zed Zero', '--'],
    ],
  );
});

test('R883: selectCareerClubSpells groups consecutive club spells and detects automatic milestones', () => {
  assert.deepEqual(selectCareerClubSpells([]), []);

  const snaps = [
    {
      ...createSaveHistoryPoint({
        saveName: 'wrexham_1.fm',
        inGameDate: '01/08/2025',
        clubName: 'Wrexham AFC',
        divisionName: 'National League',
        seasonLabel: '2025/26',
        leaguePosition: 4,
        points: 12,
        balanceNum: 1_000_000,
        players: [makePlayer({ uid: 1, name: 'Paul Mullin', ability: 3.5 })],
      }),
      capturedAt: '2025-08-01T10:00:00Z',
    },
    {
      ...createSaveHistoryPoint({
        saveName: 'wrexham_2.fm',
        inGameDate: '15/05/2026',
        clubName: 'Wrexham AFC',
        divisionName: 'National League',
        seasonLabel: '2025/26',
        leaguePosition: 1,
        points: 98,
        balanceNum: 3_500_000,
        players: [makePlayer({ uid: 1, name: 'Paul Mullin', ability: 3.5 })],
      }),
      capturedAt: '2026-05-15T10:00:00Z',
    },
    {
      ...createSaveHistoryPoint({
        saveName: 'stockport_1.fm',
        inGameDate: '05/08/2026',
        clubName: 'Stockport County',
        divisionName: 'League Two',
        seasonLabel: '2026/27',
        leaguePosition: 2,
        points: 84,
        balanceNum: 2_000_000,
        players: [makePlayer({ uid: 2, name: 'Kyle Wootton', ability: 3.5 })],
      }),
      capturedAt: '2026-08-05T10:00:00Z',
    },
    {
      ...createSaveHistoryPoint({
        saveName: 'stockport_2.fm',
        inGameDate: '12/05/2028',
        clubName: 'Stockport County',
        divisionName: 'League One',
        seasonLabel: '2027/28',
        leaguePosition: 2,
        points: 89,
        balanceNum: 5_200_000,
        players: [makePlayer({ uid: 2, name: 'Kyle Wootton', ability: 3.5 })],
      }),
      capturedAt: '2028-05-12T10:00:00Z',
    },
    {
      ...createSaveHistoryPoint({
        saveName: 'coventry_1.fm',
        inGameDate: '10/01/2029',
        clubName: 'Coventry City',
        divisionName: 'Championship',
        seasonLabel: '2028/29',
        leaguePosition: 7,
        points: 42,
        balanceNum: 8_000_000,
        players: [makePlayer({ uid: 3, name: 'Ben Sheaf', ability: 4.0 })],
      }),
      capturedAt: '2029-01-10T10:00:00Z',
    },
  ];

  const spells = selectCareerClubSpells(snaps, {
    activeClubName: 'Coventry City',
    currencySymbol: '£',
  });
  assert.equal(spells.length, 3);

  assert.equal(spells[0].clubName, 'Wrexham AFC');
  assert.equal(spells[0].divisionSpanLabel, 'National League');
  assert.equal(spells[0].seasonSpanLabel, '2025/26');
  assert.equal(spells[0].finalLeaguePosition, 1);
  assert.equal(spells[0].finalPoints, 98);
  assert.equal(spells[0].isCurrent, false);
  assert.ok(spells[0].milestones.some((m) => m.kind === 'title'));
  assert.ok(spells[0].balanceChange && spells[0].balanceChange.delta === 2_500_000);

  assert.equal(spells[1].clubName, 'Stockport County');
  assert.equal(spells[1].divisionSpanLabel, 'League Two → League One');
  assert.equal(spells[1].seasonSpanLabel, '2026/27–2027/28');
  assert.ok(spells[1].milestones.some((m) => m.kind === 'club_move'));
  assert.ok(spells[1].milestones.some((m) => m.kind === 'promotion'));

  assert.equal(spells[2].clubName, 'Coventry City');
  assert.equal(spells[2].divisionSpanLabel, 'Championship');
  assert.equal(spells[2].isCurrent, true);
  assert.ok(spells[2].milestones.some((m) => m.kind === 'club_move'));

  // Relegation detection across consecutive divisions within a spell
  const relegationSpells = selectCareerClubSpells([
    {
      ...createSaveHistoryPoint({
        saveName: 'rel_1.fm',
        inGameDate: '10/05/2026',
        clubName: 'Luton Town',
        divisionName: 'Championship',
        seasonLabel: '2025/26',
        leaguePosition: 22,
        points: 34,
        players: [],
      }),
      capturedAt: '2026-05-10T10:00:00Z',
    },
    {
      ...createSaveHistoryPoint({
        saveName: 'rel_2.fm',
        inGameDate: '10/08/2026',
        clubName: 'Luton Town',
        divisionName: 'League One',
        seasonLabel: '2026/27',
        leaguePosition: 5,
        points: 9,
        players: [],
      }),
      capturedAt: '2026-08-10T10:00:00Z',
    },
  ]);
  assert.equal(relegationSpells.length, 1);
  assert.ok(relegationSpells[0].milestones.some((m) => m.kind === 'relegation'));
});

test('R883: enrichChronicleChapters in All Clubs scope enriches chapters per club without leaking live matches across clubs', () => {
  const wrexhamSnap = {
    ...createSaveHistoryPoint({
      saveName: 'wrexham.fm',
      inGameDate: '15/05/2026',
      clubName: 'Wrexham AFC',
      divisionName: 'National League',
      leaguePosition: 1,
      points: 98,
      played: 46,
      won: 30,
      drawn: 8,
      lost: 8,
      goalsFor: 92,
      goalsAgainst: 41,
      players: [makePlayer({ uid: 1, name: 'Paul Mullin', ability: 3.5 })],
    }),
    capturedAt: '2026-05-15T10:00:00Z',
  };
  const coventrySnap = {
    ...createSaveHistoryPoint({
      saveName: 'coventry.fm',
      inGameDate: '10/01/2029',
      clubName: 'Coventry City',
      divisionName: 'Championship',
      leaguePosition: 7,
      points: 42,
      players: [makePlayer({ uid: 2, name: 'Ben Sheaf', ability: 4.0 })],
    }),
    capturedAt: '2029-01-10T10:00:00Z',
  };
  const chapters: ChronicleChapter[] = [
    {
      id: 'cov-1',
      clubScope: normalizeChronicleClubScope('Coventry City'),
      title: 'First Winter in the Championship',
      kicker: '2028/29',
      pullQuote: '',
      body: 'Mid-block stabilised away form.',
      startDate: '01/11/2028',
      endDate: '31/01/2029',
      sortOrder: 0,
      createdAt: '2029-01-10T10:00:00Z',
      updatedAt: '2029-01-10T10:00:00Z',
    },
    {
      id: 'wrx-1',
      clubScope: normalizeChronicleClubScope('Wrexham AFC'),
      title: 'Unbeaten Run to the Title',
      kicker: '2025/26',
      pullQuote: '',
      body: 'Won the title on 98 points.',
      startDate: '01/01/2026',
      endDate: '30/05/2026',
      sortOrder: 0,
      createdAt: '2026-05-15T10:00:00Z',
      updatedAt: '2026-05-15T10:00:00Z',
    },
  ];

  const enriched = enrichChronicleChapters({
    clubName: 'Coventry City',
    scope: 'all',
    chapters,
    snapshots: [wrexhamSnap, coventrySnap],
    matches: [makeMatch({ date: '15/01/2029', opponent: 'Leeds' })],
  });

  // Chronological order across clubs: Wrexham (2026) before Coventry (2028/29)
  assert.deepEqual(
    enriched.map((e) => e.chapter.id),
    ['wrx-1', 'cov-1'],
  );
  assert.equal(enriched[0].clubName, 'Wrexham AFC');
  assert.equal(enriched[0].divisionName, 'National League');
  assert.equal(enriched[0].leagueFinish?.position, 1);
  assert.equal(enriched[0].record.played, 46);
  assert.equal(enriched[1].clubName, 'Coventry City');
  assert.equal(enriched[1].divisionName, 'Championship');
  assert.equal(enriched[1].leagueFinish?.position, 7);
  assert.equal(enriched[1].record.played, 1);
});

test('R904: selectCareerClubSpells classifies second-tier divisions accurately and gates active-season Title Finish badges', () => {
  // 1. Bundesliga -> 2. Bundesliga emits Relegation (not dropped as Tier 1 -> Tier 1)
  const bundesligaRelegation = selectCareerClubSpells([
    {
      ...createSaveHistoryPoint({
        saveName: 'ger_1.fm',
        inGameDate: '15/05/2026',
        clubName: 'FC Koln',
        divisionName: 'Bundesliga',
        seasonLabel: '2025/26',
        leaguePosition: 14,
        points: 35,
        players: [],
      }),
      capturedAt: '2026-05-15T10:00:00Z',
    },
    {
      ...createSaveHistoryPoint({
        saveName: 'ger_2.fm',
        inGameDate: '15/08/2026',
        clubName: 'FC Koln',
        divisionName: '2. Bundesliga',
        seasonLabel: '2026/27',
        leaguePosition: 3,
        points: 6,
        players: [],
      }),
      capturedAt: '2026-08-15T10:00:00Z',
    },
  ]);
  assert.equal(bundesligaRelegation.length, 1);
  assert.ok(bundesligaRelegation[0].milestones.some((m) => m.kind === 'relegation'));
  assert.equal(
    bundesligaRelegation[0].milestones.some((m) => m.kind === 'promotion'),
    false,
  );

  // 2. Jupiler Pro League -> Challenger Pro League emits Relegation
  const belgianRelegation = selectCareerClubSpells([
    {
      ...createSaveHistoryPoint({
        saveName: 'bel_1.fm',
        inGameDate: '15/05/2026',
        clubName: 'KV Kortrijk',
        divisionName: 'Jupiler Pro League',
        seasonLabel: '2025/26',
        leaguePosition: 14,
        points: 28,
        players: [],
      }),
      capturedAt: '2026-05-15T10:00:00Z',
    },
    {
      ...createSaveHistoryPoint({
        saveName: 'bel_2.fm',
        inGameDate: '15/08/2026',
        clubName: 'KV Kortrijk',
        divisionName: 'Challenger Pro League',
        seasonLabel: '2026/27',
        leaguePosition: 2,
        points: 6,
        players: [],
      }),
      capturedAt: '2026-08-15T10:00:00Z',
    },
  ]);
  assert.equal(belgianRelegation.length, 1);
  assert.ok(belgianRelegation[0].milestones.some((m) => m.kind === 'relegation'));

  // 3. La Liga 2 -> La Liga emits Promotion
  const spanishPromotion = selectCareerClubSpells([
    {
      ...createSaveHistoryPoint({
        saveName: 'esp_1.fm',
        inGameDate: '25/05/2026',
        clubName: 'Real Oviedo',
        divisionName: 'La Liga 2',
        seasonLabel: '2025/26',
        leaguePosition: 8,
        points: 66,
        players: [],
      }),
      capturedAt: '2026-05-25T10:00:00Z',
    },
    {
      ...createSaveHistoryPoint({
        saveName: 'esp_2.fm',
        inGameDate: '20/08/2026',
        clubName: 'Real Oviedo',
        divisionName: 'La Liga',
        seasonLabel: '2026/27',
        leaguePosition: 9,
        points: 3,
        players: [],
      }),
      capturedAt: '2026-08-20T10:00:00Z',
    },
  ]);
  assert.equal(spanishPromotion.length, 1);
  assert.ok(spanishPromotion[0].milestones.some((m) => m.kind === 'promotion'));
  assert.equal(
    spanishPromotion[0].milestones.some((m) => m.kind === 'relegation'),
    false,
  );

  // 4. Active August spell in 1st place (6 pts) must NOT receive a premature Title Finish badge
  const activeLeader = selectCareerClubSpells(
    [
      {
        ...createSaveHistoryPoint({
          saveName: 'aug_leader.fm',
          inGameDate: '20/08/2026',
          clubName: 'KVV Zelzate',
          divisionName: 'Challenger Pro League',
          seasonLabel: '2026/27',
          leaguePosition: 1,
          points: 6,
          players: [],
        }),
        capturedAt: '2026-08-20T10:00:00Z',
      },
    ],
    { activeClubName: 'KVV Zelzate' },
  );
  assert.equal(activeLeader.length, 1);
  assert.equal(activeLeader[0].isCurrent, true);
  assert.equal(activeLeader[0].finalLeaguePosition, 1);
  assert.equal(activeLeader[0].finalPoints, 6);
  assert.equal(
    activeLeader[0].milestones.some((m) => m.kind === 'title'),
    false,
  );

  // 5. Completed prior season inside an active multi-season spell still preserves Title Finish
  const activeMultiSeason = selectCareerClubSpells(
    [
      {
        ...createSaveHistoryPoint({
          saveName: 'zelzate_s1_end.fm',
          inGameDate: '18/05/2026',
          clubName: 'KVV Zelzate',
          divisionName: 'Challenger Pro League',
          seasonLabel: '2025/26',
          leaguePosition: 1,
          points: 72,
          players: [],
        }),
        capturedAt: '2026-05-18T10:00:00Z',
      },
      {
        ...createSaveHistoryPoint({
          saveName: 'zelzate_s2_aug.fm',
          inGameDate: '20/08/2026',
          clubName: 'KVV Zelzate',
          divisionName: 'Jupiler Pro League',
          seasonLabel: '2026/27',
          leaguePosition: 5,
          points: 4,
          players: [],
        }),
        capturedAt: '2026-08-20T10:00:00Z',
      },
    ],
    { activeClubName: 'KVV Zelzate' },
  );
  assert.equal(activeMultiSeason.length, 1);
  assert.equal(activeMultiSeason[0].isCurrent, true);
  assert.ok(activeMultiSeason[0].milestones.some((m) => m.kind === 'title'));
  assert.ok(activeMultiSeason[0].milestones.some((m) => m.kind === 'promotion'));
});

test('R906: buildSaveChronicleExportPayload unifies club vs all-clubs chapters, draft overrides, and careerSpells', () => {
  const wrexhamSnap = {
    ...createSaveHistoryPoint({
      saveName: 'wrexham.fm',
      inGameDate: '15/05/2026',
      clubName: 'Wrexham AFC',
      divisionName: 'National League',
      seasonLabel: '2025/26',
      leaguePosition: 1,
      points: 98,
      players: [makePlayer({ uid: 10, name: 'Paul Mullin', ability: 3.5 })],
    }),
    capturedAt: '2026-05-15T10:00:00Z',
  };
  const coventrySnap = {
    ...createSaveHistoryPoint({
      saveName: 'coventry.fm',
      inGameDate: '10/01/2029',
      clubName: 'Coventry City',
      divisionName: 'Championship',
      seasonLabel: '2028/29',
      leaguePosition: 6,
      points: 44,
      players: [makePlayer({ uid: 20, name: 'Ben Sheaf', ability: 4.0 })],
    }),
    capturedAt: '2029-01-10T10:00:00Z',
  };
  const wrexhamChapter: ChronicleChapter = {
    id: 'ch-wrx',
    clubScope: 'wrexham_afc',
    title: 'Racecourse Title',
    kicker: '2025/26',
    pullQuote: '',
    body: 'Original Wrexham notes',
    startDate: '01/08/2025',
    endDate: '15/05/2026',
    sortOrder: 0,
    createdAt: '2026-05-15T10:00:00Z',
    updatedAt: '2026-05-15T10:00:00Z',
  };
  const coventryChapter: ChronicleChapter = {
    id: 'ch-cov',
    clubScope: 'coventry_city',
    title: 'Championship Push',
    kicker: '2028/29',
    pullQuote: '',
    body: 'Coventry notes',
    startDate: '01/08/2028',
    endDate: '10/01/2029',
    sortOrder: 0,
    createdAt: '2029-01-10T10:00:00Z',
    updatedAt: '2029-01-10T10:00:00Z',
  };

  // Club scope filters to active club and omits careerSpells
  const clubPayload = buildSaveChronicleExportPayload({
    clubName: 'Coventry City',
    saveDate: '10/01/2029',
    scope: 'club',
    chapters: [wrexhamChapter, coventryChapter],
    snapshots: [wrexhamSnap, coventrySnap],
  });
  assert.equal(clubPayload.scope, 'club');
  assert.equal(clubPayload.careerSpells, undefined);
  assert.deepEqual(
    clubPayload.chapters.map((c) => c.chapter.id),
    ['ch-cov'],
  );
  const clubHtml = buildSaveChronicleHtml(clubPayload);
  assert.match(clubHtml, /Coventry City — Save Chronicle/);
  assert.doesNotMatch(clubHtml, /Road to Here/);
  assert.doesNotMatch(clubHtml, /Racecourse Title/);

  // All-clubs scope includes all chapters, applies draftOverrides, and derives careerSpells
  const draftOverrides = new Map<string, ChronicleChapter>([
    ['ch-wrx', { ...wrexhamChapter, title: 'Racecourse Title (Draft Override)' }],
  ]);
  const allPayload = buildSaveChronicleExportPayload({
    clubName: 'Coventry City',
    saveDate: '10/01/2029',
    scope: 'all',
    chapters: [wrexhamChapter, coventryChapter],
    draftOverrides,
    snapshots: [wrexhamSnap, coventrySnap],
  });
  assert.equal(allPayload.scope, 'all');
  assert.equal(allPayload.careerSpells?.length, 2);
  assert.deepEqual(
    allPayload.chapters.map((c) => c.chapter.title),
    ['Racecourse Title (Draft Override)', 'Championship Push'],
  );
  const allMd = buildSaveChronicleMarkdown(allPayload);
  assert.match(allMd, /# Coventry City — All-Clubs Save Chronicle/);
  assert.match(allMd, /## Road to Here/);
  assert.match(allMd, /Racecourse Title \(Draft Override\)/);
  assert.match(allMd, /Championship Push/);
});

test('R921: selectCareerClubSpells bridges empty divisionName gaps, gates mid-season moves, and preserves off-season titles', () => {
  // 1. Promotion across an intermediate empty divisionName snapshot matches divisionSpanLabel
  const promoAcrossGap = selectCareerClubSpells([
    {
      ...createSaveHistoryPoint({
        saveName: 'wrx_may.fm',
        inGameDate: '15/05/2026',
        clubName: 'Wrexham AFC',
        divisionName: 'Sky Bet League Two',
        seasonLabel: '2025/26',
        leaguePosition: 2,
        points: 88,
        players: [],
      }),
      capturedAt: '2026-05-15T10:00:00Z',
    },
    {
      ...createSaveHistoryPoint({
        saveName: 'wrx_jun.fm',
        inGameDate: '20/06/2026',
        clubName: 'Wrexham AFC',
        divisionName: '',
        seasonLabel: '2025/26',
        leaguePosition: undefined,
        points: undefined,
        players: [],
      }),
      capturedAt: '2026-06-20T10:00:00Z',
    },
    {
      ...createSaveHistoryPoint({
        saveName: 'wrx_aug.fm',
        inGameDate: '10/08/2026',
        clubName: 'Wrexham AFC',
        divisionName: 'Sky Bet League One',
        seasonLabel: '2026/27',
        leaguePosition: 5,
        points: 6,
        players: [],
      }),
      capturedAt: '2026-08-10T10:00:00Z',
    },
  ]);
  assert.equal(promoAcrossGap.length, 1);
  assert.equal(promoAcrossGap[0].divisionSpanLabel, 'Sky Bet League Two → Sky Bet League One');
  assert.ok(promoAcrossGap[0].milestones.some((m) => m.kind === 'promotion'));
  assert.equal(
    promoAcrossGap[0].milestones.some((m) => m.kind === 'relegation'),
    false,
  );

  // 2. Relegation across an intermediate empty divisionName snapshot (and unknown-tier fallback)
  const relAcrossGap = selectCareerClubSpells([
    {
      ...createSaveHistoryPoint({
        saveName: 'rel_may.fm',
        inGameDate: '15/05/2026',
        clubName: 'Luton Town',
        divisionName: 'Championship',
        seasonLabel: '2025/26',
        leaguePosition: 22,
        points: 35,
        players: [],
      }),
      capturedAt: '2026-05-15T10:00:00Z',
    },
    {
      ...createSaveHistoryPoint({
        saveName: 'rel_jun.fm',
        inGameDate: '15/06/2026',
        clubName: 'Luton Town',
        divisionName: '   ',
        seasonLabel: '2025/26',
        leaguePosition: undefined,
        players: [],
      }),
      capturedAt: '2026-06-15T10:00:00Z',
    },
    {
      ...createSaveHistoryPoint({
        saveName: 'rel_aug.fm',
        inGameDate: '10/08/2026',
        clubName: 'Luton Town',
        divisionName: 'Sky Bet League One',
        seasonLabel: '2026/27',
        leaguePosition: 4,
        points: 6,
        players: [],
      }),
      capturedAt: '2026-08-10T10:00:00Z',
    },
  ]);
  assert.equal(relAcrossGap.length, 1);
  assert.ok(relAcrossGap[0].milestones.some((m) => m.kind === 'relegation'));

  const unknownTierFallback = selectCareerClubSpells([
    {
      ...createSaveHistoryPoint({
        saveName: 'unk_may.fm',
        inGameDate: '15/05/2026',
        clubName: 'FC Custom',
        divisionName: 'Regional Tier Beta',
        seasonLabel: '2025/26',
        leaguePosition: 2,
        points: 70,
        players: [],
      }),
      capturedAt: '2026-05-15T10:00:00Z',
    },
    {
      ...createSaveHistoryPoint({
        saveName: 'unk_jun.fm',
        inGameDate: '15/06/2026',
        clubName: 'FC Custom',
        divisionName: '',
        seasonLabel: '2025/26',
        leaguePosition: undefined,
        players: [],
      }),
      capturedAt: '2026-06-15T10:00:00Z',
    },
    {
      ...createSaveHistoryPoint({
        saveName: 'unk_aug.fm',
        inGameDate: '15/08/2026',
        clubName: 'FC Custom',
        divisionName: 'Regional Tier Alpha',
        seasonLabel: '2026/27',
        leaguePosition: 9,
        points: 3,
        players: [],
      }),
      capturedAt: '2026-08-15T10:00:00Z',
    },
  ]);
  assert.equal(unknownTierFallback.length, 1);
  assert.ok(unknownTierFallback[0].milestones.some((m) => m.kind === 'promotion'));

  // 3. Mid-season club departure while 1st in October 2026/27 -> November 2026/27 must NOT emit Title Finish
  const midSeasonMove = selectCareerClubSpells(
    [
      {
        ...createSaveHistoryPoint({
          saveName: 'alpha_oct.fm',
          inGameDate: '15/10/2026',
          clubName: 'Club Alpha',
          divisionName: 'Championship',
          seasonLabel: '2026/27',
          leaguePosition: 1,
          points: 25,
          players: [],
        }),
        capturedAt: '2026-10-15T10:00:00Z',
      },
      {
        ...createSaveHistoryPoint({
          saveName: 'beta_nov.fm',
          inGameDate: '12/11/2026',
          clubName: 'Club Beta',
          divisionName: 'Premier League',
          seasonLabel: '2026/27',
          leaguePosition: 14,
          points: 11,
          players: [],
        }),
        capturedAt: '2026-11-12T10:00:00Z',
      },
    ],
    { activeClubName: 'Club Beta' },
  );
  assert.equal(midSeasonMove.length, 2);
  assert.equal(
    midSeasonMove[0].milestones.some((m) => m.kind === 'title'),
    false,
  );
  assert.ok(midSeasonMove[1].milestones.some((m) => m.kind === 'club_move'));

  // 4. End-of-season departure in 1st (May 2025/26 -> August 2026/27) still emits Title Finish
  const endOfSeasonMove = selectCareerClubSpells(
    [
      {
        ...createSaveHistoryPoint({
          saveName: 'alpha_may.fm',
          inGameDate: '20/05/2026',
          clubName: 'Club Alpha',
          divisionName: 'Championship',
          seasonLabel: '2025/26',
          leaguePosition: 1,
          points: 94,
          players: [],
        }),
        capturedAt: '2026-05-20T10:00:00Z',
      },
      {
        ...createSaveHistoryPoint({
          saveName: 'beta_aug.fm',
          inGameDate: '10/08/2026',
          clubName: 'Club Beta',
          divisionName: 'Premier League',
          seasonLabel: '2026/27',
          leaguePosition: 8,
          points: 3,
          players: [],
        }),
        capturedAt: '2026-08-10T10:00:00Z',
      },
    ],
    { activeClubName: 'Club Beta' },
  );
  assert.equal(endOfSeasonMove.length, 2);
  assert.ok(endOfSeasonMove[0].milestones.some((m) => m.kind === 'title'));

  // 5. Title finish in May 2025/26 followed by undefined leaguePosition in June 2025/26 and new season in August 2026/27
  const offseasonTitle = selectCareerClubSpells(
    [
      {
        ...createSaveHistoryPoint({
          saveName: 'zel_may.fm',
          inGameDate: '18/05/2026',
          clubName: 'KVV Zelzate',
          divisionName: 'Challenger Pro League',
          seasonLabel: '2025/26',
          leaguePosition: 1,
          points: 72,
          players: [],
        }),
        capturedAt: '2026-05-18T10:00:00Z',
      },
      {
        ...createSaveHistoryPoint({
          saveName: 'zel_jun.fm',
          inGameDate: '25/06/2026',
          clubName: 'KVV Zelzate',
          divisionName: 'Challenger Pro League',
          seasonLabel: '2025/26',
          leaguePosition: undefined,
          points: undefined,
          players: [],
        }),
        capturedAt: '2026-06-25T10:00:00Z',
      },
      {
        ...createSaveHistoryPoint({
          saveName: 'zel_aug.fm',
          inGameDate: '20/08/2026',
          clubName: 'KVV Zelzate',
          divisionName: 'Jupiler Pro League',
          seasonLabel: '2026/27',
          leaguePosition: 6,
          points: 4,
          players: [],
        }),
        capturedAt: '2026-08-20T10:00:00Z',
      },
    ],
    { activeClubName: 'KVV Zelzate' },
  );
  assert.equal(offseasonTitle.length, 1);
  assert.ok(offseasonTitle[0].milestones.some((m) => m.kind === 'title'));
  assert.ok(offseasonTitle[0].milestones.some((m) => m.kind === 'promotion'));
});
