/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import type { PlayerRecord } from '../types/fm27';
import type { SaveHistoryPoint } from '../services/saveCache';
import { createSaveHistoryPoint } from '../services/saveCache';
import { normalizeProgressionArchive, type ProgressionSnapshot } from './progressionArchiveSchema';
import { buildProgressionSnapshot } from './progressionDiff';
import { diffSaveHistoryPoints } from './saveJourneyReport';
import {
  buildSnapshotPairSellHighDiff,
  computeMedian,
  evaluateSellHighTiming,
  isUsableMarketValue,
} from './sellHighTiming';
import { buildTransferDecisionsSummary } from './transferDecisionsQueues';
import type { SquadAudit } from '../components/recruitment/recruitmentTypes';

function makePlayer(overrides: Partial<PlayerRecord> = {}): PlayerRecord {
  return {
    id: 'p-1',
    uid: 1001,
    number: 9,
    name: 'Test Player',
    position: 'ST',
    apps: '20',
    minutes: 1600,
    rating: 7.1,
    goals: 10,
    xG: 8.5,
    xGPer90: 0.48,
    assists: 4,
    xA: 3.2,
    xAPer90: 0.18,
    drbPer90: 1.5,
    prPassesPer90: 3.1,
    hdrPct: 45,
    intPer90: 0.4,
    tckPct: 60,
    personality: 'Professional',
    age: 25,
    ability: 3.5,
    potential: 4.5,
    potentialUncertain: false,
    expires: '2029-06-30',
    contractExpiryMonths: 30,
    nation: 'England',
    wagePw: 25_000,
    marketValue: 10_000_000,
    marketValueState: 'ok',
    status: 'Starter',
    attributes: {
      pace: 14,
      acceleration: 14,
      stamina: 13,
      finishing: 14,
      decisions: 13,
    },
    ipRole: 'Advanced Forward',
    oopRole: 'Pressing Forward',
    notes: '',
    ...overrides,
  };
}

test('R521: buildProgressionSnapshot persists owned transferValue & transferValueState and skips trialists', () => {
  const permanent = makePlayer({
    uid: 2001,
    name: 'Core Starter',
    marketValue: 18_500_000.4,
    marketValueState: 'ok',
  });
  const capped = makePlayer({
    uid: 2002,
    name: 'Capped Star',
    marketValue: 300_000_000,
    marketValueCapped: true,
    marketValueState: undefined,
  });
  const trialist = makePlayer({
    uid: 2003,
    name: 'Trialist',
    onTrial: true,
    marketValue: 1_000_000,
    marketValueState: 'ok',
  });

  const snap = buildProgressionSnapshot('2027-01-15', 'Test FC', [permanent, capped, trialist]);
  assert.equal(snap.players[2001].transferValue, 18_500_000);
  assert.equal(snap.players[2001].transferValueState, 'ok');
  assert.equal(snap.players[2002].transferValue, 300_000_000);
  assert.equal(snap.players[2002].transferValueState, 'capped');
  assert.equal(snap.players[2003], undefined);
  assert.equal('ca' in snap.players[2001].attributes, false);
  assert.equal('pa' in snap.players[2001].attributes, false);
});

test('R521: normalizeProgressionArchive loads legacy snapshots without transferValue and normalizes new value fields', () => {
  const raw = [
    {
      saveDate: '2026-08-01',
      clubName: 'Legacy FC',
      capturedAt: '2026-08-01T10:00:00Z',
      players: {
        '101': {
          uid: 101,
          name: 'Legacy Player',
          position: 'CM',
          age: 26,
          abilityStars: 3.5,
          potentialStars: 3.5,
          attributes: { passing: 15 },
        },
      },
    },
    {
      saveDate: '2027-03-01',
      clubName: 'Legacy FC',
      capturedAt: '2027-03-01T10:00:00Z',
      players: {
        '101': {
          uid: 101,
          name: 'Legacy Player',
          position: 'CM',
          age: 27,
          abilityStars: 3.5,
          potentialStars: 3.5,
          transferValue: 22_000_000,
          transferValueState: 'ok',
          attributes: { passing: 15 },
        },
        '102': {
          uid: 102,
          name: 'Bad State Player',
          position: 'ST',
          age: 24,
          transferValue: Number.NaN,
          transferValueState: 'bogus_state',
          attributes: {},
        },
      },
    },
  ];

  const normalized = normalizeProgressionArchive(raw);
  assert.equal(normalized.length, 2);
  assert.equal('transferValue' in normalized[0].players[101], false);
  assert.equal('transferValueState' in normalized[0].players[101], false);
  assert.equal(normalized[1].players[101].transferValue, 22_000_000);
  assert.equal(normalized[1].players[101].transferValueState, 'ok');
  assert.equal(normalized[1].players[102].transferValue, null);
  assert.equal(normalized[1].players[102].transferValueState, undefined);
});

test('R521: isUsableMarketValue and computeMedian enforce valuation guardrails', () => {
  assert.equal(isUsableMarketValue(10_000_000, 'ok', false), true);
  assert.equal(isUsableMarketValue(300_000_000, 'capped', false), false);
  assert.equal(isUsableMarketValue(300_000_000, undefined, true), false);
  assert.equal(isUsableMarketValue(5_000_000, 'unset', false), false);
  assert.equal(isUsableMarketValue(0, 'zero', false), false);
  assert.equal(isUsableMarketValue(null, 'ok', false), false);

  assert.equal(computeMedian([]), null);
  assert.equal(computeMedian([10]), 10);
  assert.equal(computeMedian([30, 10, 20]), 20);
  assert.equal(computeMedian([40, 10, 30, 20]), 25);
});

