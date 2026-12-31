import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import type { PlayerRecord } from '../types/fm27';
import type { RecruitmentTarget } from '../types/fmSave';
import type { ShortlistTargetAdvice } from './shortlistAdviceEngine';
import { isScoutTargetTracked } from '../services/fmStorage';
import {
  buildShortlistSearchHaystack,
  buildTrackedTargetKeySet,
  countActiveShortlistAdvancedFilters,
  countHiddenSearchMatches,
  countShortlistQuickFilters,
  EMPTY_SHORTLIST_ADVANCED_FILTERS,
  findShortlistNearMisses,
  isScoutTargetTrackedInSet,
  isShortlistBosman6m,
  isShortlistExpiring12m,
  isShortlistFreeAgent,
  matchesShortlistSearch,
  matchesShortlistTierFilter,
  normalizeShortlistSearchQuery,
  readShortlistExpiryMonths,
} from './shortlistFilterEngine';

function makeAdvice(
  overrides: Partial<ShortlistTargetAdvice> & {
    targetOverrides?: Partial<RecruitmentTarget>;
    budgetOverrides?: Partial<ShortlistTargetAdvice['budget']>;
  } = {},
): ShortlistTargetAdvice {
  const target: RecruitmentTarget = {
    uid: 1001,
    name: 'Test Target',
    age: 23,
    nationality: 'BEL',
    primaryPosition: 'DC',
    currentClub: 'KSC Lokeren',
    isFreeAgent: false,
    contractExpiryMonths: 18,
    demandedWageEur: 450,
    attributes: {},
    ...overrides.targetOverrides,
  };

  const syntheticPlayer = {
    id: `t-${target.uid}`,
    name: target.name,
  } as unknown as PlayerRecord;

  return {
    target,
    syntheticPlayer,
    bucketCode: 'CB',
    exactSlot: 'DC',
    tier: 'fills_gap_now',
    tierLabel: 'Fills Gap Now',
    badgeTone: 'sky',
    priorityScore: 72,
    isActionable: true,
    bestIpRole: 'Ball Playing Defender',
    bestOopRole: 'Centre Back',
    ipRoleFitPct: 78,
    oopRoleFitPct: 76,
    dnaFitPct: 74,
    archetypeName: 'Ball-Playing CB',
    archetypeScore: 75,
    targetIncumbent: null,
    incumbentRoleLabel: null,
    comparison: null,
    footballDelta: 4,
    budget: {
      passesBudgetGate: true,
      dealRoute: 'cash_fee',
      estimatedFee: 25000,
      feeLabel: '£25K',
      expectedWagePw: 450,
      netWeeklyWageDelta: -50,
      budgetSummary: 'Fits wage structure',
      whenViableNote: null,
      ...overrides.budgetOverrides,
    },
    character: {
      modifier: 2,
      personalityLabel: 'Professional',
      positiveSignals: [],
      riskSignals: [],
      traitNotes: [],
      hasSeriousRedFlag: false,
    },
    matchedNeed: null,
    headline: 'Ready-made CB cover',
    howFitsNow: 'Steps straight into rotation',
    howFitsFuture: 'Long-term starter',
    whyUpgradeOrHold: 'Solid defensive profile',
    dealStructureAdvice: 'Negotiate modest fee',
    ...overrides,
  };
}

