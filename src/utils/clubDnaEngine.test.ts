import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CLUB_DNA_WEIGHTS,
  evaluatePlayerClubDna,
  evaluatePlayerClubDnaScore,
} from './clubDnaEngine.ts';
import { DivisionBenchmarks } from '../types/fmSave.ts';

test('evaluatePlayerClubDna classifies fast pressing winger as HIGH_PRESS_WINGER', () => {
  const res = evaluatePlayerClubDna('AMR', {
    pace: 16,
    acceleration: 16,
    stamina: 15,
    workRate: 15,
    dribbling: 14,
    offTheBall: 14,
    finishing: 10,
  });

  assert.equal(res.bestArchetypeId, 'HIGH_PRESS_WINGER');
  assert.ok(res.overallDnaScore !== null && res.overallDnaScore >= 70);
  assert.equal(res.keyAttrChips.length, 3);
});

test('evaluatePlayerClubDna applies division benchmark calibration bonus when player exceeds division median', () => {
  const mockBenchmarks: DivisionBenchmarks = {
    competitionName: 'Belgian National Division 1',
    scope: 'Division',
    clubCount: 18,
    byPositionGroup: {
      GK: {
        sampleSize: 20,
        medianWeeklyWage: 400,
        medianAttributes: { pace: 9, stamina: 10, passing: 10, tackling: 5, decisions: 11 },
      },
      DEF: {
        sampleSize: 80,
        medianWeeklyWage: 450,
        medianAttributes: { pace: 11, stamina: 11, passing: 10, tackling: 12, decisions: 11 },
      },
      MID: {
        sampleSize: 90,
        medianWeeklyWage: 500,
        medianAttributes: { pace: 11, stamina: 11, passing: 11, tackling: 11, decisions: 11 },
      },
      FWD: {
        sampleSize: 50,
        medianWeeklyWage: 550,
        medianAttributes: { pace: 12, stamina: 11, passing: 10, tackling: 7, decisions: 11 },
      },
    },
  };

  const withoutBench = evaluatePlayerClubDna(
    'MC',
    {
      pace: 15,
      stamina: 16,
      workRate: 16,
      decisions: 15,
      passing: 15,
      tackling: 14,
      positioning: 14,
    },
    DEFAULT_CLUB_DNA_WEIGHTS,
    null,
  );

  const withBench = evaluatePlayerClubDna(
    'MC',
    {
      pace: 15,
      stamina: 16,
      workRate: 16,
      decisions: 15,
      passing: 15,
      tackling: 14,
      positioning: 14,
    },
    DEFAULT_CLUB_DNA_WEIGHTS,
    mockBenchmarks,
  );

  assert.ok(withBench.divisionCalibrationBonus > 0);
  assert.ok(
    withBench.overallDnaScore !== null &&
      withoutBench.overallDnaScore !== null &&
      withBench.overallDnaScore > withoutBench.overallDnaScore,
  );
});