test('R521: evaluateSellHighTiming flags all 6 signals accurately, skips capped 300m values, and ranks by signal count then marketValue', () => {
  // Club peer values (usable): 10M, 10M, 12M, 15M, 22M, 28.5M -> median = (12M + 15M) / 2 = 13.5M; 1.3x = 17.55M
  const strikerPeakDrawdown = makePlayer({
    id: 'st-1',
    uid: 3001,
    name: 'Marcus Bellamy',
    position: 'ST',
    age: 30, // Peak age (>=29)
    ability: 4.0,
    potential: 4.0, // At ceiling (<=0.5)
    contractExpiryMonths: 18,
    marketValue: 28_500_000, // Overvalued (28.5 / 13.5 = 2.1x >= 1.3x)
    marketValueState: 'ok',
    attributes: { pace: 14, finishing: 15 },
  });

  const cmStalledGrowth = makePlayer({
    id: 'cm-1',
    uid: 3002,
    name: 'Lucas Ferreira',
    position: 'CM',
    age: 27, // Not peak age
    ability: 3.5,
    potential: 3.5, // At ceiling
    contractExpiryMonths: 24,
    marketValue: 22_000_000, // Overvalued (22 / 13.5 = 1.6x)
    marketValueState: 'ok',
    attributes: { passing: 15, decisions: 14 },
  });

  const cbExpiring = makePlayer({
    id: 'cb-1',
    uid: 3003,
    name: 'Tomasz Kowalski',
    position: 'CB',
    age: 29, // Peak age
    ability: 4.0,
    potential: 4.5, // At ceiling (0.5)
    contractExpiryMonths: 9, // Expiring <= 12m
    marketValue: 15_000_000, // Not overvalued
    marketValueState: 'ok',
    attributes: { tackling: 15, marking: 15 },
  });

  const gkPeak = makePlayer({
    id: 'gk-1',
    uid: 3004,
    name: 'Diego Silva',
    position: 'GK',
    age: 32, // GK peak age (>=32)
    ability: 3.5,
    potential: 4.5, // Not at ceiling (1.0 headroom)
    contractExpiryMonths: 20,
    marketValue: 12_000_000,
    marketValueState: 'ok',
    attributes: { reflexes: 15, handling: 14 },
  });

  const gkNotPeak = makePlayer({
    id: 'gk-2',
    uid: 3005,
    name: 'Young Keeper',
    position: 'GK',
    age: 31, // Below GK peak age 32
    ability: 3.0,
    potential: 4.5,
    potentialUncertain: true,
    contractExpiryMonths: 36,
    marketValue: 10_000_000,
    marketValueState: 'ok',
  });

  const youngHighValue = makePlayer({
    id: 'am-1',
    uid: 3006,
    name: 'Wonderkid',
    position: 'AMC',
    age: 23, // Below 24 overvalued age gate
    ability: 3.0,
    potential: 4.5,
    contractExpiryMonths: 48,
    marketValue: 10_000_000,
    marketValueState: 'ok',
  });

  const cappedStar = makePlayer({
    id: 'capped-1',
    uid: 3007,
    name: 'Capped Megastar',
    position: 'RW',
    age: 26,
    ability: 4.0,
    potential: 5.0,
    contractExpiryMonths: 36,
    marketValue: 300_000_000,
    marketValueState: 'capped', // Must be excluded from value signals & peer median
  });

  const archive: ProgressionSnapshot[] = [
    {
      saveDate: '2026-08-01', // 212 days before 2027-03-01
      clubName: 'Test FC',
      capturedAt: '2026-08-01T10:00:00Z',
      players: {
        3001: {
          uid: 3001,
          name: 'Marcus Bellamy',
          position: 'ST',
          age: 29,
          abilityStars: 4.0,
          potentialStars: 4.0,
          transferValue: 34_000_000, // Peak prior -> 28.5M is -16% drawdown
          transferValueState: 'ok',
          attributes: { pace: 14, finishing: 15 },
        },
        3002: {
          uid: 3002,
          name: 'Lucas Ferreira',
          position: 'CM',
          age: 26,
          abilityStars: 3.5,
          potentialStars: 3.5,
          transferValue: 19_000_000, // Rose +16% over 212d with 0 attr/star growth
          transferValueState: 'ok',
          attributes: { passing: 15, decisions: 14 },
        },
        3007: {
          uid: 3007,
          name: 'Capped Megastar',
          position: 'RW',
          age: 25,
          abilityStars: 4.0,
          potentialStars: 5.0,
          transferValue: 300_000_000,
          transferValueState: 'capped',
          attributes: {},
        },
      },
    },
  ];

  const report = evaluateSellHighTiming({
    players: [
      strikerPeakDrawdown,
      cmStalledGrowth,
      cbExpiring,
      gkPeak,
      gkNotPeak,
      youngHighValue,
      cappedStar,
    ],
    saveDate: '2027-03-01',
    progressionArchive: archive,
    clubName: 'Test FC',
  });

  assert.equal(report.hasMultiSaveHistory, true);
  assert.equal(report.totalSignalsEvaluated, 6);
  assert.equal(report.eligiblePeerCount, 6); // Excludes cappedStar
  assert.equal(report.clubPeerMedian, 13_500_000);

  // Verify Capped Megastar, Young Keeper, and Wonderkid triggered zero signals
  assert.equal(
    report.candidates.some((c) => c.player.id === 'capped-1'),
    false,
  );
  assert.equal(
    report.candidates.some((c) => c.player.id === 'gk-2'),
    false,
  );
  assert.equal(
    report.candidates.some((c) => c.player.id === 'am-1'),
    false,
  );

  // Ranking order: Marcus (4 signals) > Lucas (3 signals, 22M) > Tomasz (3 signals, 15M) > Diego (1 signal)
  assert.deepEqual(
    report.candidates.map((c) => c.player.name),
    ['Marcus Bellamy', 'Lucas Ferreira', 'Tomasz Kowalski', 'Diego Silva'],
  );

  const marcus = report.candidates[0];
  assert.equal(marcus.signalCount, 4);
  assert.equal(marcus.drawdownPct, 16);
  assert.equal(marcus.peakValue, 34_000_000);
  assert.deepEqual(
    marcus.signals.map((s) => s.id),
    ['past_peak_age', 'at_ceiling', 'overvalued_vs_peers', 'value_drawdown'],
  );

  const lucas = report.candidates[1];
  assert.equal(lucas.signalCount, 3);
  assert.equal(lucas.stalledDays, 212);
  assert.equal(lucas.stalledValueRisePct, 16);
  assert.deepEqual(
    lucas.signals.map((s) => s.id),
    ['at_ceiling', 'overvalued_vs_peers', 'stalled_growth_rising_value'],
  );

  const tomasz = report.candidates[2];
  assert.equal(tomasz.signalCount, 3);
  assert.deepEqual(
    tomasz.signals.map((s) => s.id),
    ['past_peak_age', 'at_ceiling', 'expiring_contract'],
  );

  assert.equal(report.multiSaveCandidates.length, 2);
});