test('R145: Free Agent and Expiring <=12m quick-search predicates handle real & missing data honestly', () => {
  const freeAgent = makeAdvice({
    targetOverrides: {
      uid: 1,
      name: 'Free Man',
      isFreeAgent: true,
      contractExpiryMonths: 0,
      currentClub: '',
    },
    budgetOverrides: { dealRoute: 'free_agent', feeLabel: 'Free' },
  });
  const expiring6m = makeAdvice({
    targetOverrides: { uid: 2, name: 'Six Month', isFreeAgent: false, contractExpiryMonths: 6 },
    budgetOverrides: { dealRoute: 'pre_contract', feeLabel: 'Pre-Contract' },
  });
  const expiring12m = makeAdvice({
    targetOverrides: { uid: 3, name: 'Twelve Month', isFreeAgent: false, contractExpiryMonths: 12 },
  });
  const longDeal = makeAdvice({
    targetOverrides: { uid: 4, name: 'Long Deal', isFreeAgent: false, contractExpiryMonths: 24 },
  });
  const unknownExpiry = makeAdvice({
    targetOverrides: {
      uid: 5,
      name: 'Unknown Expiry',
      isFreeAgent: false,
      contractExpiryMonths: 0,
    },
  });

  assert.equal(isShortlistFreeAgent(freeAgent), true);
  assert.equal(
    isShortlistExpiring12m(freeAgent),
    false,
    'Free agents should not double-count as Expiring <=12m',
  );
  assert.equal(isShortlistExpiring12m(expiring6m), true);
  assert.equal(isShortlistExpiring12m(expiring12m), true);
  assert.equal(isShortlistExpiring12m(longDeal), false);
  assert.equal(
    isShortlistExpiring12m(unknownExpiry),
    false,
    'Missing/0 expiry months must not falsely match Expiring <=12m',
  );

  const counts = countShortlistQuickFilters([
    freeAgent,
    expiring6m,
    expiring12m,
    longDeal,
    unknownExpiry,
  ]);
  assert.deepEqual(counts, { freeAgents: 1, expiring12m: 2 });
});

test('R145: Near Misses explain the exact missed filter and prioritise secondary-position cover', () => {
  const lbWhoCoversRb = makeAdvice({
    bucketCode: 'LB',
    priorityScore: 70,
    targetOverrides: {
      uid: 10,
      name: 'Versatile Full-Back',
      primaryPosition: 'DL',
      secondaryPositions: ['DR', 'WBR'],
      positionRatings: { dl: 20, dr: 15 },
    },
  });
  const pureSt = makeAdvice({
    bucketCode: 'ST',
    priorityScore: 85,
    targetOverrides: {
      uid: 11,
      name: 'Pure Striker',
      primaryPosition: 'ST',
      secondaryPositions: [],
    },
  });

  const nearMisses = findShortlistNearMisses({
    allItems: [pureSt, lbWhoCoversRb],
    matchedItems: [],
    tierFilter: 'ALL',
    posFilter: 'RB',
    search: '',
    trackedTargets: [],
  });

  assert.equal(nearMisses.length, 2);
  assert.equal(nearMisses[0].item.target.name, 'Versatile Full-Back');
  assert.equal(nearMisses[0].hasSecondaryPositionCover, true);
  assert.match(nearMisses[0].missedReasons[0], /can cover RB/);
  assert.deepEqual(nearMisses[0].relaxAction, { kind: 'clear_pos', label: 'All Pos' });
});

test('R145: Near Misses surface 18m-left players on Expiring <=12m filter and exclude Not Interested quotes', () => {
  const almostExpiring = makeAdvice({
    targetOverrides: { uid: 20, name: 'Eighteen Months', contractExpiryMonths: 18 },
  });
  const rejectedByAgent = makeAdvice({
    targetOverrides: { uid: 21, name: 'Not Interested Target', contractExpiryMonths: 15 },
  });

  const nearMisses = findShortlistNearMisses({
    allItems: [almostExpiring, rejectedByAgent],
    matchedItems: [],
    tierFilter: 'EXPIRING_12M',
    posFilter: 'ALL',
    search: '',
    trackedTargets: [],
    agentQuotes: {
      '21': {
        targetUid: 21,
        interest: 'not_interested',
        dealType: 'permanent',
        quotedWagePw: null,
        quotedFee: null,
        notes: '',
        updatedAt: '2026-12-02',
      },
    },
  });

  assert.equal(nearMisses.length, 1);
  assert.equal(nearMisses[0].item.target.name, 'Eighteen Months');
  assert.match(nearMisses[0].missedReasons[0], /18m left \(filter: ≤12m\)/);
  assert.deepEqual(nearMisses[0].relaxAction, { kind: 'clear_tier', label: 'Show All Tiers' });
});

