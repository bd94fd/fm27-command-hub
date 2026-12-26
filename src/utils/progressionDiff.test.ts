/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { PlayerRecord } from '../types/fm27';
import type { RecruitmentTarget } from '../types/fmSave';
import {
  buildPlayerProgressionSeries,
  buildProgressionSnapshot,
  captureProgressionSnapshot,
  clearProgressionArchive,
  computeProgressionDiff,
  computeShortlistWatchlistDiff,
  FM27_PROGRESSION_ARCHIVE_KEY,
  loadProgressionArchive,
  MAX_PROGRESSION_SNAPSHOTS,
  type ProgressionSnapshot,
  saveProgressionArchive,
  selectLatestShortlistWatchlistDiff,
  StorageLike,
} from './progressionDiff';

function makePlayer(
  uid: number,
  name: string,
  age: number,
  attrOverrides: Partial<PlayerRecord['attributes']> = {},
): PlayerRecord {
  return {
    id: `p-${uid}`,
    uid,
    number: 10,
    name,
    position: 'MC',
    apps: '10',
    minutes: 900,
    rating: 7.0,
    goals: 2,
    xG: 1.5,
    xGPer90: 0.15,
    assists: 3,
    xA: 2.0,
    xAPer90: 0.2,
    drbPer90: 1.0,
    prPassesPer90: 5.0,
    hdrPct: 50,
    intPer90: 1.2,
    tckPct: 75,
    personality: 'Balanced',
    age,
    ability: 3.0,
    potential: 4.0,
    expires: '2028-06-30',
    nation: 'Belgium',
    wagePw: 350,
    status: 'Starter',
    attributes: {
      pace: 12,
      acceleration: 12,
      stamina: 12,
      jumpingReach: 10,
      determination: 11,
      passing: 12,
      finishing: 10,
      tackling: 11,
      firstTouch: 12,
      decisions: 12,
      workRate: 12,
      offTheBall: 12,
      ...attrOverrides,
    },
    ipRole: 'CM(s)',
    oopRole: 'CM',
    notes: '',
  };
}

function createMemoryStorage(maxBytes?: number): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem(key: string): string | null {
      return map.has(key) ? (map.get(key) as string) : null;
    },
    setItem(key: string, value: string): void {
      if (typeof maxBytes === 'number' && value.length > maxBytes) {
        const err = new Error('Storage quota exceeded');
        err.name = 'QuotaExceededError';
        throw err;
      }
      map.set(key, value);
    },
    removeItem(key: string): void {
      map.delete(key);
    },
  };
}

test('captureProgressionSnapshot enforces rolling cap and deduplicates by saveDate', () => {
  const store = createMemoryStorage();
  const baseSquad = [makePlayer(1001, 'Lucas Peeters', 20)];
  const totalSaves = MAX_PROGRESSION_SNAPSHOTS + 5;

  for (let i = 1; i <= totalSaves; i += 1) {
    const day = String(i).padStart(3, '0');
    captureProgressionSnapshot(`2026-09-${day}`, 'KVV Zelzate', baseSquad, store);
  }

  let archive = loadProgressionArchive(store);
  assert.equal(archive.length, MAX_PROGRESSION_SNAPSHOTS);
  assert.equal(archive[0].saveDate, '2026-09-006');
  const lastDate = `2026-09-${String(totalSaves).padStart(3, '0')}`;
  assert.equal(archive[archive.length - 1].saveDate, lastDate);

  // Re-capturing an existing saveDate deduplicates instead of growing
  const updatedSquad = [makePlayer(1001, 'Lucas Peeters', 20, { determination: 15 })];
  captureProgressionSnapshot(lastDate, 'KVV Zelzate', updatedSquad, store);

  archive = loadProgressionArchive(store);
  assert.equal(archive.length, MAX_PROGRESSION_SNAPSHOTS);
  const matching = archive.filter((s) => s.saveDate === lastDate);
  assert.equal(matching.length, 1);
  assert.equal(matching[0].players[1001].attributes.determination, 15);

  assert.equal(clearProgressionArchive(store), true);
  assert.equal(loadProgressionArchive(store).length, 0);
});

test('captureProgressionSnapshot automatically prunes oldest entries on QuotaExceededError', () => {
  const squad = [makePlayer(2001, 'Player One', 19), makePlayer(2002, 'Player Two', 22)];
  const singlePayloadSize = JSON.stringify([
    buildProgressionSnapshot('2026-10-01', 'KVV Zelzate', squad, '2026-10-01T00:00:00Z'),
  ]).length;

  // Allow roughly 2 snapshots worth of bytes, forcing pruning when a 3rd/4th is added
  const tightStore = createMemoryStorage(Math.floor(singlePayloadSize * 2.3));

  captureProgressionSnapshot('2026-10-01', 'KVV Zelzate', squad, tightStore);
  captureProgressionSnapshot('2026-10-08', 'KVV Zelzate', squad, tightStore);
  const third = captureProgressionSnapshot('2026-10-15', 'KVV Zelzate', squad, tightStore);

  assert.equal(third.saved, true);
  assert.ok(third.prunedCount >= 1, 'Expected at least 1 oldest entry pruned');
  const loaded = loadProgressionArchive(tightStore);
  assert.ok(loaded.length >= 1 && loaded.length <= 2);
  assert.equal(loaded[loaded.length - 1].saveDate, '2026-10-15');
  assert.ok(tightStore.getItem(FM27_PROGRESSION_ARCHIVE_KEY));
});

test('computeProgressionDiff detects risers, fallers, Mentoring Determination Jumps (>= +2), and Youth Intake / Newgen Radar', () => {
  const baseline = buildProgressionSnapshot('2026-09-01', 'KVV Zelzate', [
    makePlayer(3001, 'Mentored Prospect', 18, {
      determination: 10,
      pace: 13,
      passing: 11,
    }),
    makePlayer(3002, 'Small Det Bump', 21, {
      determination: 12,
      stamina: 14,
    }),
    makePlayer(3003, 'Aging Veteran', 33, {
      pace: 12,
      acceleration: 11,
    }),
  ]);

  const latest = buildProgressionSnapshot('2026-12-01', 'KVV Zelzate', [
    makePlayer(3001, 'Mentored Prospect', 18, {
      determination: 13, // +3 -> Mentoring Determination Jump
      pace: 14, // +1 riser
      passing: 12, // +1 riser
    }),
    makePlayer(3002, 'Small Det Bump', 21, {
      determination: 13, // +1 -> NOT a mentoring jump (requires >= 2)
      stamina: 14,
    }),
    makePlayer(3003, 'Aging Veteran', 33, {
      pace: 10, // -2 faller
      acceleration: 10, // -1 faller
    }),
    // Brand-new UIDs since baseline
    makePlayer(9001, 'Academy Wonderkid', 16, {
      determination: 15,
      pace: 14,
    }),
    makePlayer(9002, 'Mid-Season Signing', 24, {
      determination: 12,
      pace: 13,
    }),
  ]);

  const diff = computeProgressionDiff(baseline, latest);

  assert.equal(diff.baselineSaveDate, '2026-09-01');
  assert.equal(diff.latestSaveDate, '2026-12-01');

  // Risers & Fallers
  assert.ok(diff.risers.length >= 4);
  assert.equal(diff.risers[0].uid, 3001);
  assert.equal(diff.risers[0].attributeName, 'determination');
  assert.equal(diff.risers[0].delta, 3);

  assert.equal(diff.fallers.length, 2);
  assert.equal(diff.fallers[0].uid, 3003);
  assert.equal(diff.fallers[0].attributeName, 'pace');
  assert.equal(diff.fallers[0].delta, -2);

  // Mentoring Determination Jumps (strictly attributeName === 'determination' && delta >= 2)
  assert.equal(diff.mentoringDeterminationJumps.length, 1);
  assert.equal(diff.mentoringDeterminationJumps[0].uid, 3001);
  assert.equal(diff.mentoringDeterminationJumps[0].delta, 3);

  // Youth Intake / Newgen Radar
  assert.equal(diff.newgenRadar.length, 2);
  assert.equal(diff.newgenRadar[0].uid, 9001);
  assert.equal(diff.newgenRadar[0].isYouthIntakeHighlight, true);
  assert.equal(diff.newgenRadar[0].abilityStars, 3.0);
  assert.equal(diff.newgenRadar[0].potentialStars, 4.0);
  assert.ok(diff.newgenRadar[0].clubDnaFitPct !== null && diff.newgenRadar[0].clubDnaFitPct >= 50);
  assert.ok(diff.newgenRadar[0].physicalEngineScore >= 50);
  assert.equal(diff.newgenRadar[1].uid, 9002);
  assert.equal(diff.newgenRadar[1].isYouthIntakeHighlight, false);
  assert.equal(diff.youthIntakeHighlights.length, 1);
  assert.equal(diff.youthIntakeHighlights[0].playerName, 'Academy Wonderkid');
});

test('Pack 5 Youth Intake Radar ranks U18 intake players strictly by Star Ratings, Club DNA Fit %, and Physical Score with zero raw CA/PA', () => {
  const baseline = buildProgressionSnapshot('2027-03-01', 'KVV Zelzate', [
    makePlayer(1001, 'Senior Starter', 26),
  ]);

  const rawTopProspect = {
    ...makePlayer(9101, 'High DNA Intake Winger', 16, {
      pace: 16,
      acceleration: 16,
      stamina: 14,
      workRate: 15,
      dribbling: 14,
      determination: 16,
    }),
    position: 'AM (R)',
    ability: 2.5,
    potential: 4.5,
  };
  const rawSecondProspect = {
    ...makePlayer(9102, 'Solid Intake Midfielder', 17, {
      pace: 12,
      acceleration: 12,
      stamina: 13,
      passing: 13,
      determination: 14,
    }),
    position: 'MC',
    ability: 2.0,
    potential: 4.5,
  };
  const rawThirdProspect = {
    ...makePlayer(9103, 'Depth Intake Defender', 16, {
      pace: 11,
      acceleration: 11,
      jumpingReach: 12,
      tackling: 11,
      determination: 11,
    }),
    position: 'DC',
    ability: 1.5,
    potential: 3.5,
  };

  const latest = buildProgressionSnapshot('2027-03-20', 'KVV Zelzate', [
    makePlayer(1001, 'Senior Starter', 26),
    rawThirdProspect,
    rawSecondProspect,
    rawTopProspect,
  ]);

  const diff = computeProgressionDiff(baseline, latest);
  assert.equal(diff.youthIntakeHighlights.length, 3);
  assert.equal(diff.youthIntakeHighlights[0].uid, 9101);
  assert.equal(diff.youthIntakeHighlights[1].uid, 9102);
  assert.equal(diff.youthIntakeHighlights[2].uid, 9103);
  assert.ok(
    diff.youthIntakeHighlights[0].clubDnaFitPct !== null &&
      diff.youthIntakeHighlights[1].clubDnaFitPct !== null &&
      diff.youthIntakeHighlights[0].clubDnaFitPct > diff.youthIntakeHighlights[1].clubDnaFitPct,
  );
  assert.ok(
    diff.youthIntakeHighlights[0].physicalEngineScore >
      diff.youthIntakeHighlights[1].physicalEngineScore,
  );

  // Verify zero raw CA/PA fields exist anywhere in snapshot or radar report
  const serialized = JSON.stringify({ latest, diff });
  assert.doesNotMatch(serialized, /"ca"|"pa"|"currentAbility"|"potentialAbility"/i);
});

test('buildPlayerProgressionSeries tracks chronological star ratings and net attribute deltas', () => {
  const s1 = buildProgressionSnapshot('2026-09-01', 'KVV Zelzate', [
    {
      ...makePlayer(5001, 'Rising Mid', 19, { pace: 12, passing: 12 }),
      ability: 2.5,
      potential: 4.5,
    },
  ]);
  const s2 = buildProgressionSnapshot('2026-11-01', 'KVV Zelzate', [
    {
      ...makePlayer(5001, 'Rising Mid', 19, { pace: 13, passing: 14 }),
      ability: 3.0,
      potential: 4.5,
    },
  ]);
  const s3 = buildProgressionSnapshot('2027-01-01', 'KVV Zelzate', [
    {
      ...makePlayer(5001, 'Rising Mid', 20, { pace: 14, passing: 15 }),
      ability: 3.5,
      potential: 4.5,
    },
  ]);

  const series = buildPlayerProgressionSeries(5001, [s1, s2, s3]);
  assert.equal(series.length, 3);
  assert.equal(series[0].netDeltaFromStart, 0);
  assert.equal(series[1].netDeltaFromStart, 3);
  assert.equal(series[2].netDeltaFromStart, 5);
  assert.equal(series[0].abilityStars, 2.5);
  assert.equal(series[2].abilityStars, 3.5);
  assert.equal(buildPlayerProgressionSeries(undefined, [s1, s2]).length, 0);
});

