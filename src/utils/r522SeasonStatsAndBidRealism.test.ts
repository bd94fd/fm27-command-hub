/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Roadmap R522 unit tests:
 * - Season-stats filtering (PROVEN_PERFORMERS, minutes, averageRating) & presets
 * - 7 performance sort modes with missing values always last
 * - Bid estimator (opening bid, asking range, walk-away cap, instalments, sell-on, England U24 tribunal)
 * - Signing willingness evaluator (500/1500 thresholds, squad status, Unknown fallback, dismissal override)
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { RecruitmentTarget } from '../types/fmSave';
import { makeComponentPlayer, makeComponentSquad } from '../test/componentFixtures';
import { evaluateInGameShortlist, type ShortlistTargetAdvice } from './shortlistAdviceEngine';
import {
  attachBidRealismToShortlistAudit,
  estimateTargetBid,
  evaluateSigningWillingness,
} from './shortlistBidRealism';
import {
  buildShortlistActiveFilterBadges,
  countShortlistProvenPerformers,
  EMPTY_SHORTLIST_ADVANCED_FILTERS,
  findShortlistNearMisses,
  getShortlistUnavailableReason,
  matchesShortlistAdvancedFilters,
  matchesShortlistTierFilter,
} from './shortlistFilterEngine';
import {
  createShortlistFilterPreset,
  normalizeShortlistFilterPresets,
} from './shortlistFilterPresets';
import {
  SHORTLIST_SORT_OPTIONS,
  sortShortlistItems,
  type ShortlistSortKey,
} from './listSortHelpers';
import { buildSquadTransferAudit } from './transferAudit';

function makeTarget(overrides: Partial<RecruitmentTarget> = {}): RecruitmentTarget {
  return {
    uid: 8001,
    name: 'Matteo Conti',
    age: 23,
    nationality: 'Italy',
    currentClub: 'Bologna',
    primaryPosition: 'ST (C)',
    positionRatings: { 'ST (C)': 20 },
    preferredFoot: 'Right',
    heightCm: 184,
    personality: 'Driven',
    isFreeAgent: false,
    expires: '30/06/2028',
    contractExpiryMonths: 24,
    currentWagePw: 55_000,
    demandedWageEur: 75_000,
    transferValue: 30_000_000,
    transferValueState: 'ok',
    shortlistOrigin: 'in_game_shortlist',
    playerReputation: 7100,
    clubReputation: 7200,
    squadStatus: 'Important Player',
    clubCountry: 'Italy',
    attributes: {
      finishing: 16,
      dribbling: 15,
      firstTouch: 15,
      passing: 14,
      offTheBall: 16,
      composure: 15,
      pace: 16,
      acceleration: 15,
      determination: 16,
    },
    ...overrides,
  };
}

function evaluateTargets(
  targets: RecruitmentTarget[],
  managedClubReputation: number | null = 7500,
): ShortlistTargetAdvice[] {
  const squad = makeComponentSquad();
  const audit = buildSquadTransferAudit(squad, '2026-08-01', {
    balanceNum: 80_000_000,
    transferBudgetRemaining: 45_000_000,
    wageBudgetWeekly: 1_500_000,
    wagePayrollWeekly: 1_100_000,
  });
  const baseSummary = evaluateInGameShortlist({
    shortlistTargets: targets,
    squadPlayers: squad,
    audit,
    transferBudgetRemaining: 45_000_000,
    managedClubReputation,
  });
  return attachBidRealismToShortlistAudit(baseSummary, {
    audit,
    transferBudgetRemaining: 45_000_000,
    managedClubReputation,
  }).items;
}

