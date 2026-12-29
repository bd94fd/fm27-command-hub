/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import { createMemoryStorage, type StorageLike } from './browserStorage.ts';
import {
  FM27_PROGRESSION_ARCHIVE_KEY,
  MAX_PROGRESSION_SNAPSHOTS,
  type ProgressionSnapshot,
  type ShortlistTargetSnapshot,
} from './progressionArchiveSchema.ts';
import {
  clearProgressionArchive,
  evaluateDismissedTargetRecheck,
  getCachedProgressionArchive,
  loadProgressionArchive,
  normalizeClubKey,
  resolveEffectiveExpiryMonths,
  saveProgressionArchive,
} from './progressionArchiveStore.ts';
import type { ShortlistAgentQuoteMap } from './shortlistAgentQuotesSchema.ts';

function makeSnapshot(
  id: string,
  saveDate: string,
  overrides: Partial<ProgressionSnapshot> = {},
): ProgressionSnapshot {
  return {
    saveDate,
    clubName: 'KVV Zelzate',
    capturedAt: `2027-01-${id.padStart(2, '0')}T00:00:00.000Z`,
    players: {},
    ...overrides,
  };
}

function makeTarget(overrides: Partial<ShortlistTargetSnapshot> = {}): ShortlistTargetSnapshot {
  return {
    uid: 1001,
    name: 'Lukas Peeters',
    currentClub: 'KRC Genk',
    transferValue: 500_000,
    currentWagePw: 5_000,
    isFreeAgent: false,
    contractExpiryMonths: 18,
    minReleaseClause: null,
    ...overrides,
  };
}

function makeQuotaError(): Error {
  const err = new Error('QuotaExceededError');
  err.name = 'QuotaExceededError';
  return err;
}

test('loadProgressionArchive and getCachedProgressionArchive handle unavailable, empty, malformed, and cached reads', () => {
  assert.deepEqual(loadProgressionArchive(null), []);
  assert.equal(getCachedProgressionArchive(null), undefined);

  const store = createMemoryStorage();
  assert.equal(getCachedProgressionArchive(store), undefined);
  assert.deepEqual(loadProgressionArchive(store), []);

  // Valid archive populates cache and returns identical cached reference on repeat read
  const snap = makeSnapshot('1', '14/08/2027');
  store.setItem(FM27_PROGRESSION_ARCHIVE_KEY, JSON.stringify([snap]));
  const first = loadProgressionArchive(store);
  assert.equal(first.length, 1);
  assert.equal(first[0].saveDate, '14/08/2027');
  assert.equal(getCachedProgressionArchive(store), first);
  assert.equal(loadProgressionArchive(store), first, 'identical raw JSON hits WeakMap cache');

  // Mutating raw JSON invalidates cache and re-parses
  const snap2 = makeSnapshot('2', '20/08/2027');
  store.setItem(FM27_PROGRESSION_ARCHIVE_KEY, JSON.stringify([snap, snap2]));
  const second = loadProgressionArchive(store);
  assert.equal(second.length, 2);
  assert.notEqual(second, first);

  // Non-array JSON clears cache and returns []
  store.setItem(FM27_PROGRESSION_ARCHIVE_KEY, JSON.stringify({ notAnArray: true }));
  assert.deepEqual(loadProgressionArchive(store), []);
  assert.equal(getCachedProgressionArchive(store), undefined);

  // Malformed JSON clears cache and returns []
  store.setItem(FM27_PROGRESSION_ARCHIVE_KEY, JSON.stringify([snap]));
  loadProgressionArchive(store);
  assert.ok(getCachedProgressionArchive(store));
  store.setItem(FM27_PROGRESSION_ARCHIVE_KEY, '{broken json');
  assert.deepEqual(loadProgressionArchive(store), []);
  assert.equal(getCachedProgressionArchive(store), undefined);

  // Empty value clears cache
  store.setItem(FM27_PROGRESSION_ARCHIVE_KEY, JSON.stringify([snap]));
  loadProgressionArchive(store);
  store.removeItem(FM27_PROGRESSION_ARCHIVE_KEY);
  assert.deepEqual(loadProgressionArchive(store), []);
  assert.equal(getCachedProgressionArchive(store), undefined);
});

