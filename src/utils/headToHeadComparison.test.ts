import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { PlayerRecord } from '../types/fm27';
import type { RecruitmentTarget } from '../types/fmSave';
import { buildHeadToHeadAnalystPrompt, buildHeadToHeadComparison } from './headToHeadComparison';

function makeSquadPlayer(
  overrides: Partial<PlayerRecord> & { id: string; name: string },
): PlayerRecord {
  return {
    number: 8,
    position: 'MC',
    apps: '12 (0)',
    minutes: 1080,
    rating: 7.15,
    goals: 3,
    xG: 2.8,
    xGPer90: 0.23,
    assists: 4,
    xA: 3.6,
    xAPer90: 0.3,
    drbPer90: 1.5,
    prPassesPer90: 6.2,
    hdrPct: 52,
    intPer90: 2.1,
    tckPct: 78,
    personality: 'Professional',
    age: 23,
    ability: 3.5,
    potential: 4.5,
    expires: '2028',
    nation: 'BEL',
    wagePw: 650,
    status: 'Starter',
    pressuresAttempted: 204,
    pressuresCompleted: 72,
    pressuresPer90: 17.0,
    pressureSuccessPct: 35,
    attributes: {
      pace: 13,
      acceleration: 13,
      stamina: 15,
      jumpingReach: 11,
      determination: 14,
      passing: 14,
      finishing: 11,
      tackling: 13,
      firstTouch: 14,
      decisions: 14,
      workRate: 15,
      offTheBall: 13,
    },
    ipRole: 'CM',
    oopRole: 'CM',
    notes: '',
    ...overrides,
  };
}