test('R522: estimateTargetBid computes deterministic asking range, opening bid, walk-away cap, and deal tips', () => {
  const target = makeTarget({
    transferValue: 20_000_000,
    contractExpiryMonths: 24,
    squadStatus: 'Important Player',
  });

  const bid = estimateTargetBid(target, {
    currencySymbol: '€',
    availableTransferCash: 15_000_000,
  });

  assert.ok(bid.openingBid !== null && bid.openingBid > 0);
  assert.ok(bid.estimatedAskingLow !== null && bid.estimatedAskingHigh !== null);
  assert.ok(bid.walkAwayCap !== null);
  assert.ok(bid.openingBid < bid.estimatedAskingHigh);
  assert.ok(bid.walkAwayCap >= bid.estimatedAskingHigh);
  assert.ok(bid.askingRangeLabel?.includes('€'));
  assert.ok(bid.instalmentTip && bid.instalmentTip.toLowerCase().includes('instalment'));
  assert.ok(bid.sellOnTip && bid.sellOnTip.toLowerCase().includes('next sale'));
  assert.equal(bid.u24TribunalWarning, null);

  // Also ensure evaluateInGameShortlist no longer emits static "asking price unverified"
  const [advice] = evaluateTargets([target], 7500);
  assert.ok(advice.bidEstimate);
  assert.equal(advice.budget.feeLabel.toLowerCase().includes('asking price unverified'), false);
});

test('R522: estimateTargetBid flags England U24 tribunal warning only for age < 24, <= 1m England domestic, both clubs in England', () => {
  const engU24 = makeTarget({
    uid: 8010,
    name: 'Liam Brooks',
    age: 21,
    contractExpiryMonths: 1,
    expires: '30/06/2027',
    clubCountry: 'England',
  });
  const bidEng = estimateTargetBid(engU24, { currencySymbol: '£', managedClubCountry: 'England' });
  assert.ok(bidEng.u24TribunalWarning);
  assert.ok(bidEng.u24TribunalWarning.includes('England U24 Tribunal Warning'));

  // Non-English buyer does not trigger England domestic tribunal warning
  assert.equal(
    estimateTargetBid(engU24, { currencySymbol: '€', managedClubCountry: 'Spain' })
      .u24TribunalWarning,
    null,
  );

  const engOlder = makeTarget({ ...engU24, age: 25 });
  assert.equal(
    estimateTargetBid(engOlder, { currencySymbol: '£', managedClubCountry: 'England' })
      .u24TribunalWarning,
    null,
  );

  const nonEngU24 = makeTarget({ ...engU24, clubCountry: 'Spain' });
  assert.equal(
    estimateTargetBid(nonEngU24, { currencySymbol: '€', managedClubCountry: 'England' })
      .u24TribunalWarning,
    null,
  );
});

test('R522: evaluateSigningWillingness applies 500/1500 thresholds, Unknown fallback, and respects manual dismissal override', () => {
  const likelyTarget = makeTarget({
    uid: 8020,
    playerReputation: 7000,
    clubReputation: 6800,
    squadStatus: 'Squad Player',
  });
  const likely = evaluateSigningWillingness(likelyTarget, 7600);
  assert.equal(likely.verdict, 'Likely');
  assert.equal(likely.repDelta, -600);

  const possibleTarget = makeTarget({
    uid: 8021,
    playerReputation: 7900,
    clubReputation: 8200,
    squadStatus: 'Important Player',
  });
  const possible = evaluateSigningWillingness(possibleTarget, 7500);
  assert.equal(possible.verdict, 'Possible');
  assert.equal(possible.repDelta, 700);

  const unlikelyTarget = makeTarget({
    uid: 8022,
    playerReputation: 9200,
    clubReputation: 9400,
    squadStatus: 'Star Player',
  });
  const unlikely = evaluateSigningWillingness(unlikelyTarget, 7500);
  assert.equal(unlikely.verdict, 'Unlikely');
  assert.equal(unlikely.repDelta, 1900);

  // Older cached save without reputation fields degrades gracefully to Unknown
  const legacyTarget = makeTarget({
    uid: 8023,
    playerReputation: undefined,
    clubReputation: undefined,
    squadStatus: undefined,
    clubCountry: undefined,
  });
  const unknown = evaluateSigningWillingness(legacyTarget, 7500);
  assert.equal(unknown.verdict, 'Unknown');
  assert.equal(unknown.repDelta, null);

  // Manual dismissal and not_interested quotes still override realism
  assert.equal(
    getShortlistUnavailableReason(likelyTarget, {
      targetUid: likelyTarget.uid,
      interest: 'not_interested',
      dealType: 'permanent',
      quotedWagePw: null,
      quotedFee: null,
      updatedAt: '2026-08-01',
    }),
    'not_interested',
  );
});