test('clearProgressionArchive returns false when storage is unavailable or removeItem throws', () => {
  assert.equal(clearProgressionArchive(null), false);

  const throwingStore: StorageLike = {
    getItem: () => null,
    setItem: () => {},
    removeItem: () => {
      throw new Error('SecurityError: storage blocked');
    },
  };
  assert.equal(clearProgressionArchive(throwingStore), false);
});

test('loadProgressionArchive caches parsed payload per storage and invalidates on direct mutation, save, or clear', () => {
  const store = createMemoryStorage();
  const snap1 = buildProgressionSnapshot(
    '2026-09-01',
    'KVV Zelzate',
    [makePlayer(7001, 'Cache Test Player', 20, { pace: 13 })],
    '2026-09-01T00:00:00Z',
  );
  const snap2 = buildProgressionSnapshot(
    '2026-10-01',
    'KVV Zelzate',
    [makePlayer(7001, 'Cache Test Player', 20, { pace: 14 })],
    '2026-10-01T00:00:00Z',
  );

  // Write directly to storage to simulate an existing persisted archive before first load
  store.setItem(FM27_PROGRESSION_ARCHIVE_KEY, JSON.stringify([snap1]));

  const originalParse = JSON.parse;
  let parseCount = 0;
  JSON.parse = ((...args: Parameters<typeof JSON.parse>) => {
    parseCount += 1;
    return originalParse(...args);
  }) as typeof JSON.parse;

  try {
    // First load parses once; second load with unchanged raw payload hits WeakMap cache
    const first = loadProgressionArchive(store);
    const second = loadProgressionArchive(store);
    assert.equal(parseCount, 1, 'Expected JSON.parse to run once for unchanged storage');
    assert.equal(first.length, 1);
    assert.equal(first[0].saveDate, '2026-09-01');
    assert.equal(Object.is(first, second), true);

    // Direct storage mutation bypasses stale cache by validating raw string
    store.setItem(FM27_PROGRESSION_ARCHIVE_KEY, JSON.stringify([snap1, snap2]));
    const afterDirectMutation = loadProgressionArchive(store);
    assert.equal(parseCount, 2, 'Expected JSON.parse to re-run after direct storage mutation');
    assert.equal(afterDirectMutation.length, 2);
    assert.equal(afterDirectMutation[1].saveDate, '2026-10-01');

    // saveProgressionArchive updates the cache so subsequent load skips JSON.parse
    const saveResult = saveProgressionArchive([snap2], store);
    assert.equal(saveResult.saved, true);
    const afterSave = loadProgressionArchive(store);
    assert.equal(
      parseCount,
      2,
      'Expected loadProgressionArchive to hit cache populated by saveProgressionArchive',
    );
    assert.equal(afterSave.length, 1);
    assert.equal(afterSave[0].saveDate, '2026-10-01');

    // clearProgressionArchive invalidates cache and returns empty array
    assert.equal(clearProgressionArchive(store), true);
    const afterClear = loadProgressionArchive(store);
    assert.equal(afterClear.length, 0);
    assert.equal(parseCount, 2);
  } finally {
    JSON.parse = originalParse;
  }
});

function makeShortlistTarget(
  overrides: Partial<RecruitmentTarget> & { uid: number; name: string },
): RecruitmentTarget {
  return {
    age: 22,
    nationality: 'Belgium',
    primaryPosition: 'MC',
    currentClub: 'KRC Genk',
    currentWagePw: 1500,
    transferValue: 500_000,
    transferValueState: 'ok',
    isFreeAgent: false,
    contractExpiryMonths: 24,
    demandedWageEur: 1600,
    attributes: { pace: 14, passing: 15 },
    ...overrides,
  };
}

test('R367: buildProgressionSnapshot & captureProgressionSnapshot record visible shortlist fields only with zero raw CA/PA', () => {
  const store = createMemoryStorage();
  const squad = [makePlayer(6001, 'Squad Midfielder', 23)];
  const targetWithClauses = {
    ...makeShortlistTarget({
      uid: 7001,
      name: 'Bram Verstraete',
      currentClub: 'OH Leuven',
      transferValue: 750_000,
      transferValueState: 'ok',
      currentWagePw: 2200,
      contractExpiryMonths: 18,
      isFreeAgent: false,
      contractDetails: {
        promisedPlayingTime: 'Regular Starter',
        releaseClauses: [
          { type: 'Minimum Fee Release Clause', amount: 1_200_000 },
          { type: 'Foreign Club Release Clause', amount: 900_000 },
        ],
        optionalExtensionYears: 0,
        bonuses: {},
        loanWageContributionPct: null,
      },
    }),
    ca: 145,
    pa: 170,
    currentAbility: 145,
    potentialAbility: 170,
  } as RecruitmentTarget;

  const res = captureProgressionSnapshot(
    '2026-11-01',
    'KVV Zelzate',
    squad,
    store,
    '2026-11-01T10:00:00Z',
    [targetWithClauses],
  );
  assert.equal(res.saved, true);

  const loaded = loadProgressionArchive(store);
  assert.equal(loaded.length, 1);
  const snapTarget = loaded[0].shortlistTargets?.[7001];
  assert.ok(snapTarget, 'Expected shortlist target 7001 to be stored');
  assert.equal(snapTarget.uid, 7001);
  assert.equal(snapTarget.name, 'Bram Verstraete');
  assert.equal(snapTarget.currentClub, 'OH Leuven');
  assert.equal(snapTarget.transferValue, 750_000);
  assert.equal(snapTarget.transferValueState, 'ok');
  assert.equal(snapTarget.currentWagePw, 2200);
  assert.equal(snapTarget.contractExpiryMonths, 18);
  assert.equal(snapTarget.isFreeAgent, false);
  assert.equal(snapTarget.minReleaseClause, 900_000);

  const serialized = JSON.stringify(loaded[0].shortlistTargets);
  assert.doesNotMatch(serialized, /"ca":|"pa":|"currentAbility":|"potentialAbility":/i);
});

test('R367: legacy ProgressionSnapshot records without shortlistTargets load cleanly and yield empty watchlist diffs', () => {
  const store = createMemoryStorage();
  const legacyBaseline = buildProgressionSnapshot('2026-09-01', 'KVV Zelzate', [
    makePlayer(6101, 'Legacy Player', 21),
  ]);
  const legacyLatest = buildProgressionSnapshot('2026-10-01', 'KVV Zelzate', [
    makePlayer(6101, 'Legacy Player', 21),
  ]);
  assert.equal(legacyBaseline.shortlistTargets, undefined);

  store.setItem(FM27_PROGRESSION_ARCHIVE_KEY, JSON.stringify([legacyBaseline, legacyLatest]));
  const loaded = loadProgressionArchive(store);
  assert.equal(loaded.length, 2);
  assert.equal(loaded[0].shortlistTargets, undefined);

  const diff = computeShortlistWatchlistDiff(loaded[0], loaded[1], '£');
  assert.deepEqual(diff.changes, []);
  assert.deepEqual(diff.changesByUid, {});
  assert.equal(selectLatestShortlistWatchlistDiff(loaded, 'KVV Zelzate', '£'), null);
});

test('R367: computeShortlistWatchlistDiff detects price drops, status flips, clause changes, expiring contracts, and club moves', () => {
  const squad = [makePlayer(6201, 'Own Midfielder', 24)];
  const baseTargets: RecruitmentTarget[] = [
    makeShortlistTarget({
      uid: 8001,
      name: 'Price Drop Striker',
      currentClub: 'Cercle Brugge',
      transferValue: 800_000,
      transferValueState: 'ok',
      contractExpiryMonths: 14,
      contractDetails: {
        promisedPlayingTime: 'Important Player',
        releaseClauses: [{ type: 'Minimum Fee Release Clause', amount: 1_500_000 }],
        optionalExtensionYears: 0,
        bonuses: {},
        loanWageContributionPct: null,
      },
    }),
    makeShortlistTarget({
      uid: 8002,
      name: 'Free Agent Flip',
      currentClub: 'KV Kortrijk',
      transferValue: 200_000,
      isFreeAgent: false,
      contractExpiryMonths: 4,
    }),
    makeShortlistTarget({
      uid: 8003,
      name: 'Unlocked Star',
      currentClub: 'Club Brugge',
      transferValue: 9_999_999,
      transferValueState: 'capped',
      contractExpiryMonths: 10,
    }),
    makeShortlistTarget({
      uid: 8004,
      name: 'Moved Winger',
      currentClub: 'Westerlo',
      transferValue: 400_000,
      contractExpiryMonths: 20,
      contractDetails: {
        promisedPlayingTime: 'Squad Player',
        releaseClauses: [{ type: 'Release Clause', amount: 600_000 }],
        optionalExtensionYears: 0,
        bonuses: {},
        loanWageContributionPct: null,
      },
    }),
  ];

  const latestTargets: RecruitmentTarget[] = [
    makeShortlistTarget({
      uid: 8001,
      name: 'Price Drop Striker',
      currentClub: 'Cercle Brugge',
      transferValue: 550_000,
      transferValueState: 'ok',
      contractExpiryMonths: 11,
      contractDetails: {
        promisedPlayingTime: 'Important Player',
        releaseClauses: [{ type: 'Minimum Fee Release Clause', amount: 1_100_000 }],
        optionalExtensionYears: 0,
        bonuses: {},
        loanWageContributionPct: null,
      },
    }),
    makeShortlistTarget({
      uid: 8002,
      name: 'Free Agent Flip',
      currentClub: undefined,
      transferValue: 0,
      transferValueState: 'zero',
      isFreeAgent: true,
      contractExpiryMonths: 0,
    }),
    makeShortlistTarget({
      uid: 8003,
      name: 'Unlocked Star',
      currentClub: 'Club Brugge',
      transferValue: 1_200_000,
      transferValueState: 'ok',
      contractExpiryMonths: 5,
    }),
    makeShortlistTarget({
      uid: 8004,
      name: 'Moved Winger',
      currentClub: 'Standard Liege',
      transferValue: 400_000,
      contractExpiryMonths: 20,
      contractDetails: {
        promisedPlayingTime: 'Squad Player',
        releaseClauses: [],
        optionalExtensionYears: 0,
        bonuses: {},
        loanWageContributionPct: null,
      },
    }),
  ];

  const snap1 = buildProgressionSnapshot(
    '2026-09-01',
    'KVV Zelzate',
    squad,
    '2026-09-01T00:00:00Z',
    baseTargets,
  );
  const snap2 = buildProgressionSnapshot(
    '2026-12-01',
    'KVV Zelzate',
    squad,
    '2026-12-01T00:00:00Z',
    latestTargets,
  );

  const report = selectLatestShortlistWatchlistDiff([snap1, snap2], 'KVV Zelzate', '£');
  assert.ok(report, 'Expected watchlist diff report');
  assert.equal(report.changes.length, 4);

  const t1Badges = report.changesByUid[8001]?.badges ?? [];
  assert.ok(t1Badges.some((b) => b.kind === 'price_drop' && b.label.includes('250K')));
  assert.ok(t1Badges.some((b) => b.kind === 'clause_change' && b.label.includes('↓')));
  assert.ok(t1Badges.some((b) => b.kind === 'expiring_contract' && b.label === 'Expiring ≤12m'));

  const t2Badges = report.changesByUid[8002]?.badges ?? [];
  assert.ok(t2Badges.some((b) => b.kind === 'status_flip' && b.label === 'Now Free Agent'));

  const t3Badges = report.changesByUid[8003]?.badges ?? [];
  assert.ok(t3Badges.some((b) => b.kind === 'status_flip' && b.label === 'Now Available'));
  assert.ok(t3Badges.some((b) => b.kind === 'expiring_contract' && b.label === 'Bosman ≤6m'));

  const t4Badges = report.changesByUid[8004]?.badges ?? [];
  assert.ok(t4Badges.some((b) => b.kind === 'club_move' && b.label === 'Moved → Standard Liege'));
  assert.ok(t4Badges.some((b) => b.kind === 'clause_change' && b.label === 'Clause Removed'));
});