test('evaluatePlayerClubDna scores elite goalkeepers with GK pillars and GK division benchmarks despite weak outfield stats', () => {
  const eliteGkAttrs = {
    // Weak outfield attributes
    pace: 4,
    acceleration: 5,
    stamina: 6,
    workRate: 6,
    dribbling: 2,
    heading: 3,
    tackling: 2,
    // Elite goalkeeper attributes
    reflexes: 18,
    handling: 17,
    commandOfArea: 17,
    aerialReach: 18,
    oneOnOnes: 17,
    agility: 16,
    positioning: 17,
    decisions: 16,
    concentration: 17,
    anticipation: 16,
    communication: 16,
    kicking: 15,
    throwing: 15,
    passing: 14,
  };

  const gkBenchmarks: DivisionBenchmarks = {
    competitionName: 'Premier Division',
    scope: 'Division',
    clubCount: 18,
    byPositionGroup: {
      GK: {
        sampleSize: 24,
        medianWeeklyWage: 800,
        medianAttributes: {
          reflexes: 12,
          handling: 11,
          commandOfArea: 11,
          aerialReach: 12,
          positioning: 11,
          decisions: 11,
          // Deliberately high outfield medians that must NOT penalize a GK
          pace: 16,
          stamina: 16,
          tackling: 16,
        },
      },
      DEF: { sampleSize: 80, medianWeeklyWage: 700, medianAttributes: { pace: 12 } },
      MID: { sampleSize: 80, medianWeeklyWage: 750, medianAttributes: { passing: 12 } },
      FWD: { sampleSize: 60, medianWeeklyWage: 850, medianAttributes: { pace: 13 } },
    },
  };

  const noBench = evaluatePlayerClubDna('GK', eliteGkAttrs, DEFAULT_CLUB_DNA_WEIGHTS, null);
  assert.equal(noBench.bestArchetypeId, 'SWEEPER_KEEPER_WALL');
  assert.ok(
    noBench.pillarScores.physicalIntensity !== null && noBench.pillarScores.physicalIntensity >= 80,
  );
  assert.ok(
    noBench.pillarScores.technicalSecurity !== null && noBench.pillarScores.technicalSecurity >= 75,
  );
  assert.ok(
    noBench.pillarScores.tacticalDiscipline !== null &&
      noBench.pillarScores.tacticalDiscipline >= 80,
  );
  assert.ok(
    noBench.pillarScores.aerialDominance !== null && noBench.pillarScores.aerialDominance >= 80,
  );
  assert.ok(noBench.vectorScore !== null && noBench.vectorScore >= 80);

  const withBench = evaluatePlayerClubDna(
    'GK',
    eliteGkAttrs,
    DEFAULT_CLUB_DNA_WEIGHTS,
    gkBenchmarks,
  );
  assert.ok(
    withBench.divisionCalibrationBonus > 0,
    `Expected positive GK benchmark bonus, got ${withBench.divisionCalibrationBonus}`,
  );
  assert.ok(
    withBench.overallDnaScore !== null &&
      noBench.overallDnaScore !== null &&
      withBench.overallDnaScore > noBench.overallDnaScore,
  );
});

test('R403: evaluatePlayerClubDna returns nullable unrated result for empty attributes without fabricated 50s or chips', () => {
  const emptyRes = evaluatePlayerClubDna('MC', {});
  assert.equal(emptyRes.overallDnaScore, null);
  assert.equal(emptyRes.vectorScore, null);
  assert.equal(emptyRes.divisionCalibrationBonus, 0);
  assert.equal(emptyRes.bestArchetypeId, null);
  assert.equal(emptyRes.bestArchetypeLabel, 'Unrated');
  assert.equal(emptyRes.bestArchetypeShortLabel, 'Unrated');
  assert.deepEqual(emptyRes.pillarScores, {
    physicalIntensity: null,
    technicalSecurity: null,
    tacticalDiscipline: null,
    aerialDominance: null,
  });
  assert.deepEqual(emptyRes.keyAttrChips, []);

  const undefRes = evaluatePlayerClubDna('GK', undefined);
  assert.equal(undefRes.overallDnaScore, null);
  assert.deepEqual(undefRes.keyAttrChips, []);
});

test('R403: evaluatePlayerClubDna guards key* fallbacks against NaN and 0 and omits missing chips', () => {
  const nanKeyPace = evaluatePlayerClubDna('AMR', {
    keyPace: Number.NaN,
    stamina: 15,
    workRate: 15,
  });
  assert.ok(nanKeyPace.overallDnaScore !== null && Number.isFinite(nanKeyPace.overallDnaScore));
  assert.ok(
    nanKeyPace.pillarScores.physicalIntensity !== null &&
      Number.isFinite(nanKeyPace.pillarScores.physicalIntensity) &&
      nanKeyPace.pillarScores.physicalIntensity > 0,
  );
  assert.ok(nanKeyPace.keyAttrChips.every((chip) => !chip.startsWith('Pac ')));

  const zeroKeyPace = evaluatePlayerClubDna('AMR', {
    keyPace: 0,
    stamina: 16,
  });
  assert.equal(zeroKeyPace.pillarScores.physicalIntensity, 80);
  assert.ok(zeroKeyPace.overallDnaScore !== null && Number.isFinite(zeroKeyPace.overallDnaScore));
  assert.deepEqual(zeroKeyPace.keyAttrChips, ['Sta 16']);

  const onlyInvalidKeys = evaluatePlayerClubDna('MC', {
    keyPace: 0,
    keyStamina: Number.NaN,
    keyDecision: -5,
    keyVision: Number.POSITIVE_INFINITY,
  });
  assert.equal(onlyInvalidKeys.overallDnaScore, null);
  assert.equal(onlyInvalidKeys.pillarScores.physicalIntensity, null);
  assert.deepEqual(onlyInvalidKeys.keyAttrChips, []);
});