test('R521: evaluateSellHighTiming falls back to 4 single-save signals when archive has no valued snapshots', () => {
  const p = makePlayer({
    uid: 4001,
    name: 'Veteran CB',
    position: 'CB',
    age: 30,
    ability: 3.5,
    potential: 3.5,
    contractExpiryMonths: 8,
    marketValue: 8_000_000,
  });

  const report = evaluateSellHighTiming({
    players: [p],
    saveDate: '2027-03-01',
    progressionArchive: [],
  });

  assert.equal(report.hasMultiSaveHistory, false);
  assert.equal(report.totalSignalsEvaluated, 4);
  assert.equal(report.candidates.length, 1);
  assert.equal(report.candidates[0].signalCount, 3);
  assert.equal(report.multiSaveCandidates.length, 0);
});

test('R521: diffSaveHistoryPoints emits valueChanges for flat-ability players (abilityDelta === 0) and skips capped values', () => {
  const prevSnap = createSaveHistoryPoint({
    saveName: 'save-aug.fm',
    inGameDate: '2026-08-01',
    clubName: 'Test FC',
    players: [
      makePlayer({ uid: 5001, name: 'Flat Star Riser', ability: 3.5, marketValue: 10_000_000 }),
      makePlayer({ uid: 5002, name: 'Flat Star Dropper', ability: 4.0, marketValue: 30_000_000 }),
      makePlayer({
        uid: 5003,
        name: 'Capped Flat Star',
        ability: 4.5,
        marketValue: 300_000_000,
        marketValueState: 'capped',
      }),
    ],
  });

  const currSnap = createSaveHistoryPoint({
    saveName: 'save-mar.fm',
    inGameDate: '2027-03-01',
    clubName: 'Test FC',
    players: [
      makePlayer({ uid: 5001, name: 'Flat Star Riser', ability: 3.5, marketValue: 12_500_000 }),
      makePlayer({ uid: 5002, name: 'Flat Star Dropper', ability: 4.0, marketValue: 25_000_000 }),
      makePlayer({
        uid: 5003,
        name: 'Capped Flat Star',
        ability: 4.5,
        marketValue: 295_000_000,
        marketValueState: 'capped',
      }),
    ],
  });

  const diff = diffSaveHistoryPoints(prevSnap, currSnap);
  assert.equal(diff.risers.length, 0);
  assert.equal(diff.fallers.length, 0);
  assert.equal(diff.valueChanges.length, 2);
  assert.equal(diff.valueChanges[0].uid, 5002);
  assert.equal(diff.valueChanges[0].isFlatAbility, true);
  assert.equal(diff.valueChanges[0].valueDelta, -5_000_000);
  assert.equal(diff.valueChanges[1].uid, 5001);
  assert.equal(diff.valueChanges[1].isFlatAbility, true);
  assert.equal(diff.valueChanges[1].valueDelta, 2_500_000);

  // Pairwise sell-high diff for SaveSnapshotDiffPanel
  const pairDiff = buildSnapshotPairSellHighDiff({
    fromSnapshot: prevSnap as SaveHistoryPoint,
    toSnapshot: currSnap as SaveHistoryPoint,
    allSnapshots: [prevSnap, currSnap],
  });
  assert.equal(pairDiff.daysElapsed, 212);
  assert.equal(pairDiff.drawdownCount, 1);
  assert.equal(pairDiff.stalledGrowthCount, 1);
  assert.equal(pairDiff.entries.length, 2);
});