test('R373: captures optional visible personality and mentoringGroups, stays backward-compatible with legacy snapshots, and computes mentored vs unmentored progress', () => {
  const store = createMemoryStorage();

  // Legacy snapshot without personality or mentoringGroups loads cleanly
  const legacyRaw = [
    {
      saveDate: '2026-08-01',
      capturedAt: '2026-08-01T00:00:00Z',
      clubName: 'KVV Zelzate',
      playerCount: 1,
      players: {
        9501: {
          uid: 9501,
          name: 'Legacy Youth',
          age: 19,
          position: 'MC',
          abilityStars: 2.5,
          potentialStars: 4.0,
          attributes: { determination: 11 },
        },
      },
    },
  ];
  store.setItem(FM27_PROGRESSION_ARCHIVE_KEY, JSON.stringify(legacyRaw));
  const loadedLegacy = loadProgressionArchive(store);
  assert.equal(loadedLegacy.length, 1);
  assert.equal(loadedLegacy[0].mentoringGroups, undefined);
  assert.equal(loadedLegacy[0].players[9501]?.personality, undefined);

  // Capture two R373 snapshots with personality + mentoringGroups
  const baselineSquad: PlayerRecord[] = [
    {
      ...makePlayer(9601, 'Captain Mentor', 29, { determination: 17 }),
      personality: 'Model Professional',
    },
    {
      ...makePlayer(9602, 'Mentored Kid A', 19, { determination: 10 }),
      personality: 'Balanced',
    },
    {
      ...makePlayer(9603, 'Mentored Kid B', 20, { determination: 11 }),
      personality: 'Fairly Ambitious',
    },
    {
      ...makePlayer(9604, 'Unmentored Kid', 19, { determination: 12 }),
      personality: 'Balanced',
    },
  ];
  const latestSquad: PlayerRecord[] = [
    {
      ...makePlayer(9601, 'Captain Mentor', 29, { determination: 17 }),
      personality: 'Model Professional',
    },
    {
      ...makePlayer(9602, 'Mentored Kid A', 19, { determination: 13 }),
      personality: 'Resolute',
    },
    {
      ...makePlayer(9603, 'Mentored Kid B', 20, { determination: 12 }),
      personality: 'Fairly Professional',
    },
    {
      ...makePlayer(9604, 'Unmentored Kid', 19, { determination: 12 }),
      personality: 'Balanced',
    },
  ];

  const mentoringGroups = [
    {
      groupNumber: 1,
      label: 'Unit 1 — Core',
      members: ['Captain Mentor', 'Mentored Kid A', 'Mentored Kid B'],
    },
  ];

  const snap1 = buildProgressionSnapshot(
    '2026-09-01',
    'KVV Zelzate',
    baselineSquad,
    '2026-09-01T00:00:00Z',
    undefined,
    mentoringGroups,
  );
  const snap2 = buildProgressionSnapshot(
    '2026-12-01',
    'KVV Zelzate',
    latestSquad,
    '2026-12-01T00:00:00Z',
    undefined,
    mentoringGroups,
  );

  assert.equal(snap1.players[9602]?.personality, 'Balanced');
  assert.equal(snap2.players[9602]?.personality, 'Resolute');
  assert.equal(snap2.mentoringGroups?.length, 1);

  const diff = computeProgressionDiff(snap1, snap2);
  assert.equal(diff.mentoringProgress.hasMentoringData, true);
  assert.equal(diff.mentoringProgress.mentored.youngsterCount, 2);
  assert.equal(diff.mentoringProgress.mentored.avgDeterminationDelta, 2); // (+3 + +1) / 2 = +2.0
  assert.equal(diff.mentoringProgress.mentored.improvedCount, 2);
  assert.equal(diff.mentoringProgress.unmentored.youngsterCount, 1);
  assert.equal(diff.mentoringProgress.unmentored.avgDeterminationDelta, 0);
  assert.equal(diff.mentoringProgress.unmentored.improvedCount, 0);

  assert.equal(diff.mentoringProgress.byGroup.length, 1);
  assert.equal(diff.mentoringProgress.byGroup[0]?.groupLabel, 'Unit 1 — Core');
  assert.equal(diff.mentoringProgress.byGroup[0]?.youngsterCount, 2);
  assert.equal(diff.mentoringProgress.byGroup[0]?.avgDeterminationDelta, 2);

  assert.equal(diff.mentoringProgress.personalityTransitions.length, 2);
  const kidATransition = diff.mentoringProgress.personalityTransitions.find((t) => t.uid === 9602);
  assert.ok(kidATransition);
  assert.equal(kidATransition.fromPersonality, 'Balanced');
  assert.equal(kidATransition.toPersonality, 'Resolute');
  assert.equal(kidATransition.mentoringGroupLabel, 'Unit 1 — Core');
  assert.equal(kidATransition.determinationDelta, 3);

  const serialized = JSON.stringify({ snap1, snap2, diff });
  assert.doesNotMatch(serialized, /"ca"|"pa"|"currentAbility"|"potentialAbility"/i);
});

test('R399: computeShortlistWatchlistDiff emits Bosman badge for 1m imminent and legacy 0m targets with valid expires date, and skips unknown expiry', () => {
  const baseSnap = buildProgressionSnapshot(
    '2026-12-01',
    'KVV Zelzate',
    [makePlayer(1, 'Keeper', 25, { reflexes: 13 })],
    '2026-12-01T00:00:00Z',
    [
      {
        uid: 9101,
        name: 'Imminent 1m Target',
        age: 24,
        nationality: 'Belgium',
        primaryPosition: 'MC',
        currentClub: 'Rival A',
        currentWagePw: 5000,
        transferValue: 100000,
        transferValueState: 'ok',
        isFreeAgent: false,
        contractExpiryMonths: 8,
        expires: '30/06/2027',
        demandedWageEur: 0,
        attributes: {},
      },
      {
        uid: 9102,
        name: 'Legacy 0m Imminent Target',
        age: 24,
        nationality: 'Belgium',
        primaryPosition: 'MC',
        currentClub: 'Rival B',
        currentWagePw: 5000,
        transferValue: 100000,
        transferValueState: 'ok',
        isFreeAgent: false,
        contractExpiryMonths: 8,
        expires: '30/06/2027',
        demandedWageEur: 0,
        attributes: {},
      },
      {
        uid: 9103,
        name: 'Unknown Expiry Target',
        age: 24,
        nationality: 'Belgium',
        primaryPosition: 'MC',
        currentClub: 'Rival C',
        currentWagePw: 5000,
        transferValue: 100000,
        transferValueState: 'ok',
        isFreeAgent: false,
        contractExpiryMonths: 8,
        expires: null,
        demandedWageEur: 0,
        attributes: {},
      },
    ],
  );

  const latestSnap = buildProgressionSnapshot(
    '2027-06-20',
    'KVV Zelzate',
    [makePlayer(1, 'Keeper', 25, { reflexes: 13 })],
    '2027-06-20T00:00:00Z',
    [
      {
        uid: 9101,
        name: 'Imminent 1m Target',
        age: 24,
        nationality: 'Belgium',
        primaryPosition: 'MC',
        currentClub: 'Rival A',
        currentWagePw: 5000,
        transferValue: 100000,
        transferValueState: 'ok',
        isFreeAgent: false,
        contractExpiryMonths: 1,
        expires: '30/06/2027',
        demandedWageEur: 0,
        attributes: {},
      },
      {
        uid: 9102,
        name: 'Legacy 0m Imminent Target',
        age: 24,
        nationality: 'Belgium',
        primaryPosition: 'MC',
        currentClub: 'Rival B',
        currentWagePw: 5000,
        transferValue: 100000,
        transferValueState: 'ok',
        isFreeAgent: false,
        contractExpiryMonths: 0,
        expires: '30/06/2027',
        demandedWageEur: 0,
        attributes: {},
      },
      {
        uid: 9103,
        name: 'Unknown Expiry Target',
        age: 24,
        nationality: 'Belgium',
        primaryPosition: 'MC',
        currentClub: 'Rival C',
        currentWagePw: 5000,
        transferValue: 100000,
        transferValueState: 'ok',
        isFreeAgent: false,
        contractExpiryMonths: 0,
        expires: null,
        demandedWageEur: 0,
        attributes: {},
      },
    ],
  );

  const report = computeShortlistWatchlistDiff(baseSnap, latestSnap);
  assert.ok(
    (report.changesByUid[9101]?.badges ?? []).some(
      (b) => b.kind === 'expiring_contract' && b.label === 'Bosman ≤6m',
    ),
  );
  assert.ok(
    (report.changesByUid[9102]?.badges ?? []).some(
      (b) => b.kind === 'expiring_contract' && b.label === 'Bosman ≤6m',
    ),
  );
  assert.equal(report.changesByUid[9103], undefined);
});

test('R406: captureProgressionSnapshot preserves same-date snapshots across different clubs and deduplicates same club + date', () => {
  const store = createMemoryStorage();
  const arsenalSquad = [makePlayer(4001, 'Bukayo Saka', 24, { pace: 16 })];
  const barcaSquad = [makePlayer(4002, 'Pedri', 23, { passing: 17 })];

  captureProgressionSnapshot('01/07/2026', 'Arsenal', arsenalSquad, store, '2026-07-01T10:00:00Z');
  captureProgressionSnapshot('01/07/2026', 'Barcelona', barcaSquad, store, '2026-07-01T11:00:00Z');

  let archive = loadProgressionArchive(store);
  assert.equal(archive.length, 2);
  assert.deepEqual(
    archive.map((s) => `${s.clubName}@${s.saveDate}`),
    ['Arsenal@01/07/2026', 'Barcelona@01/07/2026'],
  );

  // Re-saving Arsenal on the same date updates Arsenal without removing Barcelona
  const updatedArsenal = [makePlayer(4001, 'Bukayo Saka', 24, { pace: 17 })];
  captureProgressionSnapshot(
    '01/07/2026',
    '  arsenal ',
    updatedArsenal,
    store,
    '2026-07-01T12:00:00Z',
  );
  archive = loadProgressionArchive(store);
  assert.equal(archive.length, 2);
  const arsenalSnap = archive.find((s) => s.clubName.toLowerCase() === 'arsenal');
  const barcaSnap = archive.find((s) => s.clubName.toLowerCase() === 'barcelona');
  assert.ok(arsenalSnap && barcaSnap);
  assert.equal(arsenalSnap.players[4001].attributes.pace, 17);
  assert.equal(barcaSnap.players[4002].attributes.passing, 17);
});

test('R406: out-of-order re-imports and normalized archives sort chronologically by parsed saveDate', () => {
  const store = createMemoryStorage();
  const sepSquad = [makePlayer(5101, 'Chrono Wing', 20, { pace: 17 })];
  const augSquad = [makePlayer(5101, 'Chrono Wing', 20, { pace: 15 })];

  // Import newer save first, then older backup save later
  captureProgressionSnapshot('01/09/2026', 'Arsenal', sepSquad, store, '2026-09-02T10:00:00Z');
  const res = captureProgressionSnapshot(
    '01/08/2026',
    'Arsenal',
    augSquad,
    store,
    '2026-09-05T10:00:00Z',
  );

  assert.deepEqual(
    res.archive.map((s) => s.saveDate),
    ['01/08/2026', '01/09/2026'],
  );
  const series = buildPlayerProgressionSeries(5101, res.archive);
  assert.equal(series.length, 2);
  assert.equal(series[0].saveDate, '01/08/2026');
  assert.equal(series[1].saveDate, '01/09/2026');
  assert.equal(series[1].netDeltaFromStart, 2);

  // Loading an unsorted legacy persisted archive also normalizes chronologically
  const rawUnsorted = [
    buildProgressionSnapshot('01/09/2026', 'Arsenal', sepSquad, '2026-09-01T08:00:00Z'),
    buildProgressionSnapshot('01/08/2026', 'Arsenal', augSquad, '2026-09-03T08:00:00Z'),
  ];
  store.setItem(FM27_PROGRESSION_ARCHIVE_KEY, JSON.stringify(rawUnsorted));
  const loaded = loadProgressionArchive(store);
  assert.deepEqual(
    loaded.map((s) => s.saveDate),
    ['01/08/2026', '01/09/2026'],
  );
  const loadedSeries = buildPlayerProgressionSeries(5101, loaded);
  assert.equal(loadedSeries[1].netDeltaFromStart, 2);
});

test('R469: saveProgressionArchive serializes working archive only once per write', () => {
  const store = createMemoryStorage();
  const snap = buildProgressionSnapshot(
    '01/09/2026',
    'Arsenal',
    [makePlayer(6101, 'Single Pass', 21, { pace: 15 })],
    '2026-09-01T10:00:00Z',
  );

  let stringifyCalls = 0;
  const origStringify = JSON.stringify;
  JSON.stringify = ((...args: Parameters<typeof JSON.stringify>) => {
    stringifyCalls += 1;
    return origStringify(...args);
  }) as typeof JSON.stringify;
  try {
    const res = saveProgressionArchive([snap], store);
    assert.equal(res.ok, true);
    assert.equal(res.saved, true);
    assert.equal(stringifyCalls, 1, 'saveProgressionArchive must call JSON.stringify only once');
  } finally {
    JSON.stringify = origStringify;
  }

  // Subsequent loadProgressionArchive hits the cache populated with the same serialized string
  const loaded = loadProgressionArchive(store);
  assert.equal(loaded.length, 1);
  assert.equal(loaded[0].saveDate, '01/09/2026');
});