test('R818: evaluatePlayerClubDna and evaluatePlayerClubDnaScore match compact and spaced FM27 position strings identically', () => {
  const cbAttrs = {
    passing: 11,
    composure: 11,
    decisions: 12,
    positioning: 13,
    anticipation: 12,
    tackling: 13,
    heading: 12,
    jumpingReach: 12,
    strength: 12,
    stamina: 17,
    workRate: 17,
    pace: 15,
    acceleration: 15,
    teamwork: 16,
  };

  const compactDc = evaluatePlayerClubDna('DC', cbAttrs);
  const spacedDc = evaluatePlayerClubDna('D (C)', cbAttrs);
  assert.equal(spacedDc.bestArchetypeId, compactDc.bestArchetypeId);
  assert.equal(spacedDc.bestArchetypeLabel, compactDc.bestArchetypeLabel);
  assert.equal(spacedDc.overallDnaScore, compactDc.overallDnaScore);
  assert.equal(
    evaluatePlayerClubDnaScore('D (C)', cbAttrs),
    evaluatePlayerClubDnaScore('DC', cbAttrs),
  );
  assert.ok(
    spacedDc.bestArchetypeId === 'BALL_PLAYING_REST_CB' ||
      spacedDc.bestArchetypeId === 'AERIAL_ANCHOR',
    `Expected CB archetype for D (C), got ${spacedDc.bestArchetypeId}`,
  );

  const wideMidAttrs = {
    pace: 14,
    acceleration: 14,
    stamina: 15,
    workRate: 15,
    dribbling: 13,
    offTheBall: 13,
    finishing: 11,
    passing: 17,
    decisions: 17,
    positioning: 16,
    tackling: 16,
    teamwork: 17,
  };

  for (const [compact, spaced] of [
    ['ML', 'M (L)'],
    ['MR', 'M (R)'],
    ['AMC', 'AM (RLC)'],
    ['ST', 'ST (C)'],
  ] as const) {
    const a = evaluatePlayerClubDna(compact, wideMidAttrs);
    const b = evaluatePlayerClubDna(spaced, wideMidAttrs);
    assert.equal(b.bestArchetypeId, a.bestArchetypeId, `${spaced} vs ${compact} archetypeId`);
    assert.equal(
      b.bestArchetypeLabel,
      a.bestArchetypeLabel,
      `${spaced} vs ${compact} archetypeLabel`,
    );
    assert.equal(b.overallDnaScore, a.overallDnaScore, `${spaced} vs ${compact} overallDnaScore`);
    assert.equal(
      evaluatePlayerClubDnaScore(spaced, wideMidAttrs),
      evaluatePlayerClubDnaScore(compact, wideMidAttrs),
      `${spaced} vs ${compact} score-only parity`,
    );
  }

  // Compound full-back / wing-back notation falls through cleanly to DEF positionGroups
  const fbCompact = evaluatePlayerClubDna('DR/DL', cbAttrs);
  const fbSpaced = evaluatePlayerClubDna('D/WB (RL)', cbAttrs);
  assert.equal(fbSpaced.bestArchetypeId, fbCompact.bestArchetypeId);
  assert.equal(fbSpaced.overallDnaScore, fbCompact.overallDnaScore);

  // Compound D/M (C) resolves DC and matches CB archetypes; M/AM (RL) matches winger/finisher
  const dmcCompound = evaluatePlayerClubDna('D/M (C)', cbAttrs);
  assert.ok(
    dmcCompound.bestArchetypeId === 'BALL_PLAYING_REST_CB' ||
      dmcCompound.bestArchetypeId === 'AERIAL_ANCHOR',
  );
  const mamCompound = evaluatePlayerClubDna('M/AM (RL)', wideMidAttrs);
  assert.ok(
    mamCompound.bestArchetypeId === 'HIGH_PRESS_WINGER' ||
      mamCompound.bestArchetypeId === 'HIGH_XG_FINISHER',
  );

  // Empty / unrecognized strings fall back cleanly without throwing
  const emptyPos = evaluatePlayerClubDna('', wideMidAttrs);
  const unknownPos = evaluatePlayerClubDna('UNKNOWN', wideMidAttrs);
  assert.ok(emptyPos.overallDnaScore !== null);
  assert.equal(unknownPos.overallDnaScore, emptyPos.overallDnaScore);
});