test('R145: Near Misses stay hidden when no filter is active or 3+ exact matches already exist, and never leak raw CA/PA', () => {
  const items = [
    makeAdvice({ targetOverrides: { uid: 31, name: 'A' } }),
    makeAdvice({ targetOverrides: { uid: 32, name: 'B' } }),
    makeAdvice({ targetOverrides: { uid: 33, name: 'C' } }),
    makeAdvice({
      bucketCode: 'ST',
      targetOverrides: { uid: 34, name: 'D', primaryPosition: 'ST' },
    }),
  ];

  // No active filter -> empty
  assert.deepEqual(
    findShortlistNearMisses({
      allItems: items,
      matchedItems: items,
      tierFilter: 'ALL',
      posFilter: 'ALL',
      search: '',
      trackedTargets: [],
    }),
    [],
  );

  // 3 exact matches -> empty
  assert.deepEqual(
    findShortlistNearMisses({
      allItems: items,
      matchedItems: items.slice(0, 3),
      tierFilter: 'ALL',
      posFilter: 'CB',
      search: '',
      trackedTargets: [],
    }),
    [],
  );

  // Search-only with zero token overlap -> empty (no unrelated spam)
  assert.deepEqual(
    findShortlistNearMisses({
      allItems: items,
      matchedItems: [],
      tierFilter: 'ALL',
      posFilter: 'ALL',
      search: 'zzzznonexistent',
      trackedTargets: [],
    }),
    [],
  );

  // Quick helper sanity + zero raw CA/PA check
  assert.equal(matchesShortlistTierFilter(items[0], 'ACTIONABLE', []), true);
  assert.equal(matchesShortlistSearch(items[0], 'cb'), true);

  const missed = findShortlistNearMisses({
    allItems: items,
    matchedItems: [],
    tierFilter: 'LOAN',
    posFilter: 'ALL',
    search: '',
    trackedTargets: [],
  });
  assert.equal(missed.length, 3, 'Capped at top 3 near misses');
  for (const nm of missed) {
    for (const reason of nm.missedReasons) {
      assert.doesNotMatch(reason, /\b(CA|PA)\b/, 'Near-miss reason must never mention raw CA/PA');
    }
  }
});

test('R145: ShortlistView wires Small-Club Quick Searches and Closest Near Misses into a single chip bar', () => {
  const src = fs.readFileSync(
    path.join(process.cwd(), 'src/components/recruitment/ShortlistView.tsx'),
    'utf8',
  );
  assert.match(src, /Upgrades for XI/);
  assert.match(src, /Free Agents/);
  assert.match(src, /Expiring ≤12m/);
  assert.match(src, /Closest Near Misses/);
  assert.match(src, /findShortlistNearMisses/);
  assert.match(src, /useDeferredValue/);
  assert.match(src, /buildTrackedTargetKeySet/);
  assert.match(src, /isScoutTargetTrackedInSet/);
});