test('R521: buildTransferDecisionsSummary supports sell_high queue without breaking legacy defaults', () => {
  const audit = {
    loanAdvice: {
      incomingLoanPriorities: [],
      developmentLoansOut: [],
      activeLoansMonitor: [],
    },
  } as unknown as SquadAudit;

  const summary = buildTransferDecisionsSummary({
    scopedPlayerAdvice: [],
    audit,
    sellHighCount: 3,
    expiringPlayerCount: 0,
    expiringStaffCount: 0,
    thinPositions: [],
    successionGapPositions: [],
  });
  assert.equal(summary.sellHighCount, 3);
  assert.equal(summary.defaultOpenQueue, 'sell_high');
  assert.equal(summary.totalActionableCount, 3);
});

test('R587: resolveContractMonthsLeft date fallbacks, computeSharedAttributeSumDelta CA/PA filtering, and collectPriorSnapshots club filtering & sorting', () => {
  // Player without contractExpiryMonths relies on expires date parsing (full date + bare year + invalid)
  const fullDateExpiring = makePlayer({
    id: 'exp-full',
    uid: 6001,
    name: 'Full Date Expirer',
    age: 25,
    ability: 3.0,
    potential: 4.5,
    contractExpiryMonths: undefined,
    expires: '2027-06-30', // ~4 months from 2027-03-01
    marketValue: 10_000_000,
    attributes: { passing: 15, decisions: 14 },
  });
  const bareYearExpiring = makePlayer({
    id: 'exp-year',
    uid: 6002,
    name: 'Bare Year Expirer',
    age: 25,
    ability: 3.0,
    potential: 4.5,
    contractExpiryMonths: undefined,
    expires: '2027', // resolves to 2027-06-30 via allowBareYear: true
    marketValue: 10_000_000,
  });
  const invalidExpires = makePlayer({
    id: 'exp-bad',
    uid: 6003,
    name: 'Invalid Expiry Player',
    age: 25,
    ability: 3.0,
    potential: 4.5,
    contractExpiryMonths: undefined,
    expires: 'not-a-date',
    marketValue: 10_000_000,
  });
  // Player whose only increased attribute keys are disallowed (ca, pa, hidden_key) still triggers stalled growth
  const caPaFilteredPlayer = makePlayer({
    id: 'capa-1',
    uid: 6004,
    name: 'CA PA Filtered',
    age: 25,
    ability: 3.5,
    potential: 4.5,
    contractExpiryMonths: 24,
    marketValue: 12_000_000, // +20% from 10M
    attributes: {
      passing: 14,
      decisions: 14,
      ca: 150,
      pa: 170,
      currentAbility: 150,
      potentialAbility: 170,
      hidden_consistency: 18,
    } as unknown as PlayerRecord['attributes'],
  });
  // Player whose visible shared attributes increased -> blocks stalled growth
  const growingAttrsPlayer = makePlayer({
    id: 'grow-1',
    uid: 6005,
    name: 'Growing Attrs',
    age: 25,
    ability: 3.5,
    potential: 4.5,
    contractExpiryMonths: 24,
    marketValue: 12_000_000, // +20% from 10M
    attributes: { passing: 16, decisions: 15 },
  });
  // Player with zero usable value to exercise tie-breaking with null currentValue
  const nullValueTieB = makePlayer({
    id: 'null-b',
    uid: 0, // invalid uid -> skipped for history lookup
    name: 'Zed Null Value',
    age: 30,
    ability: 3.0,
    potential: 4.5,
    contractExpiryMonths: 24,
    marketValue: 0,
    marketValueState: 'zero',
  });
  const nullValueTieA = makePlayer({
    id: 'null-a',
    uid: 6006,
    name: 'Adam Null Value',
    age: 30,
    ability: 3.0,
    potential: 4.5,
    contractExpiryMonths: 24,
    marketValue: 0,
    marketValueState: 'zero',
  });

  // Unsorted archive with: different club (excluded), future snapshot (excluded), blank club (included), unparseable date (retained), trialist & invalid uid (skipped)
  const archive: ProgressionSnapshot[] = [
    {
      saveDate: '2027-01-15', // only 45 days before 2027-03-01 (< 180d)
      clubName: 'My Club',
      capturedAt: '2027-01-15T00:00:00Z',
      players: {
        6004: {
          uid: 6004,
          name: 'CA PA Filtered',
          position: 'CM',
          age: 25,
          abilityStars: 3.5,
          transferValue: 10_000_000,
          transferValueState: 'ok',
          attributes: { passing: 14, decisions: 14 },
        },
        0: {
          uid: 0,
          name: 'Invalid UID',
          position: 'CM',
          age: 25,
          transferValue: 5_000_000,
          transferValueState: 'ok',
          attributes: {},
        },
        6099: {
          uid: 6099,
          name: 'Trialist Archive',
          position: 'CM',
          age: 22,
          onTrial: true,
          transferValue: 5_000_000,
          transferValueState: 'ok',
          attributes: {},
        },
      },
    },
    {
      saveDate: '2026-07-01', // 243 days before 2027-03-01 (earlier than above -> tests sort)
      clubName: '', // empty clubName -> included
      capturedAt: '2026-07-01T00:00:00Z',
      players: {
        6004: {
          uid: 6004,
          name: 'CA PA Filtered',
          position: 'CM',
          age: 24,
          abilityStars: 3.5,
          transferValue: 10_000_000,
          transferValueState: 'ok',
          attributes: {
            passing: 14,
            decisions: 14,
            ca: 120,
            pa: 130,
            currentAbility: 120,
            potentialAbility: 130,
            hidden_consistency: 10,
            badVal: Number.NaN,
          },
        },
        6005: {
          uid: 6005,
          name: 'Growing Attrs',
          position: 'CM',
          age: 24,
          abilityStars: 3.5,
          transferValue: 10_000_000,
          transferValueState: 'ok',
          attributes: { passing: 14, decisions: 14 },
        },
      },
    },
    {
      saveDate: '2026-06-01',
      clubName: 'Other Club FC', // excluded by clubName filter
      capturedAt: '2026-06-01T00:00:00Z',
      players: {
        6001: {
          uid: 6001,
          name: 'Full Date Expirer',
          position: 'ST',
          age: 24,
          transferValue: 50_000_000, // would cause drawdown if not filtered out
          transferValueState: 'ok',
          attributes: {},
        },
      },
    },
    {
      saveDate: '2027-03-01', // equal to currentSaveDate -> excluded
      clubName: 'My Club',
      capturedAt: '2027-03-01T00:00:00Z',
      players: {},
    },
    {
      saveDate: 'unparseable-date', // ms === null -> retained in collectPriorSnapshots, skipped in stalled loop
      clubName: 'My Club',
      capturedAt: '2026-05-01T00:00:00Z',
      players: {
        6004: {
          uid: 6004,
          name: 'CA PA Filtered',
          position: 'CM',
          age: 24,
          transferValue: 9_000_000,
          transferValueState: 'ok',
          attributes: {},
        },
      },
    },
  ];

  const report = evaluateSellHighTiming({
    players: [
      fullDateExpiring,
      bareYearExpiring,
      invalidExpires,
      caPaFilteredPlayer,
      growingAttrsPlayer,
      nullValueTieB,
      nullValueTieA,
    ],
    saveDate: '2027-03-01',
    progressionArchive: archive,
    clubName: 'My Club',
  });

  const fullCand = report.candidates.find((c) => c.player.id === 'exp-full');
  assert.ok(fullCand);
  assert.equal(fullCand.contractMonthsLeft, 4);
  assert.deepEqual(
    fullCand.signals.map((s) => s.id),
    ['expiring_contract'],
  );

  const bareCand = report.candidates.find((c) => c.player.id === 'exp-year');
  assert.ok(bareCand);
  assert.equal(bareCand.contractMonthsLeft, 4);

  assert.equal(
    report.candidates.some((c) => c.player.id === 'exp-bad'),
    false,
  );
  assert.equal(
    report.candidates.some((c) => c.player.id === 'grow-1'),
    false,
  );

  const capaCand = report.candidates.find((c) => c.player.id === 'capa-1');
  assert.ok(capaCand);
  assert.deepEqual(
    capaCand.signals.map((s) => s.id),
    ['stalled_growth_rising_value'],
  );
  assert.equal(capaCand.stalledAttributeSumDelta, 0);

  // Null-value tie-break sorts alphabetically: Adam Null Value before Zed Null Value
  const nullNames = report.candidates
    .filter((c) => c.currentValue === null)
    .map((c) => c.player.name);
  assert.deepEqual(nullNames, ['Adam Null Value', 'Zed Null Value']);

  // Without saveDate, resolveContractMonthsLeft returns null when contractExpiryMonths is missing
  const noDateReport = evaluateSellHighTiming({
    players: [fullDateExpiring],
    saveDate: null,
  });
  assert.equal(noDateReport.candidates.length, 0);
});

