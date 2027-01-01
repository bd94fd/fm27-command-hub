import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { PlayerRecord } from '../types/fm27';
import type { DivisionBenchmarks } from '../types/fmSave';
import {
  buildPlayerOutputPizzaModel,
  classifyOutputPositionGroup,
  MIN_OUTPUT_PIZZA_MINUTES,
} from './playerOutputPizza';

function makePlayer(overrides: Partial<PlayerRecord> & { id: string; name: string }): PlayerRecord {
  return {
    number: 10,
    position: 'MC',
    apps: '10 (0)',
    minutes: 900,
    rating: 7.0,
    goals: 2,
    xG: 2.0,
    xGPer90: 0.2,
    assists: 2,
    xA: 2.0,
    xAPer90: 0.2,
    drbPer90: 1.2,
    prPassesPer90: 4.5,
    hdrPct: 50,
    intPer90: 1.5,
    tckPct: 70,
    personality: 'Balanced',
    age: 24,
    ability: 3.5,
    potential: 4.0,
    expires: '2028',
    nation: 'BEL',
    wagePw: 500,
    status: 'Starter',
    pressuresAttempted: 140,
    pressuresCompleted: 42,
    pressuresPer90: 14.0,
    pressureSuccessPct: 30,
    attributes: {
      pace: 12,
      acceleration: 12,
      stamina: 13,
      jumpingReach: 10,
      determination: 13,
      passing: 13,
      finishing: 11,
      tackling: 11,
      firstTouch: 13,
      decisions: 12,
      workRate: 13,
      offTheBall: 12,
    },
    ipRole: 'CM',
    oopRole: 'CM',
    notes: '',
    ...overrides,
  };
}