test('R229: buildTrackedTargetKeySet & isScoutTargetTrackedInSet match isScoutTargetTracked across uid, uid===0 name fallback, and whitespace', () => {
  const tracked: RecruitmentTarget[] = [
    {
      uid: 42,
      name: '  Joris Peeters  ',
      age: 22,
      nationality: 'BEL',
      primaryPosition: 'MC',
      isFreeAgent: false,
      contractExpiryMonths: 12,
      demandedWageEur: 500,
      attributes: {},
    },
    {
      uid: 0,
      name: 'Manual Scout',
      age: 20,
      nationality: 'NED',
      primaryPosition: 'ST',
      isFreeAgent: true,
      contractExpiryMonths: 0,
      demandedWageEur: 300,
      attributes: {},
    },
  ];
  const keySet = buildTrackedTargetKeySet(tracked);

  const probes: Array<Pick<RecruitmentTarget, 'uid' | 'name'>> = [
    { uid: 42, name: 'Different Name Same UID' },
    { uid: 999, name: 'joris peeters' },
    { uid: 0, name: '  manual scout ' },
    { uid: 0, name: 'Unknown Player' },
    { uid: 100, name: 'Another Unknown' },
  ];

  for (const probe of probes) {
    assert.equal(
      isScoutTargetTrackedInSet(keySet, probe),
      isScoutTargetTracked(tracked, probe),
      `Parity mismatch for probe ${JSON.stringify(probe)}`,
    );
  }
  assert.equal(isScoutTargetTrackedInSet(keySet, probes[0]), true);
  assert.equal(isScoutTargetTrackedInSet(keySet, probes[1]), true);
  assert.equal(isScoutTargetTrackedInSet(keySet, probes[2]), true);
  assert.equal(isScoutTargetTrackedInSet(keySet, probes[3]), false);
});

test('R229: indexed PINNED filtering and near misses preserve exact parity and scale cleanly', () => {
  const items: ShortlistTargetAdvice[] = Array.from({ length: 400 }, (_, i) =>
    makeAdvice({
      bucketCode: i === 200 ? 'ST' : i % 2 === 0 ? 'CM' : 'CB',
      priorityScore: 50 + (i % 40),
      ipRoleFitPct: 60 + (i % 30),
      targetOverrides: {
        uid: i === 0 ? 0 : 10_000 + i,
        name: `Target Player ${i}`,
        primaryPosition: i === 200 ? 'ST' : i % 2 === 0 ? 'MC' : 'DC',
        currentClub: i % 5 === 0 ? 'Antwerp' : 'Lokeren',
      },
    }),
  );
  const trackedTargets = items.slice(0, 120).map((item) => item.target);
  const trackedTargetKeys = buildTrackedTargetKeySet(trackedTargets);

  for (const item of items) {
    assert.equal(
      matchesShortlistTierFilter(item, 'PINNED', trackedTargets, trackedTargetKeys),
      matchesShortlistTierFilter(item, 'PINNED', trackedTargets),
    );
  }

  const normalizedQuery = normalizeShortlistSearchQuery('  ANTWERP  ');
  for (const item of items.slice(0, 20)) {
    assert.equal(
      matchesShortlistSearch(item, '  ANTWERP  ', normalizedQuery),
      matchesShortlistSearch(item, '  ANTWERP  '),
    );
  }

  const nearWithoutSet = findShortlistNearMisses({
    allItems: items,
    matchedItems: [],
    tierFilter: 'PINNED',
    posFilter: 'ST',
    search: 'Target Player 200',
    trackedTargets,
  });
  const nearWithSet = findShortlistNearMisses({
    allItems: items,
    matchedItems: [],
    tierFilter: 'PINNED',
    posFilter: 'ST',
    search: 'Target Player 200',
    trackedTargets,
    trackedTargetKeys,
  });
  assert.deepEqual(nearWithSet, nearWithoutSet);
  assert.equal(nearWithSet.length, 1);
  assert.equal(nearWithSet[0].item.target.name, 'Target Player 200');
  assert.deepEqual(nearWithSet[0].missedReasons, ['Not pinned yet']);
});