test('R522: shortlistFilterEngine filters PROVEN_PERFORMERS, minutes, averageRating, signingRealism and persists presets', () => {
  const provenLikely = makeTarget({
    uid: 8030,
    name: 'Proven Star',
    playerReputation: 7000,
    clubReputation: 6900,
    seasonStats: {
      minutes: 1845,
      starts: 21,
      subApps: 2,
      averageRating: 7.38,
      goals: 13,
      expectedGoals: 11.2,
      assists: 5,
      expectedAssists: 4.4,
      keyPasses: 38,
      tacklesCompleted: 18,
      interceptions: 11,
      goalsPer90: 0.63,
      assistsPer90: 0.24,
      xGPer90: 0.54,
      xAPer90: 0.21,
      keyPassesPer90: 1.85,
      tacklesIntPer90: 1.42,
      goalsMinusXg: 1.8,
      assistsMinusXa: 0.6,
      leaguePeerMedianRating: 7.04,
      ratingVsLeaguePeer: 0.34,
    },
  });
  const lowMinutesUnlikely = makeTarget({
    uid: 8031,
    name: 'Unlikely Prospect',
    playerReputation: 9200,
    clubReputation: 9300,
    squadStatus: 'Star Player',
    seasonStats: {
      minutes: 360,
      starts: 4,
      subApps: 1,
      averageRating: 7.45,
      goals: 3,
      expectedGoals: 1.5,
      assists: 1,
      expectedAssists: 0.8,
      keyPasses: 5,
      tacklesCompleted: 4,
      interceptions: 2,
      goalsPer90: 0.75,
      assistsPer90: 0.25,
      xGPer90: 0.38,
      xAPer90: 0.2,
      keyPassesPer90: 1.25,
      tacklesIntPer90: 1.5,
      goalsMinusXg: 1.5,
      assistsMinusXa: 0.2,
      leaguePeerMedianRating: 7.04,
      ratingVsLeaguePeer: null,
    },
  });
  const noStatsTarget = makeTarget({ uid: 8032, name: 'No Stats Target' });

  const items = evaluateTargets([provenLikely, lowMinutesUnlikely, noStatsTarget], 7500);
  const byUid = new Map(items.map((item) => [item.target.uid, item]));

  assert.equal(countShortlistProvenPerformers(items), 1);
  assert.equal(matchesShortlistTierFilter(byUid.get(8030)!, 'PROVEN_PERFORMERS', []), true);
  assert.equal(matchesShortlistTierFilter(byUid.get(8031)!, 'PROVEN_PERFORMERS', []), false);
  assert.equal(matchesShortlistTierFilter(byUid.get(8032)!, 'PROVEN_PERFORMERS', []), false);

  const adv = {
    ...EMPTY_SHORTLIST_ADVANCED_FILTERS,
    ranges: {
      ...EMPTY_SHORTLIST_ADVANCED_FILTERS.ranges,
      minutes: { min: 900, max: null },
      averageRating: { min: 7.2, max: null },
    },
    signingRealism: 'LIKELY' as const,
  };
  assert.equal(matchesShortlistAdvancedFilters(byUid.get(8030)!, adv), true);
  assert.equal(matchesShortlistAdvancedFilters(byUid.get(8031)!, adv), false);
  assert.equal(matchesShortlistAdvancedFilters(byUid.get(8032)!, adv), false);

  const badges = buildShortlistActiveFilterBadges({
    tierFilter: 'PROVEN_PERFORMERS',
    tierLabels: { PROVEN_PERFORMERS: 'Proven Performers' },
    posFilter: 'ALL',
    search: '',
    advancedFilters: adv,
  });
  assert.ok(badges.some((b) => b.relaxAction.kind === 'clear_signing_realism'));
  assert.ok(
    badges.some((b) => b.relaxAction.kind === 'clear_range' && b.relaxAction.field === 'minutes'),
  );
  assert.ok(
    badges.some(
      (b) => b.relaxAction.kind === 'clear_range' && b.relaxAction.field === 'averageRating',
    ),
  );

  // Near-miss relaxation works when signingRealism blocks a candidate
  const nearMisses = findShortlistNearMisses({
    allItems: [byUid.get(8031)!],
    matchedItems: [],
    tierFilter: 'ALL',
    posFilter: 'ALL',
    search: '',
    trackedTargets: [],
    advancedFilters: { ...EMPTY_SHORTLIST_ADVANCED_FILTERS, signingRealism: 'LIKELY' },
  });
  assert.equal(nearMisses.length, 1);
  assert.equal(nearMisses[0].relaxAction?.kind, 'clear_signing_realism');

  // Preset persistence round-trip
  const { preset } = createShortlistFilterPreset([], {
    name: 'Proven Realistic',
    tierFilter: 'PROVEN_PERFORMERS',
    posFilter: 'ST',
    ranges: adv.ranges,
    signingRealism: 'LIKELY_OR_POSSIBLE',
    ipRole: 'ALL',
    oopRole: 'ALL',
    roleMatchMode: 'fit',
    roleFitMinPct: 75,
    attributeRules: [],
  });
  const restored = normalizeShortlistFilterPresets(JSON.parse(JSON.stringify([preset])));
  assert.equal(restored.length, 1);
  assert.equal(restored[0].ranges.minutes?.min, 900);
  assert.equal(restored[0].ranges.averageRating?.min, 7.2);
  assert.equal(restored[0].signingRealism, 'LIKELY_OR_POSSIBLE');
});