test('saveProgressionArchive handles unavailable storage, empty arrays, and MAX_PROGRESSION_SNAPSHOTS cap', () => {
  const unavailable = saveProgressionArchive([makeSnapshot('1', '14/08/2027')], null);
  assert.deepEqual(unavailable, {
    saved: false,
    ok: false,
    quotaExceeded: false,
    unavailable: true,
    prunedCount: 0,
    count: 1,
  });

  const store = createMemoryStorage();
  const emptyRes = saveProgressionArchive([], store);
  assert.deepEqual(emptyRes, {
    saved: true,
    ok: true,
    quotaExceeded: false,
    unavailable: false,
    prunedCount: 0,
    count: 0,
  });
  assert.deepEqual(getCachedProgressionArchive(store), []);

  // Empty save failure propagates quota/unavailable flags
  const failingEmptyStore: StorageLike = {
    getItem: () => null,
    setItem: () => {
      throw makeQuotaError();
    },
    removeItem: () => {},
  };
  const emptyFail = saveProgressionArchive([], failingEmptyStore);
  assert.equal(emptyFail.saved, false);
  assert.equal(emptyFail.quotaExceeded, true);

  // Capping at MAX_PROGRESSION_SNAPSHOTS prunes oldest entries
  const overLimit: ProgressionSnapshot[] = [];
  for (let i = 0; i < MAX_PROGRESSION_SNAPSHOTS + 3; i += 1) {
    overLimit.push(makeSnapshot(String(i + 1), `${String((i % 28) + 1).padStart(2, '0')}/08/2027`));
  }
  const cappedRes = saveProgressionArchive(overLimit, store);
  assert.equal(cappedRes.saved, true);
  assert.equal(cappedRes.prunedCount, 3);
  assert.equal(cappedRes.count, MAX_PROGRESSION_SNAPSHOTS);
  assert.equal(loadProgressionArchive(store).length, MAX_PROGRESSION_SNAPSHOTS);
});

test('saveProgressionArchive strips older U18, all U18, shortlistTargets, and oldest entries progressively on QuotaExceededError', () => {
  const makeRichSnap = (id: string, saveDate: string): ProgressionSnapshot => {
    const uid = Number(id) * 100;
    return makeSnapshot(id, saveDate, {
      worldwideU18Intake: {
        [uid]: {
          uid,
          name: `Wonderkid ${id}`,
          position: 'AM (C)',
          age: 16,
          currentClub: 'Academy FC',
          nationality: 'BEL',
          metaScore: 72,
          clubDnaFitPct: 78,
          bestArchetypeShortLabel: 'AP',
          physicalEngineScore: 14,
          determination: 16,
          pace: 15,
          transferValue: 100_000,
        },
      },
      worldwideU18SeenUids: [uid],
      shortlistTargets: {
        9001: makeTarget({ uid: 9001, name: `Target ${id}` }),
      },
    });
  };

  // 1. Fail once -> strips older U18 payloads (keeps latest 2 snapshots' U18 intact)
  let writes = 0;
  let lastWritten = '';
  const stripOlderStore: StorageLike = {
    getItem: () => lastWritten || null,
    setItem: (_k, val) => {
      writes += 1;
      if (writes === 1) throw makeQuotaError();
      lastWritten = val;
    },
    removeItem: () => {},
  };
  const fourSnaps = [
    makeRichSnap('1', '01/08/2027'),
    makeRichSnap('2', '10/08/2027'),
    makeRichSnap('3', '20/08/2027'),
    makeRichSnap('4', '30/08/2027'),
  ];
  const resOlder = saveProgressionArchive(fourSnaps, stripOlderStore);
  assert.equal(resOlder.saved, true);
  assert.equal(resOlder.prunedCount, 0);
  const parsedOlder = JSON.parse(lastWritten) as ProgressionSnapshot[];
  assert.equal(parsedOlder[0].worldwideU18Intake, undefined);
  assert.equal(parsedOlder[1].worldwideU18Intake, undefined);
  assert.ok(parsedOlder[2].worldwideU18Intake, 'latest 2 snapshots retain U18 after step 1');
  assert.ok(parsedOlder[3].worldwideU18Intake);

  // 2. Fail 3 times -> strips older U18, then all U18, then all shortlistTargets
  let writes3 = 0;
  let lastWritten3 = '';
  const stripAllMetaStore: StorageLike = {
    getItem: () => lastWritten3 || null,
    setItem: (_k, val) => {
      writes3 += 1;
      if (writes3 <= 3) throw makeQuotaError();
      lastWritten3 = val;
    },
    removeItem: () => {},
  };
  const resMeta = saveProgressionArchive(fourSnaps, stripAllMetaStore);
  assert.equal(resMeta.saved, true);
  assert.equal(resMeta.prunedCount, 0);
  const parsedMeta = JSON.parse(lastWritten3) as ProgressionSnapshot[];
  assert.equal(parsedMeta[3].worldwideU18Intake, undefined);
  assert.equal(parsedMeta[3].shortlistTargets, undefined);

  // 3. Fail 5 times -> strips all metadata then prunes 2 oldest snapshots
  let writes5 = 0;
  let lastWritten5 = '';
  const pruneOldestStore: StorageLike = {
    getItem: () => lastWritten5 || null,
    setItem: (_k, val) => {
      writes5 += 1;
      if (writes5 <= 5) throw makeQuotaError();
      lastWritten5 = val;
    },
    removeItem: () => {},
  };
  const resPruned = saveProgressionArchive(fourSnaps, pruneOldestStore);
  assert.equal(resPruned.saved, true);
  assert.equal(resPruned.prunedCount, 2);
  assert.equal(resPruned.count, 2);

  // 4. Always throwing QuotaExceededError exhausts all entries
  const alwaysQuotaStore: StorageLike = {
    getItem: () => null,
    setItem: () => {
      throw makeQuotaError();
    },
    removeItem: () => {},
  };
  const resExhausted = saveProgressionArchive([makeSnapshot('1', '01/08/2027')], alwaysQuotaStore);
  assert.equal(resExhausted.saved, false);
  assert.equal(resExhausted.quotaExceeded, true);
  assert.equal(resExhausted.count, 0);
  assert.equal(resExhausted.prunedCount, 1);

  // 5. Non-quota error (e.g. SecurityError) aborts immediately and invalidates cache
  const nonQuotaStore: StorageLike = {
    getItem: () => null,
    setItem: () => {
      const err = new Error('SecurityError');
      err.name = 'SecurityError';
      throw err;
    },
    removeItem: () => {},
  };
  const resSecurity = saveProgressionArchive([makeSnapshot('1', '01/08/2027')], nonQuotaStore);
  assert.equal(resSecurity.saved, false);
  assert.equal(resSecurity.quotaExceeded, false);
  assert.equal(resSecurity.unavailable, false);
  assert.equal(getCachedProgressionArchive(nonQuotaStore), undefined);
});