test('R399: shortlist expiry helpers retain 1m imminent and legacy 0m targets with valid expires date, and exclude unknown expiry', () => {
  const imminent1m = makeAdvice({
    targetOverrides: {
      uid: 9201,
      name: 'Imminent 1m',
      isFreeAgent: false,
      contractExpiryMonths: 1,
      expires: '30/06/2027',
    },
  });
  const legacy0mValidDate = makeAdvice({
    targetOverrides: {
      uid: 9202,
      name: 'Legacy 0m Valid Date',
      isFreeAgent: false,
      contractExpiryMonths: 0,
      expires: '30/06/2027',
    },
  });
  const unknownExpiry = makeAdvice({
    targetOverrides: {
      uid: 9203,
      name: 'Unknown Expiry',
      isFreeAgent: false,
      contractExpiryMonths: 0,
      expires: null,
    },
  });
  const freeAgent = makeAdvice({
    targetOverrides: {
      uid: 9204,
      name: 'Free Agent',
      isFreeAgent: true,
      contractExpiryMonths: 0,
      expires: 'Free',
    },
    budgetOverrides: { dealRoute: 'free_agent', feeLabel: '£0 Free Transfer' },
  });

  assert.equal(readShortlistExpiryMonths(imminent1m), 1);
  assert.equal(isShortlistBosman6m(imminent1m), true);
  assert.equal(isShortlistExpiring12m(imminent1m), true);

  assert.equal(readShortlistExpiryMonths(legacy0mValidDate), 1);
  assert.equal(isShortlistBosman6m(legacy0mValidDate), true);
  assert.equal(isShortlistExpiring12m(legacy0mValidDate), true);

  assert.equal(readShortlistExpiryMonths(unknownExpiry), null);
  assert.equal(isShortlistBosman6m(unknownExpiry), false);
  assert.equal(isShortlistExpiring12m(unknownExpiry), false);

  assert.equal(readShortlistExpiryMonths(freeAgent), 0);
  assert.equal(isShortlistBosman6m(freeAgent), false);
  assert.equal(isShortlistExpiring12m(freeAgent), false);
});

test('R753: buildShortlistSearchHaystack caches per advice object and preserves exact search & near-miss parity', () => {
  const mixedCase = makeAdvice({
    targetOverrides: {
      uid: 7531,
      name: 'Kévin De Bruyne',
      primaryPosition: 'AM (C)',
      currentClub: 'Manchester City',
      nationality: 'BEL',
      secondNationality: 'FRA',
    },
    character: {
      modifier: 3,
      personalityLabel: 'Model Professional',
      positiveSignals: [],
      riskSignals: [],
      traitNotes: [],
      hasSeriousRedFlag: false,
    },
    headline: 'Elite Playmaker Upgrade',
  });
  const sparse = makeAdvice({
    targetOverrides: {
      uid: 7532,
      name: 'Alex Young',
      primaryPosition: 'ST',
      currentClub: '',
      nationality: '',
      secondNationality: undefined,
    },
    headline: 'Raw Finisher',
  });

  const firstHaystack = buildShortlistSearchHaystack(mixedCase);
  const secondHaystack = buildShortlistSearchHaystack(mixedCase);
  assert.equal(secondHaystack, firstHaystack);
  assert.equal(
    firstHaystack,
    'kévin de bruyne am (c) manchester city bel fra model professional elite playmaker upgrade',
  );
  assert.equal(buildShortlistSearchHaystack(sparse), 'alex young st    professional raw finisher');

  // Mixed-case, empty, multi-token, and non-matching queries
  assert.equal(matchesShortlistSearch(mixedCase, '  MANCHESTER CITY '), true);
  assert.equal(matchesShortlistSearch(mixedCase, 'Model Professional'), true);
  assert.equal(matchesShortlistSearch(mixedCase, '   '), true);
  assert.equal(matchesShortlistSearch(mixedCase, 'nonexistent'), false);
  assert.equal(
    matchesShortlistSearch(mixedCase, 'DE BRUYNE', normalizeShortlistSearchQuery('DE BRUYNE')),
    true,
  );

  // Near-misses multi-token overlap parity
  const near = findShortlistNearMisses({
    allItems: [mixedCase, sparse],
    matchedItems: [],
    tierFilter: 'ALL',
    posFilter: 'ALL',
    search: 'Bruyne Striker',
    trackedTargets: [],
  });
  assert.equal(near.length, 1);
  assert.equal(near[0].item.target.uid, 7531);
});