test('R587: buildSnapshotPairSellHighDiff covers findProgressionSnapshotByDate, intermediate peak-prior, flat-ability labels, and tie-break sorting', () => {
  const fromSnap = createSaveHistoryPoint({
    saveName: 'aug.fm',
    inGameDate: '2026-08-01',
    clubName: 'Test FC',
    players: [
      makePlayer({ uid: 7001, name: 'Peak Prior Dropper', ability: 4.0, marketValue: 20_000_000 }),
      makePlayer({ uid: 7002, name: 'Stalled Spike A', ability: 3.5, marketValue: 10_000_000 }),
      makePlayer({ uid: 7003, name: 'Blocked By Attrs', ability: 3.5, marketValue: 10_000_000 }),
      makePlayer({ uid: 7004, name: 'Flat Dropper', ability: 3.5, marketValue: 20_000_000 }),
      makePlayer({ uid: 7005, name: 'Flat Riser B', ability: 3.5, marketValue: 10_000_000 }),
      makePlayer({ uid: 7006, name: 'Flat Riser A', ability: 3.5, marketValue: 10_000_000 }),
      makePlayer({ uid: 7007, name: 'No Signal Grew', ability: 3.0, marketValue: 10_000_000 }),
    ],
  });

  // Intermediate snapshot with a higher peak for uid 7001
  const midSnap = createSaveHistoryPoint({
    saveName: 'nov.fm',
    inGameDate: '2026-11-15',
    clubName: 'Test FC',
    players: [
      makePlayer({ uid: 7001, name: 'Peak Prior Dropper', ability: 4.0, marketValue: 26_000_000 }),
      makePlayer({ uid: 7099, name: 'Trial Mid', onTrial: true, marketValue: 50_000_000 }),
    ],
  });

  // Future snapshot >= toSnapshot date -> must be ignored for peakPriorByUid
  const futureSnap = createSaveHistoryPoint({
    saveName: 'jun.fm',
    inGameDate: '2027-06-01',
    clubName: 'Test FC',
    players: [
      makePlayer({ uid: 7005, name: 'Flat Riser B', ability: 3.5, marketValue: 99_000_000 }),
    ],
  });

  const toSnap = createSaveHistoryPoint({
    saveName: 'mar.fm',
    inGameDate: '2027-03-01',
    clubName: 'Test FC',
    players: [
      // Value dropped from 26M mid peak to 21M (-19% drawdown vs peak, even though > 20M fromSnap!)
      makePlayer({ uid: 7001, name: 'Peak Prior Dropper', ability: 4.0, marketValue: 21_000_000 }),
      // Value rose +20% with flat attrs -> Stalled Growth Spike (score 3: stalled 2 + flat 1)
      makePlayer({ uid: 7002, name: 'Stalled Spike A', ability: 3.5, marketValue: 12_000_000 }),
      // Value rose +20% but attrs grew in progressionArchive -> only Flat-Star Value Rise (score 1)
      makePlayer({ uid: 7003, name: 'Blocked By Attrs', ability: 3.5, marketValue: 12_000_000 }),
      // Value dropped -5% (< 10% drawdown threshold) with flat ability -> Flat-Star Value Drop (score 1, |delta|=1M)
      makePlayer({ uid: 7004, name: 'Flat Dropper', ability: 3.5, marketValue: 19_000_000 }),
      // Value rose +5% (< 10% stalled threshold) -> Flat-Star Value Rise (score 1, |delta|=500k)
      makePlayer({ uid: 7005, name: 'Flat Riser B', ability: 3.5, marketValue: 10_500_000 }),
      // Equal score (1) and equal |delta| (500k) as Flat Riser B -> alphabetical tie-break
      makePlayer({ uid: 7006, name: 'Flat Riser A', ability: 3.5, marketValue: 10_500_000 }),
      // Ability grew (+0.5) and no drawdown -> skipped
      makePlayer({ uid: 7007, name: 'No Signal Grew', ability: 3.5, marketValue: 12_000_000 }),
      // Not in fromSnap -> skipped
      makePlayer({ uid: 7008, name: 'New Signing', ability: 3.5, marketValue: 15_000_000 }),
      // Trialist -> skipped
      makePlayer({
        uid: 7009,
        name: 'Trialist To',
        onTrial: true,
        ability: 3.5,
        marketValue: 5_000_000,
      }),
    ],
  });

  // progressionArchive uses alternate DD/MM/YYYY format for fromSnap to test timestamp fallback in findProgressionSnapshotByDate
  const progressionArchive: ProgressionSnapshot[] = [
    {
      saveDate: '01/08/2026',
      clubName: 'Test FC',
      capturedAt: '2026-08-01T00:00:00Z',
      players: {
        7002: {
          uid: 7002,
          name: 'Stalled Spike A',
          position: 'CM',
          age: 25,
          attributes: { passing: 14, decisions: 14 },
        },
        7003: {
          uid: 7003,
          name: 'Blocked By Attrs',
          position: 'CM',
          age: 25,
          attributes: { passing: 14, decisions: 14 },
        },
      },
    },
    {
      saveDate: '2027-03-01',
      clubName: 'Test FC',
      capturedAt: '2027-03-01T00:00:00Z',
      players: {
        7002: {
          uid: 7002,
          name: 'Stalled Spike A',
          position: 'CM',
          age: 26,
          attributes: { passing: 14, decisions: 14 },
        },
        7003: {
          uid: 7003,
          name: 'Blocked By Attrs',
          position: 'CM',
          age: 26,
          attributes: { passing: 16, decisions: 15 },
        },
      },
    },
  ];

  const diff = buildSnapshotPairSellHighDiff({
    fromSnapshot: fromSnap as SaveHistoryPoint,
    toSnapshot: toSnap as SaveHistoryPoint,
    allSnapshots: [fromSnap, midSnap, toSnap, futureSnap],
    progressionArchive,
  });

  assert.equal(diff.daysElapsed, 212);
  assert.equal(diff.drawdownCount, 1);
  assert.equal(diff.stalledGrowthCount, 1);
  assert.equal(diff.flatAbilityShiftCount, 6);

  // Expected order:
  // score 3: Stalled Spike A (|delta|=2M), Peak Prior Dropper (|delta|=1M)
  // score 1: Blocked By Attrs (|delta|=2M), Flat Dropper (|delta|=1M), Flat Riser A (|delta|=500k), Flat Riser B (|delta|=500k)
  assert.deepEqual(
    diff.entries.map((e) => e.name),
    [
      'Stalled Spike A',
      'Peak Prior Dropper',
      'Blocked By Attrs',
      'Flat Dropper',
      'Flat Riser A',
      'Flat Riser B',
    ],
  );

  const peakEntry = diff.entries.find((e) => e.uid === 7001)!;
  assert.equal(peakEntry.peakPriorValue, 26_000_000);
  assert.equal(peakEntry.peakPriorDate, '2026-11-15');
  assert.equal(peakEntry.drawdownPct, 19);

  const blockedEntry = diff.entries.find((e) => e.uid === 7003)!;
  assert.equal(blockedEntry.hasStalledGrowthSpike, false);
  assert.equal(blockedEntry.attributeSumDelta, 3);
  assert.deepEqual(blockedEntry.signalLabels, ['Flat-Star Value Rise']);

  const flatDropEntry = diff.entries.find((e) => e.uid === 7004)!;
  assert.deepEqual(flatDropEntry.signalLabels, ['Flat-Star Value Drop']);

  // Unparseable dates yield daysElapsed: null
  const badDateDiff = buildSnapshotPairSellHighDiff({
    fromSnapshot: { ...(fromSnap as SaveHistoryPoint), inGameDate: 'bad-from' },
    toSnapshot: { ...(toSnap as SaveHistoryPoint), inGameDate: 'bad-to' },
  });
  assert.equal(badDateDiff.daysElapsed, null);
});