test('R557: progression snapshots, diffs, and series ignore unencoded 0 attributes and anchor per-attribute baselines', () => {
  const zeroAttrsPlayer = makePlayer(7101, 'Fast Sync Mid', 20, {
    pace: 0,
    acceleration: 0,
    jumpingReach: 0,
    stamina: 0,
    passing: 0,
    determination: 0,
    tackling: 0,
    finishing: 0,
    firstTouch: 0,
    decisions: 0,
    workRate: 0,
    offTheBall: 0,
  });
  const decodedPlayer = makePlayer(7101, 'Fast Sync Mid', 20, {
    pace: 14,
    acceleration: 14,
    jumpingReach: 11,
    stamina: 15,
    passing: 15,
    determination: 15,
    tackling: 12,
    finishing: 11,
    firstTouch: 14,
    decisions: 13,
    workRate: 14,
    offTheBall: 12,
  });
  const developedPlayer = makePlayer(7101, 'Fast Sync Mid', 20, {
    pace: 14,
    acceleration: 15,
    jumpingReach: 11,
    stamina: 15,
    passing: 16,
    determination: 17,
    tackling: 12,
    finishing: 11,
    firstTouch: 14,
    decisions: 13,
    workRate: 14,
    offTheBall: 12,
  });

  // 1. Snapshot extraction drops 0 attributes
  const fastSyncSnap = buildProgressionSnapshot(
    '2026-09-01',
    'KVV Zelzate',
    [zeroAttrsPlayer],
    '2026-09-01T10:00:00Z',
  );
  assert.deepEqual(fastSyncSnap.players[7101].attributes, {});

  const fullSnap1 = buildProgressionSnapshot(
    '2026-10-01',
    'KVV Zelzate',
    [decodedPlayer],
    '2026-10-01T10:00:00Z',
  );
  const fullSnap2 = buildProgressionSnapshot(
    '2026-11-01',
    'KVV Zelzate',
    [developedPlayer],
    '2026-11-01T10:00:00Z',
  );

  // 2. Diffing Fast Sync -> Full Save produces zero fake shifts or mentoring jumps
  const fastToFullDiff = computeProgressionDiff(fastSyncSnap, fullSnap1);
  assert.equal(fastToFullDiff.majorShiftsCount, 0);
  assert.equal(fastToFullDiff.risers.length, 0);
  assert.equal(fastToFullDiff.fallers.length, 0);
  assert.equal(fastToFullDiff.mentoringDeterminationJumps.length, 0);

  // 3. Even un-normalized raw legacy snapshots with 0 attributes produce zero fake deltas
  const rawLegacyBase: ProgressionSnapshot = {
    saveDate: '2026-09-01',
    clubName: 'KVV Zelzate',
    capturedAt: '2026-09-01T10:00:00Z',
    players: {
      7101: {
        uid: 7101,
        name: 'Fast Sync Mid',
        position: 'M (C)',
        age: 20,
        personality: 'Balanced',
        attributes: { passing: 0, determination: 0, pace: 0 },
      },
    },
  };
  const rawLegacyDiff = computeProgressionDiff(rawLegacyBase, fullSnap1);
  assert.equal(rawLegacyDiff.majorShiftsCount, 0);
  assert.equal(rawLegacyDiff.risers.length, 0);
  assert.equal(rawLegacyDiff.mentoringDeterminationJumps.length, 0);
  assert.equal(rawLegacyDiff.mentoringProgress.unmentored.avgDeterminationDelta, null);

  // 4. Unencoded newgen does not receive a fabricated 50/100 physical engine score
  const emptyBase = buildProgressionSnapshot('2026-08-01', 'KVV Zelzate', []);
  const newgenDiff = computeProgressionDiff(emptyBase, fastSyncSnap);
  assert.equal(newgenDiff.newgenRadar.length, 1);
  assert.equal(newgenDiff.newgenRadar[0].physicalEngineScore, 0);
  assert.equal(newgenDiff.newgenRadar[0].determination, 0);
  assert.equal(newgenDiff.newgenRadar[0].pace, 0);

  // 5. buildPlayerProgressionSeries ignores 0s and anchors each attribute to its first valid 1-20 snapshot
  const series = buildPlayerProgressionSeries(7101, [rawLegacyBase, fullSnap1, fullSnap2]);
  assert.equal(series.length, 3);
  assert.equal(series[0].avgCoreAttr, 0);
  assert.equal(series[0].netDeltaFromStart, 0);
  assert.ok(series[1].avgCoreAttr > 12);
  assert.equal(series[1].netDeltaFromStart, 0);
  assert.equal(series[2].netDeltaFromStart, 4); // acceleration +1, passing +1, determination +2
});

test('R557: computeShortlistWatchlistDiff resolves 0m contractExpiryMonths against expires and saveDate without false Bosman badges', () => {
  const baseSnap = buildProgressionSnapshot(
    '2026-10-01',
    'KVV Zelzate',
    [makePlayer(1, 'Keeper', 25, { reflexes: 13 })],
    '2026-10-01T00:00:00Z',
    [
      {
        uid: 9201,
        name: 'Long-Term Target',
        age: 22,
        nationality: 'Belgium',
        primaryPosition: 'MC',
        currentClub: 'Rival A',
        currentWagePw: 5000,
        transferValue: 500000,
        transferValueState: 'ok',
        isFreeAgent: false,
        contractExpiryMonths: 36,
        expires: '30/06/2030',
        demandedWageEur: 0,
        attributes: {},
      },
      {
        uid: 9202,
        name: 'Expiring Window Target',
        age: 24,
        nationality: 'Belgium',
        primaryPosition: 'DC',
        currentClub: 'Rival B',
        currentWagePw: 4000,
        transferValue: 300000,
        transferValueState: 'ok',
        isFreeAgent: false,
        contractExpiryMonths: 14,
        expires: '30/06/2027',
        demandedWageEur: 0,
        attributes: {},
      },
      {
        uid: 9203,
        name: 'Unparseable Date Target',
        age: 25,
        nationality: 'Belgium',
        primaryPosition: 'ST',
        currentClub: 'Rival C',
        currentWagePw: 4500,
        transferValue: 350000,
        transferValueState: 'ok',
        isFreeAgent: false,
        contractExpiryMonths: 14,
        expires: 'Unknown',
        demandedWageEur: 0,
        attributes: {},
      },
    ],
  );

  const latestSnap = buildProgressionSnapshot(
    '2026-12-01',
    'KVV Zelzate',
    [makePlayer(1, 'Keeper', 25, { reflexes: 13 })],
    '2026-12-01T00:00:00Z',
    [
      {
        uid: 9201,
        name: 'Long-Term Target',
        age: 22,
        nationality: 'Belgium',
        primaryPosition: 'MC',
        currentClub: 'Rival A',
        currentWagePw: 5000,
        transferValue: 500000,
        transferValueState: 'ok',
        isFreeAgent: false,
        contractExpiryMonths: null as unknown as number,
        expires: '30/06/2030',
        demandedWageEur: 0,
        attributes: {},
      },
      {
        uid: 9202,
        name: 'Expiring Window Target',
        age: 24,
        nationality: 'Belgium',
        primaryPosition: 'DC',
        currentClub: 'Rival B',
        currentWagePw: 4000,
        transferValue: 300000,
        transferValueState: 'ok',
        isFreeAgent: false,
        contractExpiryMonths: null as unknown as number,
        expires: '30/06/2027',
        demandedWageEur: 0,
        attributes: {},
      },
      {
        uid: 9203,
        name: 'Unparseable Date Target',
        age: 25,
        nationality: 'Belgium',
        primaryPosition: 'ST',
        currentClub: 'Rival C',
        currentWagePw: 4500,
        transferValue: 350000,
        transferValueState: 'ok',
        isFreeAgent: false,
        contractExpiryMonths: null as unknown as number,
        expires: 'Unknown',
        demandedWageEur: 0,
        attributes: {},
      },
    ],
  );

  const report = computeShortlistWatchlistDiff(baseSnap, latestSnap);
  // Far-future 30/06/2030 (43m left) must NOT emit Bosman <=6m or Expiring <=12m
  assert.equal(report.changesByUid[9201], undefined);
  // 30/06/2027 on 2026-12-01 is 7m left -> Expiring <=12m (not Bosman <=6m)
  assert.deepEqual(
    report.changesByUid[9202]?.badges.map((b) => b.label),
    ['Expiring ≤12m'],
  );
  // Unparseable expires -> treated as unknown (no badge)
  assert.equal(report.changesByUid[9203], undefined);

  // Unparseable saveDate with contractExpiryMonths === 0 also emits no expiry badge
  const badDateLatest: ProgressionSnapshot = {
    ...latestSnap,
    saveDate: 'not-a-date',
  };
  const badDateReport = computeShortlistWatchlistDiff(baseSnap, badDateLatest);
  assert.equal(badDateReport.changesByUid[9201], undefined);
  assert.equal(badDateReport.changesByUid[9202], undefined);
});

test('R614: buildProgressionSnapshot persists onLoan and omits unencoded zero star ratings without clamping to 1', () => {
  const loanee: PlayerRecord = {
    ...makePlayer(9301, 'Incoming Loanee', 23),
    onLoan: true,
    ability: 3.5,
    potential: 4.0,
  };
  const unrated: PlayerRecord = {
    ...makePlayer(9302, 'Unrated Permanent', 22),
    onLoan: false,
    ability: 0,
    potential: 0,
  };
  const halfStar: PlayerRecord = {
    ...makePlayer(9303, 'Half Star Youth', 17),
    ability: 0.5,
    potential: 2.5,
  };

  const snap = buildProgressionSnapshot('2026-10-01', 'KVV Zelzate', [loanee, unrated, halfStar]);
  assert.equal(snap.players[9301].onLoan, true);
  assert.equal(snap.players[9301].abilityStars, 3.5);
  assert.equal(snap.players[9301].potentialStars, 4.0);

  assert.equal('onLoan' in snap.players[9302], false);
  assert.equal(snap.players[9302].abilityStars, undefined);
  assert.equal(snap.players[9302].potentialStars, undefined);

  assert.equal(snap.players[9303].abilityStars, 0.5);
  assert.equal(snap.players[9303].potentialStars, 2.5);
});

test('R614: buildPlayerProgressionSeries and selectLatestShortlistWatchlistDiff sort unsorted archives chronologically without mutating input', () => {
  const earlier = buildProgressionSnapshot(
    '2026-08-01',
    'KVV Zelzate',
    [
      {
        ...makePlayer(9401, 'Growing Striker', 19, {
          finishing: 10,
          pace: 12,
          offTheBall: 11,
          firstTouch: 10,
        }),
        position: 'ST',
        ability: 2.5,
        potential: 4.5,
      },
    ],
    '2026-08-01T10:00:00Z',
    [
      {
        uid: 9410,
        name: 'Shortlist Target',
        nationality: 'Belgium',
        primaryPosition: 'CM',
        age: 22,
        currentClub: 'Old Club',
        currentWagePw: 5_000,
        transferValue: 2_000_000,
        transferValueState: 'ok',
        isFreeAgent: false,
        contractExpiryMonths: 24,
        expires: '30/06/2028',
        demandedWageEur: 0,
        attributes: {},
      },
    ],
  );

  const later = buildProgressionSnapshot(
    '2026-12-01',
    'KVV Zelzate',
    [
      {
        ...makePlayer(9401, 'Growing Striker', 19, {
          finishing: 12,
          pace: 13,
          offTheBall: 12,
          firstTouch: 10,
        }),
        position: 'ST',
        ability: 3.0,
        potential: 4.5,
      },
    ],
    '2026-12-01T10:00:00Z',
    [
      {
        uid: 9410,
        name: 'Shortlist Target',
        nationality: 'Belgium',
        primaryPosition: 'CM',
        age: 22,
        currentClub: 'New Club',
        currentWagePw: 5_000,
        transferValue: 1_500_000,
        transferValueState: 'ok',
        isFreeAgent: false,
        contractExpiryMonths: 20,
        expires: '30/06/2028',
        demandedWageEur: 0,
        attributes: {},
      },
    ],
  );

  // Supply archive in descending (newest-first) order
  const descendingArchive = [later, earlier];
  const originalDates = descendingArchive.map((s) => s.saveDate);

  const series = buildPlayerProgressionSeries(9401, descendingArchive);
  assert.equal(series.length, 2);
  assert.equal(series[0].saveDate, '2026-08-01');
  assert.equal(series[1].saveDate, '2026-12-01');
  assert.equal(series[0].netDeltaFromStart, 0);
  assert.equal(series[1].netDeltaFromStart, 4);

  const watchlistDiff = selectLatestShortlistWatchlistDiff(descendingArchive, 'KVV Zelzate', '£');
  assert.ok(watchlistDiff);
  assert.equal(watchlistDiff.baselineSaveDate, '2026-08-01');
  assert.equal(watchlistDiff.latestSaveDate, '2026-12-01');
  assert.ok(watchlistDiff.changesByUid[9410]);

  // Verify caller array was never mutated
  assert.deepEqual(
    descendingArchive.map((s) => s.saveDate),
    originalDates,
  );
});