test('R753: countHiddenSearchMatches returns early when both hide flags are false and checks hidden flags before search', () => {
  const visible = makeAdvice({
    targetOverrides: { uid: 7541, name: 'Visible Midfielder', hasAgreedFutureTransfer: false },
  });
  const agreedOnly = makeAdvice({
    targetOverrides: { uid: 7542, name: 'Agreed Midfielder', hasAgreedFutureTransfer: true },
  });
  const unavailableOnly = makeAdvice({
    targetOverrides: { uid: 7543, name: 'Unavailable Midfielder', hasAgreedFutureTransfer: false },
  });
  const bothHidden = makeAdvice({
    targetOverrides: { uid: 7544, name: 'Both Hidden Midfielder', hasAgreedFutureTransfer: true },
  });
  const nonMatchingHidden = makeAdvice({
    targetOverrides: { uid: 7545, name: 'Hidden Goalkeeper', hasAgreedFutureTransfer: true },
  });

  const pool = [visible, agreedOnly, unavailableOnly, bothHidden, nonMatchingHidden];

  // Early return when both hide flags are false must not invoke isUnavailableOrDismissed
  let predicateCalls = 0;
  const disabledResult = countHiddenSearchMatches(pool, 'Midfielder', {
    hideAgreedFutureTransfers: false,
    hideUnavailableOrDismissed: false,
    isUnavailableOrDismissed: () => {
      predicateCalls += 1;
      return true;
    },
  });
  assert.deepEqual(disabledResult, {
    totalHiddenMatches: 0,
    agreedTransferMatches: 0,
    unavailableOrDismissedMatches: 0,
  });
  assert.equal(predicateCalls, 0);

  // Empty query returns zero without invoking predicate
  const emptyResult = countHiddenSearchMatches(pool, '   ', {
    hideAgreedFutureTransfers: true,
    hideUnavailableOrDismissed: true,
    isUnavailableOrDismissed: () => {
      predicateCalls += 1;
      return true;
    },
  });
  assert.deepEqual(emptyResult, {
    totalHiddenMatches: 0,
    agreedTransferMatches: 0,
    unavailableOrDismissedMatches: 0,
  });
  assert.equal(predicateCalls, 0);

  // When hide flags are active, visible items skip search matching and counts match exactly
  const activeResult = countHiddenSearchMatches(pool, 'midfielder', {
    hideAgreedFutureTransfers: true,
    hideUnavailableOrDismissed: true,
    isUnavailableOrDismissed: (item) => item.target.uid === 7543 || item.target.uid === 7544,
  });
  assert.deepEqual(activeResult, {
    totalHiddenMatches: 3,
    agreedTransferMatches: 2,
    unavailableOrDismissedMatches: 2,
  });

  // 4,000-target parity check across countHiddenSearchMatches and matchesShortlistSearch
  const largePool = Array.from({ length: 4000 }, (_, i) =>
    makeAdvice({
      bucketCode: i % 2 === 0 ? 'CM' : 'ST',
      targetOverrides: {
        uid: 80000 + i,
        name: i % 40 === 0 ? `Special Prospect ${i}` : `Scout Target ${i}`,
        primaryPosition: i % 2 === 0 ? 'MC' : 'ST',
        currentClub: i % 10 === 0 ? 'Club Brugge' : 'KAA Gent',
        hasAgreedFutureTransfer: i % 80 === 0,
      },
    }),
  );
  const query = '  special prospect ';
  const normalized = normalizeShortlistSearchQuery(query);
  const largeHidden = countHiddenSearchMatches(largePool, query, {
    hideAgreedFutureTransfers: true,
    hideUnavailableOrDismissed: true,
    isUnavailableOrDismissed: (item) => item.target.uid % 160 === 0,
  });
  let expectedTotal = 0;
  let expectedAgreed = 0;
  let expectedUnavailable = 0;
  for (const item of largePool) {
    const rawHaystack =
      `${item.target.name} ${item.target.primaryPosition} ${item.target.currentClub || ''} ${item.target.nationality || ''} ${item.target.secondNationality || ''} ${item.character.personalityLabel} ${item.headline}`.toLowerCase();
    assert.equal(matchesShortlistSearch(item, query, normalized), rawHaystack.includes(normalized));
    if (!rawHaystack.includes(normalized)) continue;
    const agreed = item.target.hasAgreedFutureTransfer === true;
    const unavail = item.target.uid % 160 === 0;
    if (!agreed && !unavail) continue;
    expectedTotal += 1;
    if (agreed) expectedAgreed += 1;
    if (unavail) expectedUnavailable += 1;
  }
  assert.deepEqual(largeHidden, {
    totalHiddenMatches: expectedTotal,
    agreedTransferMatches: expectedAgreed,
    unavailableOrDismissedMatches: expectedUnavailable,
  });
  assert.ok(expectedTotal > 0);
});