test('R614: evaluateSellHighTiming excludes incoming loanees from candidates and peer medians, and ignores unencoded zero fields', () => {
  const borrowedStar = makePlayer({
    id: 'loan-star',
    uid: 8001,
    name: 'Borrowed Star',
    age: 30,
    ability: 4.5,
    potential: 4.5,
    contractExpiryMonths: 4,
    marketValue: 90_000_000,
    marketValueState: 'ok',
    onLoan: true,
  });
  const unratedZeroMonthsFuture = makePlayer({
    id: 'unrated-future',
    uid: 8002,
    name: 'Unrated ZeroMonths Future',
    age: 22,
    ability: 0,
    potential: 0,
    potentialUncertain: false,
    contractExpiryMonths: 0,
    expires: '30/06/2030',
    marketValue: 5_000_000,
    marketValueState: 'ok',
    attributes: { pace: 0, finishing: 0 },
  });
  const unratedZeroMonthsUnknown = makePlayer({
    id: 'unrated-unknown',
    uid: 8003,
    name: 'Unrated ZeroMonths Unknown',
    age: 22,
    ability: 0,
    potential: 0,
    potentialUncertain: false,
    contractExpiryMonths: 0,
    expires: '--',
    marketValue: 5_000_000,
    marketValueState: 'ok',
    attributes: { pace: 0, finishing: 0 },
  });
  const zeroMonthsExpiringSoon = makePlayer({
    id: 'zero-expiring',
    uid: 8004,
    name: 'ZeroMonths Expiring Soon',
    age: 23,
    ability: 0,
    potential: 0,
    potentialUncertain: false,
    contractExpiryMonths: 0,
    expires: '30/06/2027',
    marketValue: 10_000_000,
    marketValueState: 'ok',
  });
  const peerMid = makePlayer({
    id: 'peer-mid',
    uid: 8005,
    name: 'Permanent Mid',
    age: 23,
    ability: 3.0,
    potential: 4.5,
    contractExpiryMonths: 30,
    marketValue: 10_000_000,
    marketValueState: 'ok',
  });
  const peerSeniorOvervalued = makePlayer({
    id: 'peer-over',
    uid: 8006,
    name: 'Permanent Senior',
    age: 26,
    ability: 3.0,
    potential: 4.5,
    contractExpiryMonths: 30,
    marketValue: 14_000_000,
    marketValueState: 'ok',
  });

  // Prior snapshot has:
  // - borrowedStar flagged onLoan: true (must be ignored)
  // - unratedZeroMonthsFuture with value 3M -> 5M (+67%) over 240d, but 0 stars & 0 attributes (must NOT fire stalled_growth_rising_value)
  const archive: ProgressionSnapshot[] = [
    {
      saveDate: '2026-07-01',
      clubName: 'Test FC',
      capturedAt: '2026-07-01T00:00:00Z',
      players: {
        8001: {
          uid: 8001,
          name: 'Borrowed Star',
          position: 'ST',
          age: 29,
          abilityStars: 4.5,
          potentialStars: 4.5,
          onLoan: true,
          transferValue: 120_000_000,
          transferValueState: 'ok',
          attributes: { finishing: 16 },
        },
        8002: {
          uid: 8002,
          name: 'Unrated ZeroMonths Future',
          position: 'ST',
          age: 21,
          transferValue: 3_000_000,
          transferValueState: 'ok',
          attributes: { pace: 0, finishing: 0 },
        },
      },
    },
  ];

  const report = evaluateSellHighTiming({
    players: [
      borrowedStar,
      unratedZeroMonthsFuture,
      unratedZeroMonthsUnknown,
      zeroMonthsExpiringSoon,
      peerMid,
      peerSeniorOvervalued,
    ],
    saveDate: '2027-03-01',
    progressionArchive: archive,
    clubName: 'Test FC',
  });

  // 5 permanent players: [5M, 5M, 10M, 10M, 14M] -> median = 10M (borrowed 90M excluded!)
  assert.equal(report.eligiblePeerCount, 5);
  assert.equal(report.clubPeerMedian, 10_000_000);
  assert.equal(
    report.candidates.some((c) => c.player.id === 'loan-star'),
    false,
  );
  assert.equal(
    report.multiSaveCandidates.some((c) => c.player.id === 'loan-star'),
    false,
  );

  // Unrated zero-month players with future or '--' expires must trigger zero signals
  assert.equal(
    report.candidates.some((c) => c.player.id === 'unrated-future'),
    false,
  );
  assert.equal(
    report.candidates.some((c) => c.player.id === 'unrated-unknown'),
    false,
  );

  // Zero-month player with real near-term expiry (30/06/2027 vs 2027-03-01 = 4m) triggers only expiring_contract, NOT at_ceiling
  const expiringCand = report.candidates.find((c) => c.player.id === 'zero-expiring');
  assert.ok(expiringCand);
  assert.equal(expiringCand.contractMonthsLeft, 4);
  assert.deepEqual(
    expiringCand.signals.map((s) => s.id),
    ['expiring_contract'],
  );

  // Permanent senior valued at 14M (1.4x of 10M median) triggers overvalued_vs_peers because borrowed 90M didn't skew median
  const overvaluedCand = report.candidates.find((c) => c.player.id === 'peer-over');
  assert.ok(overvaluedCand);
  assert.deepEqual(
    overvaluedCand.signals.map((s) => s.id),
    ['overvalued_vs_peers'],
  );
});