test('R658: computeShortlistWatchlistDiff rejects unset valuations, suppresses unset status flips, preserves legacy undefined state, and rejects reversed snapshots', () => {
  const baseSnap = buildProgressionSnapshot(
    '2027-07-01',
    'KVV Zelzate',
    [makePlayer(9501, 'Squad Mid', 24)],
    '2027-07-01T10:00:00Z',
    [
      {
        uid: 9601,
        name: 'Ok To Unset',
        nationality: 'Belgium',
        primaryPosition: 'CM',
        age: 22,
        currentClub: 'Club A',
        currentWagePw: 5_000,
        transferValue: 10_000_000,
        transferValueState: 'ok',
        isFreeAgent: false,
        contractExpiryMonths: 24,
        expires: '30/06/2029',
        demandedWageEur: 0,
        attributes: {},
      },
      {
        uid: 9602,
        name: 'Capped To Unset',
        nationality: 'Belgium',
        primaryPosition: 'ST',
        age: 22,
        currentClub: 'Club B',
        currentWagePw: 5_000,
        transferValue: 2_147_483_647,
        transferValueState: 'capped',
        isFreeAgent: false,
        contractExpiryMonths: 24,
        expires: '30/06/2029',
        demandedWageEur: 0,
        attributes: {},
      },
      {
        uid: 9603,
        name: 'Unset To Capped',
        nationality: 'Belgium',
        primaryPosition: 'DC',
        age: 22,
        currentClub: 'Club C',
        currentWagePw: 5_000,
        transferValue: 0,
        transferValueState: 'unset',
        isFreeAgent: false,
        contractExpiryMonths: 24,
        expires: '30/06/2029',
        demandedWageEur: 0,
        attributes: {},
      },
      {
        uid: 9604,
        name: 'Legacy Undefined State',
        nationality: 'Belgium',
        primaryPosition: 'MC',
        age: 22,
        currentClub: 'Club D',
        currentWagePw: 5_000,
        transferValue: 4_000_000,
        isFreeAgent: false,
        contractExpiryMonths: 24,
        expires: '30/06/2029',
        demandedWageEur: 0,
        attributes: {},
      },
    ],
  );

  const latestSnap = buildProgressionSnapshot(
    '2027-08-01',
    'KVV Zelzate',
    [makePlayer(9501, 'Squad Mid', 24)],
    '2027-08-01T10:00:00Z',
    [
      {
        uid: 9601,
        name: 'Ok To Unset',
        nationality: 'Belgium',
        primaryPosition: 'CM',
        age: 22,
        currentClub: 'Club A',
        currentWagePw: 5_000,
        transferValue: 0,
        transferValueState: 'unset',
        isFreeAgent: false,
        contractExpiryMonths: 23,
        expires: '30/06/2029',
        demandedWageEur: 0,
        attributes: {},
      },
      {
        uid: 9602,
        name: 'Capped To Unset',
        nationality: 'Belgium',
        primaryPosition: 'ST',
        age: 22,
        currentClub: 'Club B',
        currentWagePw: 5_000,
        transferValue: 0,
        transferValueState: 'unset',
        isFreeAgent: false,
        contractExpiryMonths: 23,
        expires: '30/06/2029',
        demandedWageEur: 0,
        attributes: {},
      },
      {
        uid: 9603,
        name: 'Unset To Capped',
        nationality: 'Belgium',
        primaryPosition: 'DC',
        age: 22,
        currentClub: 'Club C',
        currentWagePw: 5_000,
        transferValue: 2_147_483_647,
        transferValueState: 'capped',
        isFreeAgent: false,
        contractExpiryMonths: 23,
        expires: '30/06/2029',
        demandedWageEur: 0,
        attributes: {},
      },
      {
        uid: 9604,
        name: 'Legacy Undefined State',
        nationality: 'Belgium',
        primaryPosition: 'MC',
        age: 22,
        currentClub: 'Club D',
        currentWagePw: 5_000,
        transferValue: 2_500_000,
        isFreeAgent: false,
        contractExpiryMonths: 23,
        expires: '30/06/2029',
        demandedWageEur: 0,
        attributes: {},
      },
    ],
  );

  // Strip transferValueState on legacy target to simulate legacy snapshot records
  delete baseSnap.shortlistTargets![9604]!.transferValueState;
  delete latestSnap.shortlistTargets![9604]!.transferValueState;

  const forward = computeShortlistWatchlistDiff(baseSnap, latestSnap, '£');
  assert.equal(forward.changesByUid[9601], undefined);
  assert.equal(forward.changesByUid[9602], undefined);
  assert.equal(forward.changesByUid[9603], undefined);
  assert.deepEqual(
    forward.changesByUid[9604]?.badges.map((b) => b.kind),
    ['price_drop'],
  );

  // Reversed snapshots must return an empty diff report
  const reversed = computeShortlistWatchlistDiff(latestSnap, baseSnap, '£');
  assert.equal(reversed.changes.length, 0);
  assert.deepEqual(reversed.changesByUid, {});
});

test('R659: computeProgressionDiff excludes NaN, null, 0, and negative ages from youth intake highlights, youth star headroom, and mentoring cohorts', () => {
  const baseSnap = buildProgressionSnapshot(
    '2027-07-01',
    'KVV Zelzate',
    [
      makePlayer(9701, 'Existing Null Age', null as unknown as number, { determination: 12 }),
      makePlayer(9702, 'Existing Zero Age', 0, { determination: 12 }),
      makePlayer(9703, 'Existing Valid Youth', 19, { determination: 12 }),
    ],
    '2027-07-01T10:00:00Z',
  );
  const latestSnap = buildProgressionSnapshot(
    '2027-09-01',
    'KVV Zelzate',
    [
      makePlayer(9701, 'Existing Null Age', null as unknown as number, { determination: 13 }),
      makePlayer(9702, 'Existing Zero Age', 0, { determination: 13 }),
      makePlayer(9703, 'Existing Valid Youth', 19, { determination: 14 }),
      makePlayer(9704, 'Arrival Null Age', null as unknown as number, {
        pace: 11,
        passing: 11,
        finishing: 11,
      }),
      makePlayer(9705, 'Arrival Zero Age', 0, {
        pace: 11,
        passing: 11,
        finishing: 11,
      }),
      makePlayer(9706, 'Arrival NaN Age', Number.NaN, {
        pace: 11,
        passing: 11,
        finishing: 11,
      }),
      makePlayer(9707, 'Arrival Negative Age', -3, {
        pace: 11,
        passing: 11,
        finishing: 11,
      }),
      makePlayer(9708, 'Arrival Real Teen', 17, {
        pace: 11,
        passing: 11,
        finishing: 11,
      }),
    ],
    '2027-09-01T10:00:00Z',
  );

  // Strip stored abilityStars/potentialStars on arrivals to exercise estimateStarsFromVisibleAttributes
  for (const uid of [9704, 9705, 9706, 9707, 9708]) {
    delete latestSnap.players[uid]!.abilityStars;
    delete latestSnap.players[uid]!.potentialStars;
  }

  const diff = computeProgressionDiff(baseSnap, latestSnap);

  // Mentoring cohort counts only the single valid 19yo youngster (excludes null and 0 ages)
  assert.equal(diff.mentoringProgress.mentored.youngsterCount, 0);
  assert.equal(diff.mentoringProgress.unmentored.youngsterCount, 1);

  const byUid = new Map(diff.newgenRadar.map((entry) => [entry.uid, entry]));
  for (const invalidUid of [9704, 9705, 9706, 9707]) {
    const entry = byUid.get(invalidUid);
    assert.ok(entry, `Expected arrival ${invalidUid} in newgenRadar`);
    assert.equal(entry.isYouthIntakeHighlight, false);
    assert.equal(
      Number((entry.potentialStars - entry.abilityStars).toFixed(1)),
      0.5,
      `Expected neutral 0.5 star headroom for invalid-age arrival ${invalidUid}`,
    );
  }

  const teenEntry = byUid.get(9708);
  assert.ok(teenEntry);
  assert.equal(teenEntry.isYouthIntakeHighlight, true);
  assert.equal(Number((teenEntry.potentialStars - teenEntry.abilityStars).toFixed(1)), 1.5);
});

test('R686: computeProgressionDiff excludes newly arrived teenage loanees from newgenRadar and youthIntakeHighlights while keeping retained loanees tracked', () => {
  const retainedLoaneeBase: PlayerRecord = {
    ...makePlayer(9801, 'Retained Loanee', 19, { passing: 12, determination: 13 }),
    onLoan: true,
  };
  const retainedLoaneeLatest: PlayerRecord = {
    ...makePlayer(9801, 'Retained Loanee', 19, { passing: 14, determination: 15 }),
    onLoan: true,
  };
  const incomingTeenLoanee: PlayerRecord = {
    ...makePlayer(9802, 'Incoming Teen Loanee', 18, { pace: 15, determination: 14 }),
    onLoan: true,
  };
  const permanentYouthIntake: PlayerRecord = makePlayer(9803, 'Academy Graduate', 18, {
    pace: 14,
    determination: 15,
  });

  const baseSnap = buildProgressionSnapshot('KVV Zelzate', '2027-08-01', [retainedLoaneeBase]);
  const latestSnap = buildProgressionSnapshot('KVV Zelzate', '2027-10-01', [
    retainedLoaneeLatest,
    incomingTeenLoanee,
    permanentYouthIntake,
  ]);

  const diff = computeProgressionDiff(baseSnap, latestSnap);

  // Incoming teenage loanee must not appear in newgenRadar or youthIntakeHighlights
  assert.equal(
    diff.newgenRadar.some((entry) => entry.uid === 9802),
    false,
  );
  assert.equal(
    diff.youthIntakeHighlights.some((entry) => entry.uid === 9802),
    false,
  );

  // Permanent 18-year-old intake player remains highlighted
  const intakeEntry = diff.newgenRadar.find((entry) => entry.uid === 9803);
  assert.ok(intakeEntry);
  assert.equal(intakeEntry.isYouthIntakeHighlight, true);
  assert.ok(diff.youthIntakeHighlights.some((entry) => entry.uid === 9803));

  // Retained loanee present in both snapshots still tracks attribute progression deltas
  const retainedSummary = diff.playerSummaries.find((s) => s.uid === 9801);
  assert.ok(retainedSummary);
  assert.ok(retainedSummary.netDelta > 0);
  assert.ok(
    diff.risers.some((d) => d.uid === 9801 && d.attributeName === 'passing' && d.delta === 2),
  );
});

test('R716: computeProgressionDiff tracks departedPlayerSummaries from latest.formerPlayers with visible attribute deltas only', () => {
  const stayingBase = makePlayer(9901, 'Core Mid', 24, { passing: 14, vision: 13 });
  const soldBase = makePlayer(9902, 'Sold Forward', 21, { finishing: 12, pace: 14, dribbling: 13 });

  const baseSnap = buildProgressionSnapshot(
    '2027-08-01',
    'KVV Zelzate',
    [stayingBase, soldBase],
    '2027-08-01T10:00:00Z',
  );
  const latestSnap = buildProgressionSnapshot(
    '2028-02-01',
    'KVV Zelzate',
    [makePlayer(9901, 'Core Mid', 24, { passing: 15, vision: 13 })],
    '2028-02-01T10:00:00Z',
    undefined,
    undefined,
    undefined,
    [
      {
        uid: 9902,
        status: 'at_new_club',
        name: 'Sold Forward',
        position: 'ST (C)',
        age: 22,
        currentClub: 'Club Brugge',
        onLoan: false,
        isFreeAgent: false,
        ability: 3.5,
        attributes: { finishing: 15, pace: 15, dribbling: 13 },
      },
    ],
  );

  const diff = computeProgressionDiff(baseSnap, latestSnap);
  assert.equal(diff.departedPlayerSummaries.length, 1);
  const dep = diff.departedPlayerSummaries[0];
  assert.equal(dep.uid, 9902);
  assert.equal(dep.isDeparted, true);
  assert.equal(dep.currentClub, 'Club Brugge');
  assert.equal(dep.formerStatus, 'at_new_club');
  assert.equal(dep.netDelta, 4);
  assert.ok(dep.deltas.some((d) => d.attributeName === 'finishing' && d.delta === 3));
  assert.ok(dep.deltas.some((d) => d.attributeName === 'pace' && d.delta === 1));
});

function makeRecruitmentTarget(
  overrides: Partial<RecruitmentTarget> & { uid: number; name: string },
): RecruitmentTarget {
  return {
    age: 16,
    nationality: 'Brazil',
    primaryPosition: 'ST (C)',
    currentClub: 'Santos',
    isFreeAgent: false,
    contractExpiryMonths: 24,
    demandedWageEur: 400,
    transferValue: 500_000,
    transferValueState: 'ok',
    attributes: {
      pace: 15,
      acceleration: 15,
      agility: 14,
      jumpingReach: 12,
      stamina: 13,
      strength: 11,
      balance: 13,
      anticipation: 13,
      concentration: 12,
      decisions: 13,
      determination: 16,
      offTheBall: 14,
      workRate: 14,
      dribbling: 14,
      finishing: 14,
      firstTouch: 13,
      passing: 12,
      technique: 13,
      composure: 13,
    },
    ...overrides,
  };
}