test('R522: listSortHelpers supports all 7 season-stat sorts and places missing values last in both asc and desc', () => {
  const newSortKeys: ShortlistSortKey[] = [
    'avg_rating',
    'rating_vs_peers',
    'goals_per_90',
    'assists_per_90',
    'xg_delta',
    'key_passes_per_90',
    'tackles_int_per_90',
  ];
  for (const key of newSortKeys) {
    assert.ok(
      SHORTLIST_SORT_OPTIONS.some((opt) => opt.id === key),
      `Expected sort option ${key} in SHORTLIST_SORT_OPTIONS`,
    );
  }

  const high = makeTarget({
    uid: 8040,
    name: 'High Output',
    seasonStats: {
      minutes: 1800,
      starts: 20,
      subApps: 0,
      averageRating: 7.55,
      goals: 16,
      expectedGoals: 12.0,
      assists: 8,
      expectedAssists: 6.0,
      keyPasses: 40,
      tacklesCompleted: 30,
      interceptions: 20,
      goalsPer90: 0.8,
      assistsPer90: 0.4,
      xGPer90: 0.6,
      xAPer90: 0.3,
      keyPassesPer90: 2.0,
      tacklesIntPer90: 2.5,
      goalsMinusXg: 4.0,
      assistsMinusXa: 2.0,
      leaguePeerMedianRating: 7.0,
      ratingVsLeaguePeer: 0.55,
    },
  });
  const low = makeTarget({
    uid: 8041,
    name: 'Low Output',
    seasonStats: {
      minutes: 1800,
      starts: 20,
      subApps: 0,
      averageRating: 6.75,
      goals: 4,
      expectedGoals: 6.0,
      assists: 2,
      expectedAssists: 3.0,
      keyPasses: 10,
      tacklesCompleted: 10,
      interceptions: 10,
      goalsPer90: 0.2,
      assistsPer90: 0.1,
      xGPer90: 0.3,
      xAPer90: 0.15,
      keyPassesPer90: 0.5,
      tacklesIntPer90: 1.0,
      goalsMinusXg: -2.0,
      assistsMinusXa: -1.0,
      leaguePeerMedianRating: 7.0,
      ratingVsLeaguePeer: -0.25,
    },
  });
  const missing = makeTarget({ uid: 8042, name: 'Missing Stats' });

  const items = evaluateTargets([missing, low, high], 7500);

  for (const key of newSortKeys) {
    const desc = sortShortlistItems(items, key, 'desc');
    assert.deepEqual(
      desc.map((i) => i.target.uid),
      [8040, 8041, 8042],
      `desc sort failed for ${key}`,
    );

    const asc = sortShortlistItems(items, key, 'asc');
    assert.deepEqual(
      asc.map((i) => i.target.uid),
      [8041, 8040, 8042],
      `asc sort failed for ${key} (missing must remain last)`,
    );
  }
});

// Keep makeComponentPlayer referenced if needed for future extensions
void makeComponentPlayer;