test('clearProgressionArchive removes entry, invalidates cache, and handles unavailable or throwing storage', () => {
  assert.equal(clearProgressionArchive(null), true);

  const store = createMemoryStorage();
  saveProgressionArchive([makeSnapshot('1', '14/08/2027')], store);
  assert.ok(getCachedProgressionArchive(store));
  assert.equal(clearProgressionArchive(store), true);
  assert.equal(getCachedProgressionArchive(store), undefined);
  assert.equal(store.getItem(FM27_PROGRESSION_ARCHIVE_KEY), null);

  const throwingStore: StorageLike = {
    getItem: () => null,
    setItem: () => {},
    removeItem: () => {
      throw new Error('blocked');
    },
  };
  assert.equal(clearProgressionArchive(throwingStore), false);
});

test('normalizeClubKey and resolveEffectiveExpiryMonths handle edge cases', () => {
  assert.equal(normalizeClubKey('  KVV Zelzate  '), 'kvv zelzate');
  assert.equal(normalizeClubKey(undefined), '');

  const saveDate = new Date(Date.UTC(2027, 0, 15)); // 15/01/2027
  assert.equal(resolveEffectiveExpiryMonths(makeTarget({ contractExpiryMonths: 9 }), saveDate), 9);
  assert.equal(
    resolveEffectiveExpiryMonths(makeTarget({ contractExpiryMonths: -1 }), saveDate),
    null,
  );
  assert.equal(resolveEffectiveExpiryMonths(makeTarget({ contractExpiryMonths: 0 }), null), null);
  assert.equal(
    resolveEffectiveExpiryMonths(
      makeTarget({ contractExpiryMonths: 0, expires: '30/06/2027' }),
      saveDate,
    ),
    6,
  );
  // Same-month expiry clamps 0 months -> 1
  assert.equal(
    resolveEffectiveExpiryMonths(
      makeTarget({ contractExpiryMonths: 0, expires: '20/01/2027' }),
      saveDate,
    ),
    1,
  );
  // Past expiry returns null
  assert.equal(
    resolveEffectiveExpiryMonths(
      makeTarget({ contractExpiryMonths: 0, expires: '01/01/2026' }),
      saveDate,
    ),
    null,
  );
});