test('R768: buildProgressionSnapshot captures compact worldwideU18Intake without raw CA/PA or 36-attribute maps and excludes managed squad & age > 18', () => {
  const managedU18 = makePlayer(1001, 'Own Academy Kid', 17, { pace: 15, determination: 16 });
  const targets: RecruitmentTarget[] = [
    // Same UID as managed squad — must be excluded
    makeRecruitmentTarget({
      uid: 1001,
      name: 'Own Academy Kid',
      age: 17,
      currentClub: 'KVV Zelzate',
    }),
    // Senior target age 19 — must be excluded
    makeRecruitmentTarget({ uid: 2001, name: 'Senior Target', age: 19, currentClub: 'Ajax' }),
    // Null age — must be excluded
    makeRecruitmentTarget({ uid: 2002, name: 'Unknown Age', age: null, currentClub: 'Porto' }),
    // Valid external U18 with attempted CA/PA fields injected into attributes
    makeRecruitmentTarget({
      uid: 3001,
      name: 'Mateus Silva',
      age: 16,
      primaryPosition: 'ST (C)',
      currentClub: 'Santos',
      nationality: 'Brazil',
      attributes: {
        ...makeRecruitmentTarget({ uid: 3001, name: 'Mateus Silva' }).attributes,
        ...({ ca: 120, pa: 185, currentAbility: 120, potentialAbility: 185 } as Record<
          string,
          number
        >),
      },
    }),
    // Valid external U18 with sparse attributes (must not block capture)
    makeRecruitmentTarget({
      uid: 3002,
      name: 'Sparse Newgen',
      age: 17,
      primaryPosition: 'GK',
      currentClub: 'Celtic',
      nationality: 'Scotland',
      attributes: {},
    }),
  ];

  const snap = buildProgressionSnapshot(
    '2028-03-18',
    'KVV Zelzate',
    [managedU18],
    '2028-03-18T12:00:00Z',
    targets,
  );

  assert.ok(snap.worldwideU18Intake);
  assert.deepEqual(Object.keys(snap.worldwideU18Intake).sort(), ['3001', '3002']);

  const serialized = JSON.stringify(snap.worldwideU18Intake);
  assert.doesNotMatch(serialized, /currentAbility|potentialAbility|"ca"|"pa"|"attributes"/i);

  const mateus = snap.worldwideU18Intake[3001];
  assert.equal(mateus.name, 'Mateus Silva');
  assert.equal(mateus.currentClub, 'Santos');
  assert.equal(mateus.nationality, 'Brazil');
  assert.equal(mateus.age, 16);
  assert.equal(mateus.determination, 16);
  assert.equal(mateus.pace, 15);
  assert.ok(mateus.metaScore !== null && mateus.metaScore > 12);
  assert.ok(mateus.clubDnaFitPct !== null && mateus.clubDnaFitPct > 50);
  assert.ok(mateus.physicalEngineScore > 50);

  const sparse = snap.worldwideU18Intake[3002];
  assert.equal(sparse.metaScore, null);
  assert.equal(sparse.determination, 0);
  assert.equal(sparse.pace, 0);
});

test('R768: computeProgressionDiff diffs worldwideU18Intake, ranks by Meta -> DNA Fit -> Det -> Phys, and computes wave summary', () => {
  const squad = [makePlayer(1001, 'Core Mid', 24)];
  const existingU18 = makeRecruitmentTarget({
    uid: 4000,
    name: 'Existing Baseline U18',
    age: 17,
    currentClub: 'Club Brugge',
  });
  const baseSnap = buildProgressionSnapshot(
    '2028-02-15',
    'KVV Zelzate',
    squad,
    '2028-02-15T10:00:00Z',
    [existingU18],
  );

  const topProspect = makeRecruitmentTarget({
    uid: 4001,
    name: 'Mateus Silva',
    age: 16,
    primaryPosition: 'ST (C)',
    currentClub: 'Santos',
    nationality: 'Brazil',
    attributes: {
      pace: 17,
      acceleration: 17,
      agility: 15,
      jumpingReach: 14,
      stamina: 15,
      strength: 13,
      balance: 14,
      anticipation: 15,
      concentration: 14,
      decisions: 15,
      determination: 17,
      offTheBall: 16,
      workRate: 15,
      dribbling: 16,
      finishing: 16,
      firstTouch: 15,
      passing: 13,
      technique: 15,
      composure: 15,
    },
  });
  const midProspectHighDet = makeRecruitmentTarget({
    uid: 4002,
    name: 'Luka Kovacic',
    age: 16,
    primaryPosition: 'MC',
    currentClub: 'Dinamo Zagreb',
    nationality: 'Croatia',
    attributes: {
      pace: 14,
      acceleration: 14,
      agility: 13,
      jumpingReach: 12,
      stamina: 14,
      strength: 12,
      balance: 13,
      anticipation: 13,
      concentration: 13,
      decisions: 13,
      determination: 18,
      offTheBall: 13,
      workRate: 14,
      dribbling: 13,
      finishing: 11,
      firstTouch: 13,
      passing: 14,
      technique: 13,
      composure: 13,
    },
  });
  const midProspectLowerDet = makeRecruitmentTarget({
    uid: 4003,
    name: 'Enzo Romero',
    age: 16,
    primaryPosition: 'MC',
    currentClub: 'River Plate',
    nationality: 'Argentina',
    attributes: {
      ...midProspectHighDet.attributes,
      determination: 12,
    },
  });

  const latestSnap = buildProgressionSnapshot(
    '2028-03-18',
    'KVV Zelzate',
    squad,
    '2028-03-18T10:00:00Z',
    [existingU18, midProspectLowerDet, topProspect, midProspectHighDet],
  );

  const diff = computeProgressionDiff(baseSnap, latestSnap);
  assert.equal(diff.worldwideIntakeWave.available, true);
  assert.equal(diff.worldwideIntakeWave.totalNewArrivals, 3);
  assert.equal(diff.worldwideIntakeWave.clubCount, 3);
  assert.equal(diff.worldwideIntakeWave.topProspect?.uid, 4001);
  assert.deepEqual(
    diff.worldwideNewgenRadar.map((entry) => entry.uid),
    [4001, 4002, 4003],
  );
  // Existing baseline U18 must be excluded
  assert.equal(
    diff.worldwideNewgenRadar.some((entry) => entry.uid === 4000),
    false,
  );
});

test('R768: computeProgressionDiff falls back cleanly on legacy snapshots without worldwideU18Intake', () => {
  const squad = [makePlayer(1001, 'Core Mid', 24)];
  const legacyBase = buildProgressionSnapshot(
    '2028-02-15',
    'KVV Zelzate',
    squad,
    '2028-02-15T10:00:00Z',
  );
  const newLatest = buildProgressionSnapshot(
    '2028-03-18',
    'KVV Zelzate',
    squad,
    '2028-03-18T10:00:00Z',
    [makeRecruitmentTarget({ uid: 4100, name: 'External Kid', age: 16 })],
  );

  assert.equal(legacyBase.worldwideU18Intake, undefined);
  const diff = computeProgressionDiff(legacyBase, newLatest);
  assert.equal(diff.worldwideIntakeWave.available, false);
  assert.equal(diff.worldwideIntakeWave.totalNewArrivals, 0);
  assert.equal(diff.worldwideIntakeWave.topProspect, null);
  assert.deepEqual(diff.worldwideNewgenRadar, []);
});

test('R783: strips capped £300M valuations in worldwideU18Intake snapshots and radar diffs', () => {
  const squad = [makePlayer(1001, 'Core Mid', 24)];
  const baseSnap = buildProgressionSnapshot(
    '2028-02-15',
    'KVV Zelzate',
    squad,
    '2028-02-15T10:00:00Z',
    [makeRecruitmentTarget({ uid: 5000, name: 'Existing Kid', age: 17 })],
  );
  const latestSnap = buildProgressionSnapshot(
    '2028-03-18',
    'KVV Zelzate',
    squad,
    '2028-03-18T10:00:00Z',
    [
      makeRecruitmentTarget({ uid: 5000, name: 'Existing Kid', age: 17 }),
      makeRecruitmentTarget({
        uid: 5001,
        name: 'Capped Wonderkid',
        age: 16,
        transferValue: 300_000_000,
        transferValueState: 'capped',
      }),
      makeRecruitmentTarget({
        uid: 5002,
        name: 'Real Valued Kid',
        age: 16,
        transferValue: 2_500_000,
        transferValueState: 'ok',
      }),
    ],
  );

  assert.equal(latestSnap.worldwideU18Intake?.[5001]?.transferValue, null);
  assert.equal(latestSnap.worldwideU18Intake?.[5001]?.transferValueState, 'capped');
  assert.equal(latestSnap.worldwideU18Intake?.[5002]?.transferValue, 2_500_000);

  const diff = computeProgressionDiff(baseSnap, latestSnap);
  const capped = diff.worldwideNewgenRadar.find((entry) => entry.uid === 5001);
  const valued = diff.worldwideNewgenRadar.find((entry) => entry.uid === 5002);
  assert.ok(capped);
  assert.equal(capped.transferValue, null);
  assert.ok(valued);
  assert.equal(valued.transferValue, 2_500_000);
});

test('R783: tracks all seen U18 UIDs so 505-player age-out produces 0 false arrivals while detecting genuine new U18s', () => {
  const squad = [makePlayer(1001, 'Core Mid', 24)];
  const baseTargets: RecruitmentTarget[] = [];
  for (let i = 1; i <= 505; i += 1) {
    // Players 1..500 have higher attributes than 501..505 so 501..505 fall outside the top-500 card cache
    const attrVal = i <= 500 ? 15 : 8;
    baseTargets.push(
      makeRecruitmentTarget({
        uid: 60_000 + i,
        name: `Prospect ${String(i).padStart(3, '0')}`,
        age: i <= 5 ? 18 : 17,
        attributes: {
          pace: attrVal,
          acceleration: attrVal,
          agility: attrVal,
          jumpingReach: attrVal,
          stamina: attrVal,
          strength: attrVal,
          balance: attrVal,
          anticipation: attrVal,
          concentration: attrVal,
          decisions: attrVal,
          determination: attrVal,
          offTheBall: attrVal,
          workRate: attrVal,
          dribbling: attrVal,
          finishing: attrVal,
          firstTouch: attrVal,
          passing: attrVal,
          technique: attrVal,
          composure: attrVal,
        },
      }),
    );
  }

  const baseSnap = buildProgressionSnapshot(
    '2028-02-15',
    'KVV Zelzate',
    squad,
    '2028-02-15T10:00:00Z',
    baseTargets,
  );

  // Top-500 card map stays capped at 500 while worldwideU18SeenUids keeps all 505 UIDs
  assert.equal(Object.keys(baseSnap.worldwideU18Intake ?? {}).length, 500);
  assert.equal(baseSnap.worldwideU18SeenUids?.length, 505);
  assert.equal(baseSnap.worldwideU18Intake?.[60_505], undefined);
  assert.equal(baseSnap.worldwideU18SeenUids?.includes(60_505), true);

  // Age players 1..5 from 18 to 19 so existing players 501..505 enter the top-500 card map
  const agedOutTargets: RecruitmentTarget[] = baseTargets.map((t, idx) =>
    idx < 5 ? { ...t, age: 19 } : t,
  );
  const agedOutSnap = buildProgressionSnapshot(
    '2028-06-01',
    'KVV Zelzate',
    squad,
    '2028-06-01T10:00:00Z',
    agedOutTargets,
  );

  // Confirm players 501..505 are now inside latest worldwideU18Intake
  assert.ok(agedOutSnap.worldwideU18Intake?.[60_501]);
  assert.ok(agedOutSnap.worldwideU18Intake?.[60_505]);

  const stableDiff = computeProgressionDiff(baseSnap, agedOutSnap);
  assert.equal(stableDiff.worldwideIntakeWave.available, true);
  assert.equal(stableDiff.worldwideIntakeWave.totalNewArrivals, 0);
  assert.deepEqual(stableDiff.worldwideNewgenRadar, []);

  // Adding a genuinely new U18 UID still detects it as a new arrival
  const genuineNewU18 = makeRecruitmentTarget({
    uid: 70_001,
    name: 'Brand New Regen',
    age: 16,
    currentClub: 'Benfica',
  });
  const withArrivalSnap = buildProgressionSnapshot(
    '2028-06-15',
    'KVV Zelzate',
    squad,
    '2028-06-15T10:00:00Z',
    [...agedOutTargets, genuineNewU18],
  );
  const arrivalDiff = computeProgressionDiff(baseSnap, withArrivalSnap);
  assert.equal(arrivalDiff.worldwideIntakeWave.totalNewArrivals, 1);
  assert.deepEqual(
    arrivalDiff.worldwideNewgenRadar.map((entry) => entry.uid),
    [70_001],
  );
});