describe('headToHeadComparison (R117)', () => {
  it('compares two squad players across role profiles, per-90 output, edges, and Analyst prompt', () => {
    const a = makeSquadPlayer({
      id: 'p1',
      name: 'Midfielder A',
      age: 22,
      wagePw: 550,
      xGPer90: 0.28,
      xAPer90: 0.34,
      pressuresPer90: 18.2,
      rating: 7.32,
    });
    const b = makeSquadPlayer({
      id: 'p2',
      name: 'Midfielder B',
      age: 28,
      wagePw: 1100,
      xGPer90: 0.12,
      xAPer90: 0.16,
      pressuresPer90: 13.0,
      rating: 6.95,
    });

    const model = buildHeadToHeadComparison(a, b);
    assert.equal(model.mode, 'squad_vs_squad');
    assert.equal(model.hasPer90Comparison, true);
    assert.ok(model.outputRows.length >= 5);
    assert.ok(model.edges.some((e) => e.category === 'Attacking Output' && e.winner === 'left'));
    assert.ok(model.edges.some((e) => e.category === 'Pressing Volume' && e.winner === 'left'));
    assert.ok(model.edges.some((e) => e.category === 'Wage Efficiency' && e.winner === 'left'));
    assert.match(model.verdict, /Midfielder A edges this matchup/);

    const prompt = buildHeadToHeadAnalystPrompt(model);
    assert.ok(prompt.includes('Midfielder A'));
    assert.ok(prompt.includes('Midfielder B'));
    assert.ok(!/\bCA\b|\bPA\b/.test(prompt));
  });

  it('compares a squad starter against a shortlist target without inventing per-90 stats or £0 wages', () => {
    const starter = makeSquadPlayer({
      id: 'p1',
      name: 'Current Starter',
      position: 'DC',
      age: 29,
      wagePw: 900,
    });
    const target: RecruitmentTarget = {
      uid: 9999,
      name: 'Shortlist Target',
      age: 21,
      nationality: 'BEL',
      currentClub: 'Rival FC',
      primaryPosition: 'DC',
      currentWagePw: 0,
      isFreeAgent: false,
      contractExpiryMonths: 12,
      expires: '2027-06-30',
      demandedWageEur: 0,
      attributes: {
        pace: 14,
        acceleration: 14,
        stamina: 14,
        jumpingReach: 15,
        determination: 15,
        passing: 13,
        finishing: 8,
        tackling: 15,
        firstTouch: 13,
        decisions: 14,
        workRate: 14,
        offTheBall: 11,
      },
    };

    const model = buildHeadToHeadComparison(starter, target);
    assert.equal(model.mode, 'squad_vs_shortlist');
    assert.equal(model.hasPer90Comparison, false);
    assert.equal(model.outputRows.length, 0);
    assert.equal(model.right.wagePw, null);
    assert.equal(model.right.wageLabel, '--');
    assert.ok(model.edges.some((e) => e.category === 'Age & Headroom' && e.winner === 'right'));
  });

  it('applies RecruitmentTarget key* fallbacks to dual-phase role fit instead of defaulting to 10', () => {
    const baselineTarget: RecruitmentTarget = {
      uid: 1001,
      name: 'Baseline Target',
      age: 22,
      nationality: 'BEL',
      primaryPosition: 'MC',
      isFreeAgent: true,
      contractExpiryMonths: 0,
      demandedWageEur: 400,
      attributes: {},
    };
    const keyAttrTarget: RecruitmentTarget = {
      ...baselineTarget,
      uid: 1002,
      name: 'Key Attr Target',
      attributes: {
        keyPace: 18,
        keyVision: 18,
        keyDecision: 18,
        keyStamina: 18,
      },
    };

    const model = buildHeadToHeadComparison(keyAttrTarget, baselineTarget);
    assert.equal(model.mode, 'shortlist_vs_shortlist');
    assert.ok(model.left.bestIpFit !== null && model.left.bestIpFit > 70);
    assert.ok(model.left.bestOopFit !== null && model.left.bestOopFit > 70);
    assert.equal(model.right.bestIpFit, null);
    assert.equal(model.right.bestOopFit, null);
  });

  it('R403: scales negative vs positive goalkeeper xGPrevented bars monotonically without inverting bars', () => {
    const negGk = makeSquadPlayer({
      id: 'gk-neg',
      name: 'Negative GK',
      position: 'GK',
      xGPrevented: -2.5,
      savesTotal: 30,
      minutes: 900,
    });
    const posGk = makeSquadPlayer({
      id: 'gk-pos',
      name: 'Positive GK',
      position: 'GK',
      xGPrevented: 1.0,
      savesTotal: 32,
      minutes: 900,
    });

    const model = buildHeadToHeadComparison(negGk, posGk);
    assert.equal(model.isGoalkeeperMatchup, true);
    const xgpRow = model.outputRows.find((r) => r.key === 'xGPrevented');
    assert.ok(xgpRow);
    assert.equal(xgpRow.edge, 'right');
    assert.ok(
      xgpRow.rightBarPct > xgpRow.leftBarPct,
      `Expected +1.00 GK bar (${xgpRow.rightBarPct}) > -2.50 GK bar (${xgpRow.leftBarPct})`,
    );
    assert.ok(xgpRow.leftBarPct < 100);
    assert.equal(xgpRow.rightBarPct, 100);

    // Two negative GKs: less-negative GK gets wider bar, neither reaches 100%
    const lessNegGk = makeSquadPlayer({
      id: 'gk-less-neg',
      name: 'Less Negative GK',
      position: 'GK',
      xGPrevented: -0.5,
      savesTotal: 30,
      minutes: 900,
    });
    const bothNeg = buildHeadToHeadComparison(negGk, lessNegGk);
    const bothNegRow = bothNeg.outputRows.find((r) => r.key === 'xGPrevented');
    assert.ok(bothNegRow);
    assert.equal(bothNegRow.edge, 'right');
    assert.ok(bothNegRow.rightBarPct > bothNegRow.leftBarPct);
    assert.ok(bothNegRow.rightBarPct < 100);
    assert.ok(bothNegRow.leftBarPct < 100);
  });

  it('keeps explicit standard attributes ahead of key* fallbacks and treats invalid wages/ages as missing', () => {
    const explicitLow: RecruitmentTarget = {
      uid: 2001,
      name: 'Explicit Low',
      age: Number.NaN,
      nationality: 'BEL',
      primaryPosition: '  ',
      currentWagePw: Number.POSITIVE_INFINITY,
      isFreeAgent: false,
      contractExpiryMonths: 12,
      demandedWageEur: -50,
      attributes: {
        pace: 6,
        vision: 6,
        decisions: 6,
        stamina: 6,
        keyPace: 19,
        keyVision: 19,
        keyDecision: 19,
        keyStamina: 19,
      },
    };
    const fallbackHigh: RecruitmentTarget = {
      uid: 2002,
      name: 'Fallback High',
      age: 23,
      nationality: 'BEL',
      primaryPosition: 'MC',
      currentWagePw: 750,
      isFreeAgent: false,
      contractExpiryMonths: 12,
      demandedWageEur: 1200,
      attributes: {
        keyPace: 19,
        keyVision: 19,
        keyDecision: 19,
        keyStamina: 19,
      },
    };

    const model = buildHeadToHeadComparison(explicitLow, fallbackHigh);
    assert.equal(model.left.position, '--');
    assert.equal(model.left.age, null);
    assert.equal(model.left.wagePw, null);
    assert.equal(model.left.wageLabel, '--');
    assert.equal(model.right.wagePw, 750);
    assert.ok(model.left.bestIpFit !== null && model.right.bestIpFit !== null);
    assert.ok(model.left.bestIpFit < model.right.bestIpFit);
  });
});