describe('playerOutputPizza (R115)', () => {
  it('classifies primary FM27 positions into GK / DEF / MID / FWD groups', () => {
    assert.equal(classifyOutputPositionGroup('GK'), 'GK');
    assert.equal(classifyOutputPositionGroup('DC / DM'), 'DEF');
    assert.equal(classifyOutputPositionGroup('WBL'), 'DEF');
    assert.equal(classifyOutputPositionGroup('DM / MC'), 'MID');
    assert.equal(classifyOutputPositionGroup('ST (C)'), 'FWD');
    assert.equal(classifyOutputPositionGroup('AMR / AML'), 'FWD');
  });

  it('computes 0-100 outfield percentiles grouped by Attacking, Possession, and Pressing & Defending', () => {
    const leader = makePlayer({
      id: 'p1',
      name: 'Top Striker',
      position: 'ST',
      minutes: 900,
      goals: 9,
      xGPer90: 0.72,
      xAPer90: 0.25,
      prPassesPer90: 3.1,
      drbPer90: 2.4,
      rating: 7.45,
      pressuresPer90: 18.5,
      pressureSuccessPct: 38,
      intPer90: 0.6,
      tckPct: 60,
    });
    const mid = makePlayer({
      id: 'p2',
      name: 'Midfielder',
      position: 'MC',
      minutes: 900,
      goals: 2,
      xGPer90: 0.18,
      xAPer90: 0.3,
      prPassesPer90: 7.4,
      drbPer90: 1.5,
      rating: 7.12,
      pressuresPer90: 15.0,
      pressureSuccessPct: 33,
      intPer90: 2.2,
      tckPct: 76,
    });
    const defender = makePlayer({
      id: 'p3',
      name: 'Centre Back',
      position: 'DC',
      minutes: 900,
      goals: 0,
      xGPer90: 0.05,
      xAPer90: 0.02,
      prPassesPer90: 4.0,
      drbPer90: 0.3,
      rating: 6.95,
      pressuresPer90: 8.2,
      pressureSuccessPct: 26,
      intPer90: 3.4,
      tckPct: 84,
    });

    const model = buildPlayerOutputPizzaModel(leader, [leader, mid, defender], null, 'squad');
    assert.equal(model.hasEnoughMinutes, true);
    assert.equal(model.isGoalkeeper, false);
    assert.equal(model.cohortSize, 3);
    assert.equal(model.slices.length, 10);

    const xgSlice = model.slices.find((s) => s.key === 'xGPer90');
    assert.equal(xgSlice?.domain, 'Attacking');
    assert.equal(xgSlice?.percentile, 100);
    assert.equal(xgSlice?.formattedValue, '0.72');

    const intSlice = model.slices.find((s) => s.key === 'intPer90');
    assert.equal(intSlice?.domain, 'Pressing & Defending');
    assert.equal(intSlice?.percentile, 0);

    const pressSlice = model.slices.find((s) => s.key === 'pressuresPer90');
    assert.equal(pressSlice?.percentile, 100);
    assert.equal(model.standouts.length, 3);
    assert.match(model.verdict, /100th pct/);
  });

  it('enforces the minimum minutes guard without inventing percentiles', () => {
    const cameo = makePlayer({ id: 'p1', name: 'Youth Sub', minutes: 45, goals: 1 });
    const regular = makePlayer({ id: 'p2', name: 'Starter', minutes: 900 });
    const model = buildPlayerOutputPizzaModel(cameo, [cameo, regular]);

    assert.equal(model.hasEnoughMinutes, false);
    assert.equal(model.minMinutesRequired, MIN_OUTPUT_PIZZA_MINUTES);
    assert.ok(model.slices.every((s) => s.percentile === null && s.formattedValue === '--'));
    assert.match(model.verdict, /needs at least 90m/i);
  });

  it('falls back transparently from position_group to squad when fewer than 3 teammates match', () => {
    const fwd1 = makePlayer({ id: 'f1', name: 'Striker 1', position: 'ST', minutes: 900 });
    const fwd2 = makePlayer({ id: 'f2', name: 'Striker 2', position: 'ST', minutes: 600 });
    const mid1 = makePlayer({ id: 'm1', name: 'Mid 1', position: 'MC', minutes: 900 });

    const model = buildPlayerOutputPizzaModel(fwd1, [fwd1, fwd2, mid1], null, 'position_group');
    assert.equal(model.requestedBaseline, 'position_group');
    assert.equal(model.baselineUsed, 'squad');
    assert.ok(model.baselineFallbackReason?.includes('Only 2 FWD teammates'));
    assert.equal(model.cohortSize, 3);
  });

  it('supports goalkeeper slices and surfaces honest division context when present', () => {
    const gk1 = makePlayer({
      id: 'g1',
      name: 'First Choice GK',
      position: 'GK',
      minutes: 900,
      xGPrevented: 2.5,
      savesTotal: 32,
      rating: 7.22,
      prPassesPer90: 2.8,
    });
    const gk2 = makePlayer({
      id: 'g2',
      name: 'Backup GK',
      position: 'GK',
      minutes: 270,
      xGPrevented: -0.3,
      savesTotal: 6,
      rating: 6.75,
      prPassesPer90: 1.5,
    });
    const benchmarks: DivisionBenchmarks = {
      competitionName: 'Belgian 1st Division',
      scope: 'division',
      clubCount: 16,
      byPositionGroup: {
        GK: { sampleSize: 20, medianWeeklyWage: 600, medianAttributes: {} },
        DEF: { sampleSize: 60, medianWeeklyWage: 600, medianAttributes: {} },
        MID: { sampleSize: 60, medianWeeklyWage: 600, medianAttributes: {} },
        FWD: { sampleSize: 40, medianWeeklyWage: 600, medianAttributes: {} },
      },
    };

    const model = buildPlayerOutputPizzaModel(gk1, [gk1, gk2], benchmarks, 'squad');
    assert.equal(model.isGoalkeeper, true);
    assert.equal(model.slices.length, 4);
    assert.equal(model.slices.find((s) => s.key === 'xGPreventedPer90')?.percentile, 100);
    assert.equal(model.slices.find((s) => s.key === 'xGPreventedPer90')?.formattedValue, '+0.25');
    assert.equal(
      model.divisionContextLabel,
      'Belgian 1st Division (16 clubs) · per-90 stats are club-scoped',
    );
  });

  it('R968: rejects -1 sentinel stats without skewing teammate cohortMedian while preserving 0 and signed xGPreventedPer90', () => {
    const healthyA = makePlayer({
      id: 'h1',
      name: 'Healthy A',
      position: 'MC',
      minutes: 900,
      goals: 0,
      xGPer90: 0.3,
      xAPer90: 0.0,
      prPassesPer90: 5.0,
      drbPer90: 1.0,
      rating: 7.1,
      pressuresPer90: 12.0,
      pressureSuccessPct: 30,
      intPer90: 2.0,
      tckPct: 70,
    });
    const healthyB = makePlayer({
      id: 'h2',
      name: 'Healthy B',
      position: 'MC',
      minutes: 900,
      goals: 4,
      xGPer90: 0.4,
      xAPer90: 0.2,
      prPassesPer90: 7.0,
      drbPer90: 2.0,
      rating: 7.3,
      pressuresPer90: 16.0,
      pressureSuccessPct: 40,
      intPer90: 3.0,
      tckPct: 80,
    });
    const sentinelOutfield = makePlayer({
      id: 's1',
      name: 'Sentinel Outfield',
      position: 'MC',
      minutes: 900,
      goals: -1,
      xGPer90: -1,
      xAPer90: -1,
      prPassesPer90: -1,
      drbPer90: -1,
      rating: -1,
      pressuresPer90: -1,
      pressuresAttempted: -1,
      pressureSuccessPct: -1,
      intPer90: -1,
      tckPct: -1,
    });

    const sentinelModel = buildPlayerOutputPizzaModel(
      sentinelOutfield,
      [sentinelOutfield, healthyA, healthyB],
      null,
      'squad',
    );
    assert.ok(
      sentinelModel.slices.every(
        (s) => s.rawValue === null && s.formattedValue === '--' && s.percentile === null,
      ),
    );

    const healthyModel = buildPlayerOutputPizzaModel(
      healthyA,
      [healthyA, healthyB, sentinelOutfield],
      null,
      'squad',
    );
    const xgSlice = healthyModel.slices.find((s) => s.key === 'xGPer90');
    assert.equal(xgSlice?.cohortMedian, 0.35);
    assert.equal(xgSlice?.cohortSampleSize, 2);
    // Zero values remain valid for non-negative metrics
    assert.equal(healthyModel.slices.find((s) => s.key === 'goalsPer90')?.rawValue, 0);
    assert.equal(healthyModel.slices.find((s) => s.key === 'xAPer90')?.rawValue, 0);

    // Goalkeeper: -1 savesTotal and -1 prPassesPer90 are rejected, while negative xGPrevented is preserved
    const gkNegativeXgp = makePlayer({
      id: 'gk-neg',
      name: 'Negative xGP GK',
      position: 'GK',
      minutes: 900,
      xGPrevented: -1.8,
      savesTotal: -1,
      rating: 6.8,
      prPassesPer90: -1,
    });
    const gkHealthy = makePlayer({
      id: 'gk-ok',
      name: 'Healthy GK',
      position: 'GK',
      minutes: 900,
      xGPrevented: 1.2,
      savesTotal: 25,
      rating: 7.2,
      prPassesPer90: 3.0,
    });
    const gkModel = buildPlayerOutputPizzaModel(
      gkNegativeXgp,
      [gkNegativeXgp, gkHealthy],
      null,
      'squad',
    );
    assert.equal(gkModel.slices.find((s) => s.key === 'xGPreventedPer90')?.rawValue, -0.18);
    assert.equal(gkModel.slices.find((s) => s.key === 'xGPreventedPer90')?.formattedValue, '-0.18');
    assert.equal(gkModel.slices.find((s) => s.key === 'savesPer90')?.rawValue, null);
    assert.equal(gkModel.slices.find((s) => s.key === 'savesPer90')?.formattedValue, '--');
    assert.equal(gkModel.slices.find((s) => s.key === 'prPassesPer90')?.rawValue, null);
    assert.equal(gkModel.slices.find((s) => s.key === 'prPassesPer90')?.formattedValue, '--');
  });
});