test('R783: legacy snapshot without worldwideU18SeenUids falls back to worldwideU18Intake keys and strips legacy capped values', () => {
  const squad = [makePlayer(1001, 'Core Mid', 24)];
  const baseWithSeen = buildProgressionSnapshot(
    '2028-02-15',
    'KVV Zelzate',
    squad,
    '2028-02-15T10:00:00Z',
    [makeRecruitmentTarget({ uid: 71_001, name: 'Baseline Kid', age: 17 })],
  );
  // Strip worldwideU18SeenUids to simulate a pre-R783 localStorage snapshot
  const legacyBaseline = {
    ...baseWithSeen,
    worldwideU18SeenUids: undefined,
  };
  const latestSnap = buildProgressionSnapshot(
    '2028-03-18',
    'KVV Zelzate',
    squad,
    '2028-03-18T10:00:00Z',
    [
      makeRecruitmentTarget({ uid: 71_001, name: 'Baseline Kid', age: 17 }),
      makeRecruitmentTarget({
        uid: 71_002,
        name: 'New Kid',
        age: 16,
        transferValue: 1_000_000,
        transferValueState: 'ok',
      }),
    ],
  );
  // Simulate an un-normalized legacy capped value in memory
  if (latestSnap.worldwideU18Intake?.[71_002]) {
    latestSnap.worldwideU18Intake[71_002] = {
      ...latestSnap.worldwideU18Intake[71_002],
      transferValue: 300_000_000,
      transferValueState: 'capped',
    };
  }

  const diff = computeProgressionDiff(legacyBaseline, latestSnap);
  assert.equal(diff.worldwideIntakeWave.available, true);
  assert.deepEqual(
    diff.worldwideNewgenRadar.map((entry) => entry.uid),
    [71_002],
  );
  assert.equal(diff.worldwideNewgenRadar[0]?.transferValue, null);
});

test('R783: empty recruitmentTargets array (Fast Sync) omits worldwideU18Intake and worldwideU18SeenUids', () => {
  const squad = [makePlayer(1001, 'Core Mid', 24)];
  const fullSnap = buildProgressionSnapshot(
    '2028-02-15',
    'KVV Zelzate',
    squad,
    '2028-02-15T10:00:00Z',
    [makeRecruitmentTarget({ uid: 72_001, name: 'Existing Kid', age: 17 })],
  );
  const fastSyncSnap = buildProgressionSnapshot(
    '2028-03-01',
    'KVV Zelzate',
    squad,
    '2028-03-01T10:00:00Z',
    [],
  );

  assert.equal(fastSyncSnap.worldwideU18Intake, undefined);
  assert.equal(fastSyncSnap.worldwideU18SeenUids, undefined);

  const diff = computeProgressionDiff(fullSnap, fastSyncSnap);
  assert.equal(diff.worldwideIntakeWave.available, false);
  assert.equal(diff.worldwideIntakeWave.totalNewArrivals, 0);
  assert.deepEqual(diff.worldwideNewgenRadar, []);
});

test('R792: saveProgressionArchive strips worldwideU18Intake in stages on quota pressure before evicting snapshots', () => {
  const squad = Array.from({ length: 25 }, (_, i) =>
    makePlayer(80_001 + i, `Squad Player ${i + 1}`, 21 + (i % 8), {
      pace: 14,
      acceleration: 14,
      passing: 13,
      determination: 14,
    }),
  );
  const fiveHundredTargets = Array.from({ length: 500 }, (_, i) =>
    makeRecruitmentTarget({
      uid: 90_001 + i,
      name: `Worldwide Wonderkid ${i + 1}`,
      age: 16 + (i % 3),
      currentClub: `Academy Club ${i % 40}`,
      nationality: 'Belgium',
      transferValue: 1_500_000 + i * 1000,
      transferValueState: 'ok',
    }),
  );

  // Stage 1: With 3 snapshots, strip older snapshot's U18 payload while keeping the two newest intact
  const s1 = buildProgressionSnapshot(
    '2027-08-01',
    'KVV Zelzate',
    squad,
    '2027-08-01T10:00:00Z',
    fiveHundredTargets.slice(0, 80),
  );
  const s2 = buildProgressionSnapshot(
    '2027-09-01',
    'KVV Zelzate',
    squad,
    '2027-09-01T10:00:00Z',
    fiveHundredTargets.slice(0, 80),
  );
  const s3 = buildProgressionSnapshot(
    '2027-10-01',
    'KVV Zelzate',
    squad,
    '2027-10-01T10:00:00Z',
    fiveHundredTargets.slice(0, 80),
  );
  const s1Stripped: ProgressionSnapshot = { ...s1 };
  delete s1Stripped.worldwideU18Intake;
  delete s1Stripped.worldwideU18SeenUids;
  const stage1Cap = JSON.stringify([s1Stripped, s2, s3]).length + 256;
  const fullThreeSize = JSON.stringify([s1, s2, s3]).length;
  assert.ok(fullThreeSize > stage1Cap, 'Full 3-snapshot payload must exceed stage 1 cap');

  const stage1Store = createMemoryStorage(stage1Cap);
  const stage1Res = saveProgressionArchive([s1, s2, s3], stage1Store);
  assert.equal(stage1Res.saved, true);
  assert.equal(stage1Res.ok, true);
  assert.equal(stage1Res.prunedCount, 0);
  assert.equal(stage1Res.count, 3);
  const loadedStage1 = loadProgressionArchive(stage1Store);
  assert.equal(loadedStage1.length, 3);
  assert.equal(loadedStage1[0].worldwideU18Intake, undefined);
  assert.equal(loadedStage1[0].worldwideU18SeenUids, undefined);
  assert.ok(loadedStage1[1].worldwideU18Intake !== undefined, 'Second newest keeps U18 intake');
  assert.ok(loadedStage1[2].worldwideU18Intake !== undefined, 'Newest keeps U18 intake');

  // Stage 2: 100,000-byte quota cap with 1 saved snapshot + new import with 500 U18 targets
  const cap100kStore = createMemoryStorage(100_000);
  const firstCapture = captureProgressionSnapshot(
    '2027-08-01',
    'KVV Zelzate',
    squad,
    cap100kStore,
    '2027-08-01T10:00:00Z',
  );
  assert.equal(firstCapture.saved, true);
  assert.equal(firstCapture.archive.length, 1);

  const secondCapture = captureProgressionSnapshot(
    '2027-09-01',
    'KVV Zelzate',
    squad,
    cap100kStore,
    '2027-09-01T10:00:00Z',
    fiveHundredTargets,
  );
  assert.equal(secondCapture.saved, true);
  assert.equal(secondCapture.ok, true);
  assert.equal(secondCapture.prunedCount, 0);
  assert.equal(secondCapture.archive.length, 2);
  assert.equal(secondCapture.archive[0].worldwideU18Intake, undefined);
  assert.equal(secondCapture.archive[1].worldwideU18Intake, undefined);
  const persistedTwo = loadProgressionArchive(cap100kStore);
  assert.deepEqual(
    persistedTwo.map((s) => s.saveDate),
    ['2027-08-01', '2027-09-01'],
  );
  const diffAfterStrip = computeProgressionDiff(persistedTwo[0], persistedTwo[1]);
  assert.equal(diffAfterStrip.worldwideIntakeWave.available, false);
});

