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