test('R614: buildSnapshotPairSellHighDiff excludes persisted onLoan players and requires verified growth before firing stalled spikes', () => {
  const fromSnap = createSaveHistoryPoint({
    saveName: 'aug.fm',
    inGameDate: '2026-08-01',
    clubName: 'Test FC',
    players: [
      makePlayer({
        uid: 8101,
        name: 'Borrowed Loanee',
        onLoan: true,
        ability: 4.0,
        marketValue: 30_000_000,
      }),
      makePlayer({
        uid: 8102,
        name: 'Unverified Growth Player',
        ability: 0,
        potential: 0,
        marketValue: 5_000_000,
      }),
      makePlayer({
        uid: 8103,
        name: 'Attr-Verified Stalled Player',
        ability: 0,
        potential: 0,
        marketValue: 5_000_000,
      }),
    ],
  });

  const toSnap = createSaveHistoryPoint({
    saveName: 'mar.fm',
    inGameDate: '2027-03-01',
    clubName: 'Test FC',
    players: [
      makePlayer({
        uid: 8101,
        name: 'Borrowed Loanee',
        onLoan: true,
        ability: 4.0,
        marketValue: 20_000_000, // 33% drawdown, must be excluded because onLoan
      }),
      makePlayer({
        uid: 8102,
        name: 'Unverified Growth Player',
        ability: 0,
        potential: 0,
        marketValue: 8_000_000, // +60% over 212d, but 0 stars & 0/missing valid attrs -> no stalled spike
      }),
      makePlayer({
        uid: 8103,
        name: 'Attr-Verified Stalled Player',
        ability: 0,
        potential: 0,
        marketValue: 8_000_000, // +60% over 212d with flat valid attributes -> stalled spike fires
      }),
    ],
  });

  // CompactPlayerSnapshot persists onLoan for borrowed players and omits it for permanent players
  assert.equal(fromSnap.players.find((p) => p.uid === 8101)?.onLoan, true);
  assert.equal('onLoan' in (fromSnap.players.find((p) => p.uid === 8102) ?? {}), false);

  const progressionArchive: ProgressionSnapshot[] = [
    {
      saveDate: '2026-08-01',
      clubName: 'Test FC',
      capturedAt: '2026-08-01T00:00:00Z',
      players: {
        8102: {
          uid: 8102,
          name: 'Unverified Growth Player',
          position: 'ST',
          age: 24,
          attributes: { pace: 0, finishing: 0 },
        },
        8103: {
          uid: 8103,
          name: 'Attr-Verified Stalled Player',
          position: 'ST',
          age: 24,
          attributes: { pace: 14, finishing: 14 },
        },
      },
    },
    {
      saveDate: '2027-03-01',
      clubName: 'Test FC',
      capturedAt: '2027-03-01T00:00:00Z',
      players: {
        8102: {
          uid: 8102,
          name: 'Unverified Growth Player',
          position: 'ST',
          age: 25,
          attributes: { pace: 0, finishing: 0 },
        },
        8103: {
          uid: 8103,
          name: 'Attr-Verified Stalled Player',
          position: 'ST',
          age: 25,
          attributes: { pace: 14, finishing: 14 },
        },
      },
    },
  ];

  const diff = buildSnapshotPairSellHighDiff({
    fromSnapshot: fromSnap,
    toSnapshot: toSnap,
    progressionArchive,
  });

  assert.equal(
    diff.entries.some((e) => e.uid === 8101),
    false,
  );
  assert.equal(
    diff.entries.some((e) => e.uid === 8102),
    false,
  );
  const verified = diff.entries.find((e) => e.uid === 8103);
  assert.ok(verified);
  assert.equal(verified.hasStalledGrowthSpike, true);
  assert.equal(verified.attributeSumDelta, 0);
});