test('R792: quota exhaustion preserves existing archive, cache, and skips cross-tab broadcast, while intentional empty write succeeds', async () => {
  const { resetCrossTabSyncForTests } = await import('../services/crossTabSync');
  const originalWindow = (globalThis as { window?: unknown }).window;
  const posted: Array<{ storeId: string }> = [];
  class MockBroadcastChannel {
    onmessage: ((event: { data: unknown }) => void) | null = null;
    constructor(_name: string) {}
    postMessage(data: { storeId: string }) {
      posted.push(data);
    }
    close() {}
  }
  const map = new Map<string, string>();
  let quotaCap = Infinity;
  const nonMemoryStore: StorageLike = {
    getItem: (key) => (map.has(key) ? (map.get(key) as string) : null),
    setItem: (key, value) => {
      if (value.length > quotaCap) {
        const err = new Error('QuotaExceededError');
        err.name = 'QuotaExceededError';
        throw err;
      }
      map.set(key, value);
    },
    removeItem: (key) => {
      map.delete(key);
    },
  };
  (globalThis as { window?: unknown }).window = {
    BroadcastChannel: MockBroadcastChannel,
    localStorage: nonMemoryStore,
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  resetCrossTabSyncForTests('tab-r792-quota');

  try {
    const squad = [makePlayer(81_001, 'Preserved Core', 23, { pace: 15 })];
    const initial = captureProgressionSnapshot(
      '2027-08-01',
      'KVV Zelzate',
      squad,
      nonMemoryStore,
      '2027-08-01T10:00:00Z',
    );
    assert.equal(initial.saved, true);
    const rawBefore = nonMemoryStore.getItem(FM27_PROGRESSION_ARCHIVE_KEY);
    assert.ok(rawBefore && rawBefore !== '[]');
    const broadcastsBefore = posted.length;

    // Impossibly small cap: cannot fit any snapshot
    quotaCap = 10;
    const failedCapture = captureProgressionSnapshot(
      '2027-09-01',
      'KVV Zelzate',
      [makePlayer(81_001, 'Preserved Core', 23, { pace: 16 })],
      nonMemoryStore,
      '2027-09-01T10:00:00Z',
    );
    assert.equal(failedCapture.saved, false);
    assert.equal(failedCapture.ok, false);
    assert.equal(failedCapture.quotaExceeded, true);
    assert.equal(failedCapture.writeAttempted, true);
    assert.deepEqual(
      failedCapture.archive.map((s) => s.saveDate),
      ['2027-08-01'],
      'captureProgressionSnapshot must return existing archive on save failure',
    );
    assert.equal(
      nonMemoryStore.getItem(FM27_PROGRESSION_ARCHIVE_KEY),
      rawBefore,
      'Existing persisted archive must remain untouched on quota exhaustion',
    );
    assert.equal(
      posted.length,
      broadcastsBefore,
      'Quota exhaustion must not broadcast a cross-tab wipe',
    );
    assert.deepEqual(
      loadProgressionArchive(nonMemoryStore).map((s) => s.saveDate),
      ['2027-08-01'],
      'Cached archive must not be cleared to [] on quota exhaustion',
    );

    // Direct saveProgressionArchive with non-empty array under impossible cap returns count: 0 and skips wipe
    const directFail = saveProgressionArchive(initial.archive, nonMemoryStore);
    assert.equal(directFail.saved, false);
    assert.equal(directFail.ok, false);
    assert.equal(directFail.quotaExceeded, true);
    assert.equal(directFail.count, 0);
    assert.equal(nonMemoryStore.getItem(FM27_PROGRESSION_ARCHIVE_KEY), rawBefore);
    assert.equal(posted.length, broadcastsBefore);

    // Intentional empty-array write still writes '[]', updates cache, broadcasts, and returns saved: true
    quotaCap = Infinity;
    const emptyWrite = saveProgressionArchive([], nonMemoryStore);
    assert.equal(emptyWrite.saved, true);
    assert.equal(emptyWrite.ok, true);
    assert.equal(emptyWrite.quotaExceeded, false);
    assert.equal(emptyWrite.count, 0);
    assert.equal(nonMemoryStore.getItem(FM27_PROGRESSION_ARCHIVE_KEY), '[]');
    assert.deepEqual(loadProgressionArchive(nonMemoryStore), []);
    assert.equal(posted.length, broadcastsBefore + 1);
    assert.equal(posted.at(-1)?.storeId, 'progressionArchive');
  } finally {
    resetCrossTabSyncForTests();
    if (originalWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = originalWindow;
    }
  }
});

test('R792: captureProgressionSnapshot forwards explicit storage to loadPersistedClubDnaWeights without reading global localStorage', async () => {
  const { DNA_STORAGE_KEY } = await import('./clubDnaWeightsSchema');
  const originalWindow = (globalThis as { window?: unknown }).window;
  let globalReads = 0;

  const globalStorage: StorageLike = {
    getItem: (key) => {
      if (key === DNA_STORAGE_KEY) {
        globalReads += 1;
        return JSON.stringify({
          physicalIntensity: 100,
          technicalSecurity: 0,
          tacticalDiscipline: 0,
          aerialDominance: 0,
        });
      }
      return null;
    },
    setItem: () => {},
    removeItem: () => {},
  };

  (globalThis as { window?: unknown }).window = {
    localStorage: globalStorage,
  };

  try {
    const isolatedStore = createMemoryStorage();
    isolatedStore.setItem(
      DNA_STORAGE_KEY,
      JSON.stringify({
        physicalIntensity: 0,
        technicalSecurity: 0,
        tacticalDiscipline: 0,
        aerialDominance: 100,
      }),
    );

    const target = makeRecruitmentTarget({
      uid: 82_001,
      name: 'Aerial Prospect',
      age: 17,
      primaryPosition: 'DC',
      attributes: {
        pace: 6,
        acceleration: 6,
        stamina: 6,
        workRate: 6,
        jumpingReach: 20,
        heading: 20,
        strength: 20,
        bravery: 20,
        passing: 6,
        firstTouch: 6,
        technique: 6,
        decisions: 6,
        positioning: 6,
        concentration: 6,
        determination: 14,
      },
    });

    const isolatedRes = captureProgressionSnapshot(
      '2027-09-01',
      'KVV Zelzate',
      [makePlayer(82_000, 'Squad Anchor', 24)],
      isolatedStore,
      '2027-09-01T10:00:00Z',
      [target],
    );
    assert.equal(globalReads, 0, 'Explicit storage must not read global browser localStorage');

    const globalSnap = buildProgressionSnapshot(
      '2027-09-01',
      'KVV Zelzate',
      [makePlayer(82_000, 'Squad Anchor', 24)],
      '2027-09-01T10:00:00Z',
      [target],
      undefined,
      undefined,
      undefined,
      globalStorage,
    );
    assert.equal(globalReads, 1);

    const isolatedFit = isolatedRes.archive[0]?.worldwideU18Intake?.[82_001]?.clubDnaFitPct ?? 0;
    const globalFit = globalSnap.worldwideU18Intake?.[82_001]?.clubDnaFitPct ?? 0;
    assert.ok(
      isolatedFit > globalFit + 20,
      `Expected isolated aerial DNA fit (${isolatedFit}) to exceed global physical DNA fit (${globalFit})`,
    );
  } finally {
    if (originalWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = originalWindow;
    }
  }
});

test('R802: computeProgressionDiff detects stalled U23 prospects across >= 90 days (including zero-delta), enforces 90-day guard, derives action tags, and exposes zero raw CA/PA', () => {
  const baseAttrs = {
    pace: 13,
    acceleration: 13,
    stamina: 13,
    jumpingReach: 11,
    determination: 14,
    passing: 13,
    finishing: 12,
    tackling: 12,
    firstTouch: 13,
    decisions: 13,
    workRate: 13,
    offTheBall: 12,
    marking: 12,
    positioning: 12,
    dribbling: 13,
  };

  // 1. Stalled U21 zero-delta youth squad player -> Loan Out
  const callumBase = {
    ...makePlayer(91001, 'Callum Reid', 19, baseAttrs),
    position: 'MC',
    ability: 2.5,
    potential: 4.0,
    minutes: 64,
    squadUnit: 'U21' as const,
    teamType: 10,
    onLoan: false,
  };
  // 2. Stalled U20 First Team player with low minutes and high headroom -> Increase Minutes
  const mateoBase = {
    ...makePlayer(91002, 'Mateo Silva', 20, baseAttrs),
    position: 'AM (R)',
    ability: 3.0,
    potential: 4.5,
    minutes: 112,
    squadUnit: 'First Team' as const,
    teamType: 0,
    onLoan: false,
  };
  // 3. Stalled 22yo with limited upside (0.5 headroom) & declining key stat -> Sell-High
  const lucasBase = {
    ...makePlayer(91003, 'Lucas Meyer', 22, baseAttrs),
    position: 'DC',
    ability: 2.5,
    potential: 3.0,
    minutes: 90,
    squadUnit: 'U21' as const,
    teamType: 10,
    onLoan: false,
  };
  const lucasLatest = {
    ...lucasBase,
    attributes: { ...baseAttrs, tackling: 11 },
  };
  // 4. Stalled 19yo loaned out with low minutes & high headroom -> Recall / Review Loan
  const samirBase = {
    ...makePlayer(91004, 'Samir Haddad', 19, baseAttrs),
    position: 'ST (C)',
    ability: 2.0,
    potential: 3.5,
    minutes: 140,
    onLoan: true,
    isLoanedOut: true,
  };
  // 5. Developing U20 prospect (+2 key stats) -> MUST NOT be flagged
  const riserBase = {
    ...makePlayer(91005, 'Rising Kid', 20, baseAttrs),
    position: 'MC',
    ability: 2.5,
    potential: 4.5,
    minutes: 600,
    squadUnit: 'First Team' as const,
    teamType: 0,
  };
  const riserLatest = {
    ...riserBase,
    attributes: { ...baseAttrs, passing: 15, firstTouch: 15, pace: 15 },
  };
  // 6. Over-23 player with zero changes -> MUST NOT be flagged
  const seniorBase = {
    ...makePlayer(91006, 'Veteran Mid', 24, baseAttrs),
    position: 'MC',
    ability: 3.0,
    potential: 4.0,
    minutes: 50,
    squadUnit: 'First Team' as const,
    teamType: 0,
  };
  // 7. U21 capped potential (headroom < 0.5) -> MUST NOT be flagged
  const cappedBase = {
    ...makePlayer(91007, 'Capped Youth', 21, baseAttrs),
    position: 'DC',
    ability: 3.0,
    potential: 3.0,
    minutes: 40,
    squadUnit: 'U21' as const,
    teamType: 10,
  };
  // 8. Trialist U20 -> MUST NOT be flagged
  const trialBase = {
    ...makePlayer(91008, 'Trialist Kid', 19, baseAttrs),
    position: 'ST (C)',
    ability: 2.0,
    potential: 4.0,
    onTrial: true,
  };

  const baselinePlayers = [
    callumBase,
    mateoBase,
    lucasBase,
    samirBase,
    riserBase,
    seniorBase,
    cappedBase,
    trialBase,
  ];
  const latestPlayers = [
    callumBase,
    mateoBase,
    lucasLatest,
    samirBase,
    riserLatest,
    seniorBase,
    cappedBase,
    trialBase,
  ];

  const baseSnap = buildProgressionSnapshot(
    '2026-08-01',
    'KVV Zelzate',
    baselinePlayers,
    '2026-08-01T10:00:00Z',
  );
  const shortSnap = buildProgressionSnapshot(
    '2026-09-15',
    'KVV Zelzate',
    latestPlayers,
    '2026-09-15T10:00:00Z',
  );
  const longSnap = buildProgressionSnapshot(
    '2026-11-15',
    'KVV Zelzate',
    latestPlayers,
    '2026-11-15T10:00:00Z',
  );

  // Short interval (< 90 days): elapsedDays === 45, zero stalled prospects flagged
  const shortDiff = computeProgressionDiff(baseSnap, shortSnap, { players: latestPlayers });
  assert.equal(shortDiff.elapsedDays, 45);
  assert.deepEqual(shortDiff.stalledU23Prospects, []);

  // 106-day interval (>= 90 days): flags all 4 stalled U23 prospects including zero-delta players
  const longDiff = computeProgressionDiff(baseSnap, longSnap, { players: latestPlayers });
  assert.equal(longDiff.elapsedDays, 106);
  assert.equal(longDiff.stalledU23Prospects.length, 4);

  // Zero-delta players remain omitted from playerSummaries (preserving existing ALL/RISERS/FALLERS contract)
  const summaryUids = new Set(longDiff.playerSummaries.map((s) => s.uid));
  assert.equal(summaryUids.has(91001), false);
  assert.equal(summaryUids.has(91002), false);
  assert.equal(summaryUids.has(91004), false);

  const byUid = new Map(longDiff.stalledU23Prospects.map((p) => [p.uid, p]));
  assert.equal(byUid.get(91001)?.actionTag, 'Loan Out');
  assert.equal(byUid.get(91001)?.netDelta, 0);
  assert.equal(byUid.get(91001)?.minutes, 64);
  assert.equal(byUid.get(91001)?.squadUnit, 'U21');

  assert.equal(byUid.get(91002)?.actionTag, 'Increase Minutes');
  assert.equal(byUid.get(91002)?.squadUnit, 'First Team');

  assert.equal(byUid.get(91003)?.actionTag, 'Sell-High');
  assert.equal(byUid.get(91003)?.netDelta, -1);

  assert.equal(byUid.get(91004)?.actionTag, 'Recall / Review Loan');
  assert.equal(byUid.get(91004)?.onLoan, true);

  assert.equal(byUid.has(91005), false, 'Growing U20 must not be flagged');
  assert.equal(byUid.has(91006), false, 'Over-23 player must not be flagged');
  assert.equal(byUid.has(91007), false, 'Headroom < 0.5 must not be flagged');
  assert.equal(byUid.has(91008), false, 'Trialist must not be flagged');

  // Missing dates fallback: >= 2 snapshots still flags stalled U23; < 2 does not
  const undatedBase = { ...baseSnap, saveDate: '--' };
  const undatedLatest = { ...longSnap, saveDate: '--' };
  const undatedTwo = computeProgressionDiff(undatedBase, undatedLatest, {
    players: latestPlayers,
    snapshotSpanCount: 2,
  });
  assert.equal(undatedTwo.elapsedDays, null);
  assert.equal(undatedTwo.stalledU23Prospects.length, 4);

  const undatedOne = computeProgressionDiff(undatedBase, undatedLatest, {
    players: latestPlayers,
    snapshotSpanCount: 1,
  });
  assert.equal(undatedOne.stalledU23Prospects.length, 0);

  // Strictly zero raw CA/PA or hidden attribute keys in stalledU23Prospects payload
  const serialized = JSON.stringify(longDiff.stalledU23Prospects);
  assert.doesNotMatch(
    serialized,
    /"(ca|pa|currentAbility|potentialAbility|professionalism|ambition|consistency|importantMatches)"/i,
  );
});

test('R817: stalled U23 detector excludes incoming loanees, empty attributes, zero-star sentinels, and reversed date spans while tagging loaned-out prospects Recall / Review Loan', () => {
  const validAttrs = {
    pace: 13,
    acceleration: 13,
    stamina: 13,
    passing: 13,
    firstTouch: 13,
    decisions: 13,
  };

  // 1. Borrowed incoming 22yo loanee (onLoan: true, NOT isLoanedOut) -> MUST be excluded
  const incomingLoanee: PlayerRecord = {
    ...makePlayer(92101, 'Borrowed Striker', 22, validAttrs),
    position: 'ST (C)',
    ability: 2.5,
    potential: 3.5,
    minutes: 120,
    onLoan: true,
    loanDetails: {
      parentClub: 'Parent United',
      parentClubUid: 77,
      loanStart: '2027-07-01',
      loanEnd: '2028-06-30',
      loanMonthsLeft: 10,
      parentWagePw: 5000,
      borrowerWagePw: 2500,
      wageSharePct: 50,
    },
  };
  // 2. Club-owned outgoing 20yo loanee (isLoanedOut: true) -> Recall / Review Loan
  const outgoingLoanee = {
    ...makePlayer(92102, 'Loaned Out Kid', 20, validAttrs),
    position: 'MC',
    ability: 2.0,
    potential: 3.5,
    minutes: 95,
    onLoan: true,
    isLoanedOut: true,
  };
  // 3. Player with empty attributes: {} -> MUST be skipped
  const emptyAttrsPlayer = {
    ...makePlayer(92103, 'Fast Sync Empty', 19),
    position: 'DC',
    ability: 2.0,
    potential: 4.0,
    minutes: 0,
    attributes: {} as PlayerRecord['attributes'],
  };
  // 4. Player with undecoded abilityStars: 0 sentinel -> MUST be skipped
  const zeroStarsPlayer = {
    ...makePlayer(92104, 'Zero Star Sentinel', 20, validAttrs),
    position: 'MC',
    ability: 0,
    potential: 3.5,
    minutes: 40,
  };

  const squad = [incomingLoanee, outgoingLoanee, emptyAttrsPlayer, zeroStarsPlayer];
  const baseSnap = buildProgressionSnapshot(
    '15 Aug 2027',
    'KVV Zelzate',
    squad,
    '2027-08-15T10:00:00Z',
  );
  const latestSnap = buildProgressionSnapshot(
    '15 Dec 2027',
    'KVV Zelzate',
    squad,
    '2027-12-15T10:00:00Z',
  );
  // Explicitly inject undecoded abilityStars: 0 sentinel on snapshot to verify computeProgressionDiff guard
  latestSnap.players[92104] = {
    ...latestSnap.players[92104],
    abilityStars: 0,
    potentialStars: 3.5,
  };

  const forwardDiff = computeProgressionDiff(baseSnap, latestSnap, { players: squad });
  assert.equal(forwardDiff.elapsedDays, 122);
  assert.equal(forwardDiff.stalledU23Prospects.length, 1);
  assert.equal(forwardDiff.stalledU23Prospects[0]?.uid, 92102);
  assert.equal(forwardDiff.stalledU23Prospects[0]?.actionTag, 'Recall / Review Loan');
  assert.equal(forwardDiff.stalledU23Prospects[0]?.onLoan, true);

  // Reversed date span (15 Sep 2027 -> 15 Aug 2027) must produce zero stalled prospects
  const septSnap = buildProgressionSnapshot(
    '15 Sep 2027',
    'KVV Zelzate',
    squad,
    '2027-09-15T10:00:00Z',
  );
  const reversedDiff = computeProgressionDiff(septSnap, baseSnap, {
    players: squad,
    snapshotSpanCount: 3,
  });
  assert.equal(reversedDiff.elapsedDays, null);
  assert.deepEqual(reversedDiff.stalledU23Prospects, []);
});
