import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { PlayerRecord } from '../types/fm27';
import type { RecruitmentTarget } from '../types/fmSave';
import {
  buildHeadToHeadAnalystPrompt,
  buildHeadToHeadComparison,
  resolveCompareTrayComparable,
} from './headToHeadComparison';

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
    const wageEdge = model.edges.find(
      (e) => e.category === 'Wage Efficiency' && e.winner === 'left',
    );
    assert.ok(wageEdge);
    assert.doesNotMatch(wageEdge.detail, /per week/i);
    assert.match(wageEdge.detail, /\/wk less\b/);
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
    assert.equal(model.right.wagePw, 1200);
    assert.ok(model.left.bestIpFit !== null && model.right.bestIpFit !== null);
    assert.ok(model.left.bestIpFit < model.right.bestIpFit);
  });

  it('R587: resolveCompareTrayComparable matches by UID, falls back to case-insensitive name, and keeps unmatched targets', () => {
    const squadPlayerUid = makeSquadPlayer({
      id: 'sq-1',
      uid: 4444,
      name: 'UID Matched Mid',
    });
    const squadPlayerName = makeSquadPlayer({
      id: 'sq-2',
      uid: 5555,
      name: 'Name Matched Wing',
    });
    const auditPlayers = [squadPlayerUid, squadPlayerName];

    const uidEntry: RecruitmentTarget = {
      uid: 4444,
      name: 'Different Display Name',
      age: 24,
      nationality: 'ENG',
      primaryPosition: 'MC',
      isFreeAgent: false,
      contractExpiryMonths: 18,
      demandedWageEur: 1000,
      attributes: {},
    };
    assert.equal(resolveCompareTrayComparable(uidEntry, auditPlayers), squadPlayerUid);

    const nameFallbackEntry: RecruitmentTarget = {
      ...uidEntry,
      uid: 0,
      name: 'name matched wing',
    };
    assert.equal(resolveCompareTrayComparable(nameFallbackEntry, auditPlayers), squadPlayerName);

    const unmatchedEntry: RecruitmentTarget = {
      ...uidEntry,
      uid: 9999,
      name: 'External Shortlist Target',
    };
    assert.equal(resolveCompareTrayComparable(unmatchedEntry, auditPlayers), unmatchedEntry);
  });

  it('R587: handles readPressuresPer90 fallback math, single-sided minutes gating, level role-fit, and right-side/tied verdicts', () => {
    // Fallback pressuresPer90 from pressuresAttempted * 90 / minutes, plus null when missing
    const leftFallback = makeSquadPlayer({
      id: 'p-fb-l',
      name: 'Left Fallback',
      minutes: 900,
      pressuresPer90: undefined,
      pressuresAttempted: 120, // 12.0 per 90
      xGPer90: 0.1,
      xAPer90: 0.1,
      prPassesPer90: 3.0,
      intPer90: 1.0,
      rating: 6.8,
      age: 28,
      wagePw: 1200,
    });
    const rightStronger = makeSquadPlayer({
      id: 'p-fb-r',
      name: 'Right Stronger',
      minutes: 900,
      pressuresPer90: undefined,
      pressuresAttempted: 180, // 18.0 per 90
      xGPer90: 0.35,
      xAPer90: 0.25,
      prPassesPer90: 7.5,
      intPer90: 2.8,
      rating: 7.45,
      age: 22,
      wagePw: 600,
    });

    const rightWinModel = buildHeadToHeadComparison(leftFallback, rightStronger);
    const pressRow = rightWinModel.outputRows.find((r) => r.key === 'pressuresPer90');
    assert.ok(pressRow);
    assert.equal(pressRow.leftValue, 12);
    assert.equal(pressRow.rightValue, 18);
    assert.equal(pressRow.edge, 'right');
    assert.ok(
      rightWinModel.edges.some((e) => e.category === 'Tactical Role Fit' && e.winner === 'even'),
    );
    assert.ok(
      rightWinModel.edges.some((e) => e.category === 'Attacking Output' && e.winner === 'right'),
    );
    assert.ok(
      rightWinModel.edges.some((e) => e.category === 'Pressing Volume' && e.winner === 'right'),
    );
    assert.ok(
      rightWinModel.edges.some((e) => e.category === 'Wage Efficiency' && e.winner === 'right'),
    );
    assert.match(rightWinModel.verdict, /Right Stronger edges this matchup/);

    // Single-sided minutes gating: left has >= 90 mins, right has < 90 mins, and no pressures data
    const leftActive = makeSquadPlayer({
      id: 'p-min-l',
      name: 'Active Starter',
      minutes: 450,
      pressuresPer90: undefined,
      pressuresAttempted: undefined,
      rating: 0,
    });
    const rightLowMins = makeSquadPlayer({
      id: 'p-min-r',
      name: 'Low Mins Sub',
      minutes: 45,
      pressuresPer90: 20,
      rating: 7.5,
    });
    const singleSided = buildHeadToHeadComparison(leftActive, rightLowMins);
    assert.equal(singleSided.hasPer90Comparison, false);
    const xgRow = singleSided.outputRows.find((r) => r.key === 'xGPer90');
    assert.ok(xgRow);
    assert.equal(xgRow.rightValue, null);
    assert.equal(xgRow.rightFormatted, '--');
    assert.equal(xgRow.rightBarPct, 0);
    assert.equal(
      singleSided.outputRows.some((r) => r.key === 'pressuresPer90'),
      false,
    );

    // Tied verdict + Age & Headroom left winner when wages are identical
    const twinA = makeSquadPlayer({
      id: 'twin-a',
      name: 'Twin A',
      age: 22,
      wagePw: 800,
      xGPer90: 0.2,
      xAPer90: 0.2,
      prPassesPer90: 5.0,
      intPer90: 1.5,
      pressuresPer90: 15.0,
      rating: 7.1,
    });
    const twinB = makeSquadPlayer({
      id: 'twin-b',
      name: 'Twin B',
      age: 26,
      wagePw: 800,
      xGPer90: 0.3,
      xAPer90: 0.2,
      prPassesPer90: 5.0,
      intPer90: 1.5,
      pressuresPer90: 15.0,
      rating: 7.1,
    });
    const tiedModel = buildHeadToHeadComparison(twinA, twinB);
    assert.ok(tiedModel.edges.some((e) => e.category === 'Age & Headroom' && e.winner === 'left'));
    assert.match(tiedModel.verdict, /Twin A and Twin B are closely matched/);
  });

  it('R587: handles goalkeeper missing-minutes savesPer90, Shot Stopping left winner, and prompt missing-field fallbacks', () => {
    const gkLeft = makeSquadPlayer({
      id: 'gk-l',
      name: 'Keeper Left',
      position: 'GK',
      minutes: 900,
      rating: 7.2,
      savesTotal: undefined,
      xGPrevented: 2.1,
      ability: 0,
    });
    const gkRight = makeSquadPlayer({
      id: 'gk-r',
      name: 'Keeper Right',
      position: 'GK',
      minutes: 900,
      rating: 7.0,
      savesTotal: 27,
      xGPrevented: -0.4,
    });
    const gkModel = buildHeadToHeadComparison(gkLeft, gkRight);
    assert.equal(gkModel.isGoalkeeperMatchup, true);
    assert.equal(gkModel.left.starsLabel, '--');
    const savesRow = gkModel.outputRows.find((r) => r.key === 'savesPer90');
    assert.ok(savesRow);
    assert.equal(savesRow.leftValue, null);
    assert.equal(savesRow.rightValue, 2.7);
    assert.ok(gkModel.edges.some((e) => e.category === 'Shot Stopping' && e.winner === 'left'));

    // Single-sided GK minutes gating
    const gkBench = makeSquadPlayer({
      id: 'gk-bench',
      name: 'Bench GK',
      position: 'GK',
      minutes: 0,
      savesTotal: 10,
      xGPrevented: 0.5,
      rating: 0,
    });
    const gkSingle = buildHeadToHeadComparison(gkBench, gkRight);
    assert.equal(gkSingle.hasPer90Comparison, false);
    const benchSaves = gkSingle.outputRows.find((r) => r.key === 'savesPer90');
    assert.ok(benchSaves);
    assert.equal(benchSaves.leftValue, null);
    assert.equal(benchSaves.rightValue, 2.7);

    // Prompt formatting with missing optional fields and empty edges
    const emptyTargetA: RecruitmentTarget = {
      uid: 3001,
      name: 'Blank Target A',
      age: Number.NaN,
      nationality: 'ENG',
      primaryPosition: 'MC',
      isFreeAgent: true,
      contractExpiryMonths: 0,
      demandedWageEur: 0,
      attributes: {},
    };
    const emptyTargetB: RecruitmentTarget = {
      ...emptyTargetA,
      uid: 3002,
      name: 'Blank Target B',
    };
    const emptyModel = buildHeadToHeadComparison(emptyTargetA, emptyTargetB);
    assert.equal(emptyModel.edges.length, 0);
    const prompt = buildHeadToHeadAnalystPrompt(emptyModel);
    assert.match(prompt, /Blank Target A \(MC, age --, --, best IP -- --% \/ OOP -- --%\)/);
    assert.match(prompt, /Blank Target B \(MC, age --, --, best IP -- --% \/ OOP -- --%\)/);
    assert.doesNotMatch(prompt, /Key edges:/);

    // Reverse single-sided outfield minutes (left < 90, right >= 90), NaN minutes, and left/right role fit edges
    const lowLeft = makeSquadPlayer({
      id: 'rev-l',
      name: 'Low Left',
      minutes: Number.NaN,
      rating: null,
      xGPer90: Number.NaN,
      xAPer90: Number.NaN,
      prPassesPer90: Number.NaN,
      intPer90: Number.NaN,
      pressuresPer90: -1,
      pressuresAttempted: 50,
      attributes: {
        pace: 8,
        acceleration: 8,
        stamina: 8,
        jumpingReach: 8,
        determination: 8,
        passing: 8,
        finishing: 8,
        tackling: 8,
        firstTouch: 8,
        decisions: 8,
        workRate: 8,
        offTheBall: 8,
      },
    });
    const highRight = makeSquadPlayer({
      id: 'rev-r',
      name: 'High Right',
      minutes: 900,
      attributes: {
        pace: 17,
        acceleration: 17,
        stamina: 17,
        jumpingReach: 14,
        determination: 17,
        passing: 17,
        finishing: 14,
        tackling: 16,
        firstTouch: 17,
        decisions: 17,
        workRate: 17,
        offTheBall: 16,
      },
    });
    const revModel = buildHeadToHeadComparison(lowLeft, highRight);
    assert.equal(revModel.left.minutes, 0);
    assert.equal(revModel.hasPer90Comparison, false);
    assert.ok(
      revModel.edges.some((e) => e.category === 'Tactical Role Fit' && e.winner === 'right'),
    );

    // Swap sides to cover Tactical Role Fit left winner and shortlist-left vs squad-right mode
    const leftFitModel = buildHeadToHeadComparison(highRight, lowLeft);
    assert.ok(
      leftFitModel.edges.some((e) => e.category === 'Tactical Role Fit' && e.winner === 'left'),
    );
    const shortlistLeftModel = buildHeadToHeadComparison(emptyTargetA, highRight);
    assert.equal(shortlistLeftModel.mode, 'squad_vs_shortlist');
  });
});