test('evaluateDismissedTargetRecheck detects signed targets and all 7 trigger kinds across snapshots', () => {
  // Empty archive returns empty report
  assert.deepEqual(evaluateDismissedTargetRecheck({ archive: [], agentQuotes: {} }), {
    latestSaveDate: '',
    items: [],
    signedIntoSquad: [],
  });

  const snap1 = makeSnapshot('1', '01/08/2027', {
    clubName: 'KVV Zelzate',
    clubWageBudgetWeekly: 50_000,
    shortlistTargets: {
      101: makeTarget({
        uid: 101,
        name: 'Signed Striker',
        transferValue: 400_000,
      }),
      102: makeTarget({
        uid: 102,
        name: 'Price & Clause Drop',
        currentClub: 'Gent',
        transferValue: 1_000_000,
        minReleaseClause: 2_000_000,
        contractExpiryMonths: 14,
      }),
      103: makeTarget({
        uid: 103,
        name: 'Now Free Target',
        currentClub: 'Antwerp',
        isFreeAgent: false,
        transferValue: 250_000,
      }),
    },
  });

  const snap2 = makeSnapshot('2', '15/12/2027', {
    clubName: 'KVV Zelzate',
    clubWageBudgetWeekly: 65_000,
    players: {
      101: {
        uid: 101,
        name: 'Signed Striker',
        position: 'ST',
        age: 22,
        abilityStars: 3,
        potentialStars: 4,
        attributes: {},
      },
    },
    shortlistTargets: {
      102: makeTarget({
        uid: 102,
        name: 'Price & Clause Drop',
        currentClub: 'Club Brugge',
        transferValue: 750_000,
        minReleaseClause: 1_400_000,
        contractExpiryMonths: 5,
      }),
      103: makeTarget({
        uid: 103,
        name: 'Now Free Target',
        currentClub: '',
        isFreeAgent: true,
        transferValue: 0,
      }),
    },
  });

  const otherClubSnap = makeSnapshot('99', '20/12/2027', { clubName: 'Other FC' });

  const agentQuotes: ShortlistAgentQuoteMap = {
    101: {
      targetUid: 101,
      interest: 'not_interested',
      dealType: 'permanent',
      quotedWagePw: null,
      quotedFee: null,
      dismissedSaveDate: '01/08/2027',
      updatedAt: '2027-08-01T00:00:00.000Z',
    },
    102: {
      targetUid: 102,
      interest: 'interested',
      dealType: 'permanent',
      quotedWagePw: 8_000,
      quotedFee: 1_000_000,
      dismissReason: 'too_expensive',
      dismissedSaveDate: '01/08/2027',
      dismissedWageBudgetWeekly: 50_000,
      updatedAt: '2027-08-01T00:00:00.000Z',
    },
    103: {
      targetUid: 103,
      interest: 'not_interested',
      dealType: 'permanent',
      quotedWagePw: null,
      quotedFee: null,
      dismissedSaveDate: '05/08/2027',
      updatedAt: '2027-08-05T00:00:00.000Z',
    },
    104: {
      targetUid: 104,
      interest: 'not_interested',
      dealType: 'permanent',
      quotedWagePw: null,
      quotedFee: null,
      dismissedSaveDate: '15/12/2027', // dismissed on latest -> skipped
      updatedAt: '2027-12-15T00:00:00.000Z',
    },
    105: {
      targetUid: 105,
      interest: 'interested', // not dismissed -> skipped
      dealType: 'permanent',
      quotedWagePw: 6_000,
      quotedFee: 250_000,
      updatedAt: '2027-08-01T00:00:00.000Z',
    },
    106: {
      targetUid: 106,
      interest: 'not_interested', // legacy quote without dismissedSaveDate -> falls back to snap1
      dealType: 'permanent',
      quotedWagePw: null,
      quotedFee: null,
      updatedAt: '2027-08-01T00:00:00.000Z',
    },
  };

  const report = evaluateDismissedTargetRecheck({
    archive: [snap2, otherClubSnap, snap1],
    agentQuotes,
    clubName: 'KVV Zelzate',
    currencySymbol: '€',
    targetNameByUid: { 106: 'Fallback Name' },
  });

  assert.equal(report.latestSaveDate, '15/12/2027');
  assert.deepEqual(report.signedIntoSquad, [{ uid: 101, name: 'Signed Striker' }]);

  const item102 = report.items.find((i) => i.uid === 102);
  assert.ok(item102, 'target 102 should surface recheck triggers');
  const kinds102 = new Set(item102.triggers.map((t) => t.kind));
  assert.ok(kinds102.has('bosman_6m'));
  assert.ok(kinds102.has('price_drop'));
  assert.ok(kinds102.has('clause_drop'));
  assert.ok(kinds102.has('wage_budget_rise'));
  assert.ok(kinds102.has('club_move'));
  assert.ok(kinds102.has('new_window_120d'));

  const item103 = report.items.find((i) => i.uid === 103);
  assert.ok(item103);
  assert.equal(item103.currentClub, 'Free Agent');
  assert.ok(item103.triggers.some((t) => t.kind === 'free_agent'));

  const item106 = report.items.find((i) => i.uid === 106);
  assert.ok(item106);
  assert.equal(item106.name, 'Fallback Name');
  assert.ok(item106.triggers.some((t) => t.kind === 'new_window_120d'));

  assert.equal(
    report.items.find((i) => i.uid === 104),
    undefined,
  );
  assert.equal(
    report.items.find((i) => i.uid === 105),
    undefined,
  );
});