test('R805: countActiveShortlistAdvancedFilters and findShortlistNearMisses include hideAgreedFutureTransfers', () => {
  const onlyHideAgreed = {
    ...EMPTY_SHORTLIST_ADVANCED_FILTERS,
    hideAgreedFutureTransfers: true,
  };
  assert.equal(countActiveShortlistAdvancedFilters(EMPTY_SHORTLIST_ADVANCED_FILTERS), 0);
  assert.equal(countActiveShortlistAdvancedFilters(onlyHideAgreed), 1);

  const agreedTarget = makeAdvice({
    targetOverrides: {
      uid: 8051,
      name: 'Future Deal Midfielder',
      hasAgreedFutureTransfer: true,
      agreedTransferClub: 'Anderlecht',
      agreedTransferDate: '01/07/2027',
    },
  });
  const agreedNoClub = makeAdvice({
    targetOverrides: {
      uid: 8052,
      name: 'Future Deal Unknown Club',
      hasAgreedFutureTransfer: true,
      agreedTransferClub: null,
      agreedTransferDate: null,
    },
  });

  const nearMisses = findShortlistNearMisses({
    allItems: [agreedTarget, agreedNoClub],
    matchedItems: [],
    tierFilter: 'ALL',
    posFilter: 'ALL',
    search: '',
    trackedTargets: [],
    advancedFilters: onlyHideAgreed,
  });

  assert.equal(nearMisses.length, 2);
  const first = nearMisses.find((nm) => nm.item.target.uid === 8051);
  assert.ok(first);
  assert.deepEqual(first.relaxAction, {
    kind: 'clear_hide_agreed_transfers',
    label: 'Show Future Contract Entries',
  });
  assert.ok(first.missedReasons.some((r) => r.includes('Anderlecht (01/07/2027)')));

  const second = nearMisses.find((nm) => nm.item.target.uid === 8052);
  assert.ok(second);
  assert.deepEqual(second.relaxAction, {
    kind: 'clear_hide_agreed_transfers',
    label: 'Show Future Contract Entries',
  });
  assert.ok(second.missedReasons.some((r) => /future contract entry/i.test(r)));
});

test('R945: findShortlistNearMisses honors limit <= 0, preserves exact tie-breaking and input order, handles single-filter search overlap, and discards dual eligibility misses', () => {
  const tiedFirst = makeAdvice({
    targetOverrides: { uid: 9451, name: 'Alpha Tie', age: 25 },
    priorityScore: 70,
    ipRoleFitPct: 80,
    isActionable: true,
  });
  const tiedSecond = makeAdvice({
    targetOverrides: { uid: 9452, name: 'Beta Tie', age: 25 },
    priorityScore: 70,
    ipRoleFitPct: 80,
    isActionable: true,
  });
  const higherIpFit = makeAdvice({
    targetOverrides: { uid: 9453, name: 'Gamma Higher Fit', age: 25 },
    priorityScore: 70,
    ipRoleFitPct: 82,
    isActionable: true,
  });
  const tiedThird = makeAdvice({
    targetOverrides: { uid: 9454, name: 'Delta Tie', age: 25 },
    priorityScore: 70,
    ipRoleFitPct: 80,
    isActionable: true,
  });

  const ageOnlyFilters = {
    ...EMPTY_SHORTLIST_ADVANCED_FILTERS,
    ranges: {
      ...EMPTY_SHORTLIST_ADVANCED_FILTERS.ranges,
      age: { min: 18, max: 23 },
    },
  };

  // limit <= 0 returns empty immediately
  assert.deepEqual(
    findShortlistNearMisses({
      allItems: [tiedFirst, tiedSecond, higherIpFit, tiedThird],
      matchedItems: [],
      tierFilter: 'ALL',
      posFilter: 'ALL',
      search: '',
      trackedTargets: [],
      advancedFilters: ageOnlyFilters,
      limit: 0,
    }),
    [],
  );
  assert.deepEqual(
    findShortlistNearMisses({
      allItems: [tiedFirst, tiedSecond, higherIpFit, tiedThird],
      matchedItems: [],
      tierFilter: 'ALL',
      posFilter: 'ALL',
      search: '',
      trackedTargets: [],
      advancedFilters: ageOnlyFilters,
      limit: -2,
    }),
    [],
  );

  // Bounded top-3 ranks by closenessScore -> ipRoleFitPct -> input order on ties
  const top3 = findShortlistNearMisses({
    allItems: [tiedFirst, tiedSecond, higherIpFit, tiedThird],
    matchedItems: [],
    tierFilter: 'ALL',
    posFilter: 'ALL',
    search: '',
    trackedTargets: [],
    advancedFilters: ageOnlyFilters,
    limit: 3,
  });
  assert.deepEqual(
    top3.map((nm) => nm.item.target.name),
    ['Gamma Higher Fit', 'Alpha Tie', 'Beta Tie'],
  );

  // Single-filter search only surfaces players with partial token overlap
  const partialOverlap = makeAdvice({
    targetOverrides: { uid: 9455, name: 'Lucas Silva', currentClub: 'Porto' },
  });
  const unrelatedPlayer = makeAdvice({
    targetOverrides: { uid: 9456, name: 'Jan Peeters', currentClub: 'Genk' },
  });
  const searchNearMisses = findShortlistNearMisses({
    allItems: [partialOverlap, unrelatedPlayer],
    matchedItems: [],
    tierFilter: 'ALL',
    posFilter: 'ALL',
    search: 'Lucas Sporting',
    trackedTargets: [],
    limit: 3,
  });
  assert.deepEqual(
    searchNearMisses.map((nm) => nm.item.target.name),
    ['Lucas Silva'],
  );
  assert.deepEqual(searchNearMisses[0]!.relaxAction, {
    kind: 'clear_search',
    label: 'Clear Search',
  });

  // Failing both passportFilter and hideForeignU18 counts as 2 misses and discards immediately
  const dualEligibilityMiss = makeAdvice({
    targetOverrides: {
      uid: 9457,
      name: 'Foreign U18 Prospect',
      age: 17,
      nationality: 'Brazil',
    },
  });
  const passportOnlyMiss = makeAdvice({
    targetOverrides: {
      uid: 9458,
      name: 'Senior Non-EU Player',
      age: 22,
      nationality: 'Brazil',
    },
  });
  const eligibilityNearMisses = findShortlistNearMisses({
    allItems: [dualEligibilityMiss, passportOnlyMiss],
    matchedItems: [],
    tierFilter: 'ALL',
    posFilter: 'ALL',
    search: '',
    trackedTargets: [],
    advancedFilters: {
      ...EMPTY_SHORTLIST_ADVANCED_FILTERS,
      passportFilter: 'EU_EEA',
      hideForeignU18: true,
    },
    eligibilityContext: { managedClubCountry: 'England' },
    limit: 3,
  });
  assert.deepEqual(
    eligibilityNearMisses.map((nm) => nm.item.target.name),
    ['Senior Non-EU Player'],
  );
  assert.equal(eligibilityNearMisses[0]!.relaxAction?.kind, 'clear_passport_filter');
});
