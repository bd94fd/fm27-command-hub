import assert from 'node:assert/strict';
import test from 'node:test';
import type { PlayerRecord } from '../types/fm27.ts';
import {
  computeTouchlineAttributeFit,
  evaluateDualPhaseRoles,
  FM27_TOUCHLINE_ROLES,
  recommendTrainingFromEffectiveness,
  scoreTouchlineRole,
} from './dualPhaseRoleEngine.ts';
import {
  buildRoleWeightKey,
  clampRoleAttributeWeight,
  computeWeightedAttributeFit,
  roundToOneDecimal,
  type RoleWeightOverridesMap,
} from './roleAttributeFit.ts';
import { FM27_ATTRIBUTE_LABELS } from './fm27AttributeRegistry.ts';
import {
  exportRoleWeightProfileJson,
  normalizeRoleWeightProfilesStore,
  parseImportedRoleWeightProfileJson,
  VISIBLE_ROLE_WEIGHT_ATTRIBUTE_KEYS,
} from './roleWeightProfilesSchema.ts';
import { IN_POSSESSION_ROLES, scorePlayerForFm27Role } from './fm27RoleMatcher.ts';
import { analyzePlayerCard } from './playerCardAnalysis.ts';
import { solveBestXi } from './bestXiSolver.ts';

const RETIRED_FM24_ROLE_RE =
  /\b(mezzala|enganche|trequartista|carrilero|raumdeuter|segundo volante)\b/i;

function makeStriker(overrides: Partial<PlayerRecord> = {}): PlayerRecord {
  return {
    id: 'st1',
    uid: 501,
    number: 9,
    name: 'Test Striker',
    age: 22,
    position: 'ST',
    positionRatings: { ST: 20, MC: 4 },
    ability: 3.5,
    potential: 4.5,
    wagePw: 1200,
    expires: '30/06/2029',
    nation: 'Belgium',
    personality: 'Resolute',
    status: 'Starter',
    ipRole: 'Channel Forward',
    oopRole: 'Pressing Centre Forward',
    condition: 95,
    morale: 'Good',
    apps: '12',
    minutes: 1000,
    goals: 8,
    xG: 7.1,
    xGPer90: 0.64,
    assists: 2,
    xA: 1.9,
    xAPer90: 0.17,
    drbPer90: 2.0,
    prPassesPer90: 2.5,
    hdrPct: 48,
    intPer90: 0.4,
    tckPct: 55,
    rating: 7.3,
    notes: '',
    attributes: {
      pace: 16,
      acceleration: 16,
      finishing: 15,
      offTheBall: 15,
      composure: 14,
      anticipation: 14,
      firstTouch: 14,
      dribbling: 14,
      workRate: 15,
      stamina: 15,
      decisions: 13,
      determination: 15,
      tackling: 8,
      strength: 13,
      jumpingReach: 13,
      agility: 14,
      balance: 13,
      teamwork: 14,
      aggression: 13,
      passing: 12,
      technique: 13,
      heading: 13,
    },
    ...overrides,
  };
}

test('FM27_TOUCHLINE_ROLES catalog contains both IP and OOP roles and zero retired FM24 roles', () => {
  const inRoles = FM27_TOUCHLINE_ROLES.filter((r) => r.phase === 'in');
  const outRoles = FM27_TOUCHLINE_ROLES.filter((r) => r.phase === 'out');
  assert.ok(inRoles.length > 0);
  assert.ok(outRoles.length > 0);
  for (const role of FM27_TOUCHLINE_ROLES) {
    assert.equal(
      RETIRED_FM24_ROLE_RE.test(role.name),
      false,
      `Retired FM24 role leaked into catalog: ${role.name}`,
    );
  }
});

test('computeTouchlineAttributeFit weights priority 3x vs supporting 1x and returns null on empty attributes', () => {
  const role = {
    name: 'Test Role',
    phase: 'in' as const,
    position_groups: ['Striker'],
    priority: ['Pace'],
    supporting: ['Finishing'],
  };
  // (3*20 + 1*1) / 4 = 15.25 -> ((15.25 - 1)/19)*100 = 75.0
  assert.equal(
    computeTouchlineAttributeFit(role, { pace: 20, finishing: 1 } as PlayerRecord['attributes']),
    75,
  );
  assert.equal(computeTouchlineAttributeFit(role, {} as PlayerRecord['attributes']), null);
});

test('scoreTouchlineRole and evaluateDualPhaseRoles alias ST <-> STC and enforce PosFam >= 15 gate', () => {
  const striker = makeStriker({ positionRatings: { ST: 20, MC: 4 } });
  const profile = evaluateDualPhaseRoles(striker, 3);

  assert.ok(profile.bestInPossession !== null);
  assert.ok(profile.bestOutOfPossession !== null);
  assert.equal(profile.bestInPossession?.eligible, true);
  assert.ok(
    profile.bestInPossession?.position === 'ST' || profile.bestInPossession?.position === 'STC',
  );

  // Must NOT be eligible for a Central Midfielder role with MC: 4
  const cmRole = FM27_TOUCHLINE_ROLES.find((r) => r.position_groups.includes('Central midfield'));
  assert.ok(cmRole);
  const cmScored = scoreTouchlineRole(cmRole, striker);
  assert.ok(cmScored !== null);
  assert.equal(cmScored.eligible, false);
  assert.equal(cmScored.overall, null);
});

test('recommendTrainingFromEffectiveness sorts weakest measured factors first and assigns priority bands', () => {
  const recs = recommendTrainingFromEffectiveness(
    [
      {
        id: 'f1',
        area: 'Tactical Understanding',
        label: 'Out-of-Possession Shape',
        score: 42,
        recommendedSession: 'Defending Engaged',
      },
      {
        id: 'f2',
        area: 'Player Buy-In',
        label: 'Morale Cohesion',
        score: 80,
        recommendedSession: 'Team Bonding',
      },
      {
        id: 'f3',
        area: 'Next Match Info',
        label: 'Opposition Scouting',
        score: 62,
        recommendedSession: 'Match Preview',
      },
      {
        id: 'f4',
        area: 'Player Ability',
        label: 'Unmeasured',
        score: null,
        recommendedSession: 'None',
      },
    ],
    2,
  );

  assert.equal(recs.length, 2);
  assert.equal(recs[0].factorLabel, 'Out-of-Possession Shape');
  assert.equal(recs[0].priority, 'High');
  assert.equal(recs[1].factorLabel, 'Opposition Scouting');
  assert.equal(recs[1].priority, 'Medium');
});

function evaluateDualPhaseRolesReference(player: PlayerRecord, topN = 3) {
  const inRoles = [];
  const outRoles = [];
  for (const role of FM27_TOUCHLINE_ROLES) {
    const scored = scoreTouchlineRole(role, player);
    if (!scored || !scored.eligible) continue;
    if (role.phase === 'in') inRoles.push(scored);
    else outRoles.push(scored);
  }
  const sortByOverall = (
    a: { overall: number | null; fit: number },
    b: { overall: number | null; fit: number },
  ) => (b.overall ?? 0) - (a.overall ?? 0) || b.fit - a.fit;
  inRoles.sort(sortByOverall);
  outRoles.sort(sortByOverall);
  return {
    bestInPossession: inRoles[0] ?? null,
    bestOutOfPossession: outRoles[0] ?? null,
    topInPossession: inRoles.slice(0, topN),
    topOutOfPossession: outRoles.slice(0, topN),
  };
}

test('evaluateDualPhaseRoles matches per-role scoreTouchlineRole across primary positions, ST/STC aliasing, missing positionRatings, fit === 0 ties, and ineligible roles', () => {
  const allOnesAttributes: PlayerRecord['attributes'] = {
    pace: 1,
    acceleration: 1,
    finishing: 1,
    offTheBall: 1,
    composure: 1,
    anticipation: 1,
    firstTouch: 1,
    dribbling: 1,
    workRate: 1,
    stamina: 1,
    decisions: 1,
    determination: 1,
    tackling: 1,
    marking: 1,
    positioning: 1,
    crossing: 1,
    strength: 1,
    jumpingReach: 1,
    agility: 1,
    balance: 1,
    teamwork: 1,
    aggression: 1,
    passing: 1,
    technique: 1,
    heading: 1,
    vision: 1,
    concentration: 1,
    bravery: 1,
    flair: 1,
    longShots: 1,
  };

  const cases: Array<{ label: string; player: PlayerRecord; topN?: number }> = [
    {
      label: 'standard multi-position defender/midfielder',
      player: makeStriker({
        position: 'DC',
        positionRatings: { DC: 20, DM: 17, MC: 15, DL: 12 },
      }),
      topN: 5,
    },
    {
      label: 'ST explicit positionRatings aliasing',
      player: makeStriker({
        position: 'ST',
        positionRatings: { ST: 19, AML: 15 },
      }),
    },
    {
      label: 'STC explicit positionRatings aliasing',
      player: makeStriker({
        position: 'STC',
        positionRatings: { STC: 18, AMR: 16 },
      }),
    },
    {
      label: 'missing positionRatings falls back to primary and secondaryPositions',
      player: makeStriker({
        position: 'ST / AMR',
        secondaryPositions: ['AMC', 'STC'],
        positionRatings: undefined,
      }),
    },
    {
      label: 'empty positionRatings falls back to primary position',
      player: makeStriker({
        position: 'DL',
        secondaryPositions: ['WBL'],
        positionRatings: {},
      }),
    },
    {
      label: 'fit === 0 tie-breaking preserves first eligible code in codes order',
      player: makeStriker({
        position: 'DR',
        positionRatings: { DL: 15, DR: 20 },
        attributes: allOnesAttributes,
      }),
      topN: 5,
    },
    {
      label: 'ineligible across all roles (all ratings below 15)',
      player: makeStriker({
        position: 'MC',
        positionRatings: { MC: 14, DC: 12, ST: 10 },
      }),
    },
    {
      label: 'empty attributes (fit === null)',
      player: makeStriker({
        position: 'ST',
        positionRatings: { ST: 20 },
        attributes: {} as PlayerRecord['attributes'],
      }),
    },
  ];

  for (const { label, player, topN = 3 } of cases) {
    assert.deepEqual(
      evaluateDualPhaseRoles(player, topN),
      evaluateDualPhaseRolesReference(player, topN),
      `Mismatch for case: ${label}`,
    );
  }

  // Explicitly confirm the fit === 0 tie picks DL (first in Full-back ['DL', 'DR']) over DR (rating 20)
  const fitZeroProfile = evaluateDualPhaseRoles(
    makeStriker({
      position: 'DR',
      positionRatings: { DL: 15, DR: 20 },
      attributes: allOnesAttributes,
    }),
    5,
  );
  assert.ok(fitZeroProfile.bestInPossession !== null);
  assert.equal(fitZeroProfile.bestInPossession.fit, 0);
  assert.equal(fitZeroProfile.bestInPossession.overall, 0);
  assert.equal(fitZeroProfile.bestInPossession.position, 'DL');
  assert.equal(fitZeroProfile.bestInPossession.positionRating, 15);
});

test('scoreTouchlineRole supports custom non-catalog roles via GROUP_TO_POSITIONS fallback', () => {
  const striker = makeStriker({ positionRatings: { ST: 19, DC: 5 } });
  const customEligibleRole = {
    name: 'Custom Striker Role',
    phase: 'in' as const,
    position_groups: ['Striker'],
    priority: ['Pace', 'Finishing'],
    supporting: ['Composure'],
  };
  const eligibleScore = scoreTouchlineRole(customEligibleRole, striker);
  assert.ok(eligibleScore !== null);
  assert.equal(eligibleScore.eligible, true);
  assert.equal(eligibleScore.position, 'STC');
  assert.equal(eligibleScore.positionRating, 19);
  assert.ok(eligibleScore.overall !== null && eligibleScore.overall > 0);

  const customIneligibleRole = {
    name: 'Custom CB Role',
    phase: 'out' as const,
    position_groups: ['Centre-back'],
    priority: ['Tackling'],
    supporting: ['Strength'],
  };
  const ineligibleScore = scoreTouchlineRole(customIneligibleRole, striker);
  assert.ok(ineligibleScore !== null);
  assert.equal(ineligibleScore.eligible, false);
  assert.equal(ineligibleScore.overall, null);
  assert.equal(ineligibleScore.position, null);
  assert.equal(ineligibleScore.positionRating, null);
});

test('evaluateDualPhaseRoles hoists positionRatings lookup to once per call instead of once per role', () => {
  const basePlayer = makeStriker({ positionRatings: { ST: 20, MC: 4 } });
  const ratings = { ST: 20, MC: 4 };
  let positionRatingsReads = 0;

  const spiedPlayer: PlayerRecord = {
    ...basePlayer,
    get positionRatings() {
      positionRatingsReads += 1;
      return ratings;
    },
  };

  const profile = evaluateDualPhaseRoles(spiedPlayer, 3);
  assert.ok(profile.bestInPossession !== null);
  assert.equal(
    positionRatingsReads,
    1,
    `Expected evaluateDualPhaseRoles to read positionRatings once per call, got ${positionRatingsReads}`,
  );
});

test('evaluateDualPhaseRoles resolves standard and compound FM position strings when positionRatings is absent', () => {
  const centreBack = makeStriker({
    id: 'dc-paren',
    position: 'D (C)',
    positionRatings: undefined,
    attributes: {
      ...makeStriker().attributes,
      heading: 16,
      marking: 16,
      tackling: 16,
      positioning: 16,
      jumpingReach: 16,
      strength: 16,
      passing: 14,
      composure: 14,
    },
  });
  const cbProfile = evaluateDualPhaseRoles(centreBack, 3);
  assert.ok(cbProfile.bestInPossession !== null, 'Expected non-null IP role for "D (C)"');
  assert.ok(cbProfile.bestOutOfPossession !== null, 'Expected non-null OOP role for "D (C)"');
  assert.equal(cbProfile.bestInPossession.position, 'DC');
  assert.equal(cbProfile.bestOutOfPossession.position, 'DC');

  const wingBack = makeStriker({
    id: 'wb-compound',
    position: 'D/WB (L)',
    secondaryPositions: ['M (L)', 'ST (C)'],
    positionRatings: undefined,
  });
  const wbProfile = evaluateDualPhaseRoles(wingBack, 5);
  assert.ok(wbProfile.bestInPossession !== null);
  assert.ok(wbProfile.bestOutOfPossession !== null);
  const stRole = FM27_TOUCHLINE_ROLES.find((r) => r.position_groups.includes('Striker'));
  assert.ok(stRole);
  const stScore = scoreTouchlineRole(stRole, wingBack);
  assert.equal(stScore?.eligible, true);
  assert.equal(stScore?.positionRating, 15);
});

test('R470: roundToOneDecimal matches Number(x.toFixed(1)) across all FM27 attribute averages and dual-phase familiarity multipliers', () => {
  for (let weight = 1; weight <= 40; weight++) {
    for (let total = weight; total <= 20 * weight; total++) {
      const raw = ((total / weight - 1) / 19) * 100;
      assert.equal(roundToOneDecimal(raw), Number(raw.toFixed(1)));
    }
  }
  for (let fit10 = 0; fit10 <= 1000; fit10++) {
    const fit = fit10 / 10;
    for (let rating = 1; rating <= 20; rating++) {
      const raw = fit * (0.6 + (0.4 * rating) / 20);
      assert.equal(roundToOneDecimal(raw), Number(raw.toFixed(1)));
    }
  }
});

test('R559: inferPositionRatings falls back to parseFmPositions on all-1 positionRatings while keeping ratings > 1 gating eligibility', () => {
  const allOneRatings: Record<string, number> = {
    GK: 1,
    DC: 1,
    DL: 1,
    DR: 1,
    DM: 1,
    MC: 1,
    ML: 1,
    MR: 1,
    AMC: 1,
    AML: 1,
    AMR: 1,
    ST: 1,
  };

  const strikerAllOnes = makeStriker({
    id: 'st-all-ones',
    position: 'ST (C)',
    secondaryPositions: ['AM (L)'],
    positionRatings: allOneRatings,
  });
  const strikerWithoutRatings = makeStriker({
    id: 'st-all-ones',
    position: 'ST (C)',
    secondaryPositions: ['AM (L)'],
    positionRatings: undefined,
  });

  const allOnesProfile = evaluateDualPhaseRoles(strikerAllOnes, 3);
  const fallbackProfile = evaluateDualPhaseRoles(strikerWithoutRatings, 3);

  assert.deepEqual(allOnesProfile, fallbackProfile);
  assert.ok(allOnesProfile.bestInPossession !== null);
  assert.ok(allOnesProfile.bestOutOfPossession !== null);
  assert.equal(allOnesProfile.topInPossession.length, 3);
  assert.equal(allOnesProfile.topOutOfPossession.length, 3);
  assert.equal(allOnesProfile.bestInPossession.eligible, true);
  assert.ok(
    allOnesProfile.bestInPossession.position === 'ST' ||
      allOnesProfile.bestInPossession.position === 'STC',
  );

  const stRole = FM27_TOUCHLINE_ROLES.find((r) => r.position_groups.includes('Striker'));
  assert.ok(stRole);
  const stScore = scoreTouchlineRole(stRole, strikerAllOnes);
  assert.equal(stScore?.eligible, true);
  assert.equal(stScore?.positionRating, 20);

  // Populated rating > 1 (e.g. 10) must NOT fall back to player.position and must keep gating eligibility (< 15).
  const populatedBelowFifteen = makeStriker({
    id: 'st-populated-low',
    position: 'ST (C)',
    positionRatings: { ST: 10, MC: 1, DC: 1 },
  });
  const lowProfile = evaluateDualPhaseRoles(populatedBelowFifteen, 3);
  assert.equal(lowProfile.bestInPossession, null);
  assert.equal(lowProfile.bestOutOfPossession, null);
  assert.deepEqual(lowProfile.topInPossession, []);
  assert.deepEqual(lowProfile.topOutOfPossession, []);

  const lowStScore = scoreTouchlineRole(stRole, populatedBelowFifteen);
  assert.ok(lowStScore !== null);
  assert.equal(lowStScore.eligible, false);
  assert.equal(lowStScore.overall, null);
});

test('R660: dualPhaseRoleEngine shares normalized ratings (trim + Math.max) and strict Wing-back / Wide attack eligibility', () => {
  const fullBackRole = FM27_TOUCHLINE_ROLES.find((r) => r.name === 'Full-Back');
  const awbRole = FM27_TOUCHLINE_ROLES.find((r) => r.name === 'Advanced Wing-Back');
  const ifRole = FM27_TOUCHLINE_ROLES.find((r) => r.name === 'Inside Forward');
  assert.ok(fullBackRole && awbRole && ifRole);

  const dupCaseDl = makeStriker({
    id: 'dl-dup-case',
    position: 'D (L)',
    positionRatings: { DL: 20, dl: 1, WBL: 1 },
  });
  const paddedDl = makeStriker({
    id: 'dl-padded',
    position: 'D (L)',
    positionRatings: { ' DL ': 20, MC: 10 },
  });
  const pureMl = makeStriker({
    id: 'ml-pure',
    position: 'M (L)',
    positionRatings: { ML: 20, AML: 1, AMR: 1 },
  });

  const dupFbScore = scoreTouchlineRole(fullBackRole, dupCaseDl);
  assert.equal(dupFbScore?.eligible, true);
  assert.equal(dupFbScore?.positionRating, 20);

  const paddedFbScore = scoreTouchlineRole(fullBackRole, paddedDl);
  assert.equal(paddedFbScore?.eligible, true);
  assert.equal(paddedFbScore?.positionRating, 20);

  const dlAwbScore = scoreTouchlineRole(awbRole, dupCaseDl);
  assert.equal(dlAwbScore?.eligible, false);
  assert.equal(dlAwbScore?.overall, null);

  const mlIfScore = scoreTouchlineRole(ifRole, pureMl);
  assert.equal(mlIfScore?.eligible, false);
  assert.equal(mlIfScore?.overall, null);
});

test('R717: computeWeightedAttributeFit custom weights clamp 0-5 step 0.5 and fall back identically to 3:1 when omitted or 0 total', () => {
  const striker = makeStriker({
    attributes: {
      pace: 20,
      acceleration: 20,
      finishing: 6,
      offTheBall: 6,
      composure: 6,
      anticipation: 6,
      firstTouch: 6,
    },
  });
  const spec = {
    primary: ['finishing', 'offTheBall', 'composure'] as const,
    secondary: ['pace', 'acceleration'] as const,
  };

  assert.equal(clampRoleAttributeWeight(-2), 0);
  assert.equal(clampRoleAttributeWeight(9.7), 5);
  assert.equal(clampRoleAttributeWeight(2.3), 2.5);
  assert.equal(clampRoleAttributeWeight(Number.NaN), 0);

  const defaultFit = computeWeightedAttributeFit(spec, striker.attributes);
  const zeroWeightFallback = computeWeightedAttributeFit(spec, striker.attributes, {
    customWeights: { pace: 0, finishing: 0 },
  });
  assert.equal(zeroWeightFallback, defaultFit, 'All-zero custom weights must fall back to 3:1');

  const paceHeavyFit = computeWeightedAttributeFit(spec, striker.attributes, {
    customWeights: { pace: 5, acceleration: 5, finishing: 0.5 },
  });
  assert.ok(
    paceHeavyFit !== null && defaultFit !== null && paceHeavyFit > defaultFit + 25,
    `Expected pace-heavy custom fit (${paceHeavyFit}) >> default (${defaultFit})`,
  );
});

test('R717: roleWeightProfilesSchema parity with FM27_ATTRIBUTE_LABELS (47 visible keys), hidden/CA/PA rejection, and JSON import/export', () => {
  // Exact 47-key allowlist parity with canonical FM27_ATTRIBUTE_LABELS
  const expectedKeys = Object.keys(FM27_ATTRIBUTE_LABELS).sort();
  const schemaKeys = [...VISIBLE_ROLE_WEIGHT_ATTRIBUTE_KEYS].sort();
  assert.deepEqual(schemaKeys, expectedKeys);
  assert.equal(schemaKeys.length, 47);

  // Normalization rejects hidden/CA/PA keys and clamps valid weights
  const normalized = normalizeRoleWeightProfilesStore({
    version: 1,
    clubs: {
      'club:test': {
        activeProfileId: 'p1',
        profiles: [
          {
            id: 'p1',
            name: 'High-Press Meta',
            updatedAt: '2027-02-14T12:00:00.000Z',
            roles: {
              'in::Centre Forward': {
                pace: 5.7,
                acceleration: 4.3,
                currentAbility: 5,
                potentialAbility: 5,
                consistency: 5,
                dirtiness: 5,
              },
            },
          },
        ],
      },
    },
  });
  const savedRole = normalized.clubs['club:test'].profiles[0].roles['in::Centre Forward'];
  assert.deepEqual(savedRole, { pace: 5, acceleration: 4.5 });

  // Export -> Import round-trip
  const exported = exportRoleWeightProfileJson(normalized.clubs['club:test'].profiles[0]);
  const imported = parseImportedRoleWeightProfileJson(exported);
  assert.equal(imported.ok, true);
  if (imported.ok) {
    assert.equal(imported.profile.name, 'High-Press Meta');
    assert.deepEqual(imported.profile.roles['in::Centre Forward'], { pace: 5, acceleration: 4.5 });
  }

  // Malformed JSON rejected cleanly
  const badImport = parseImportedRoleWeightProfileJson('not-json');
  assert.equal(badImport.ok, false);
});

test('R717: custom role weights propagate through fm27RoleMatcher, dualPhaseRoleEngine, playerCardAnalysis, and solveBestXi', () => {
  const cfRole = IN_POSSESSION_ROLES.find((r) => r.name === 'Centre Forward');
  assert.ok(cfRole);
  const speedStriker = makeStriker({
    id: 'speed-st',
    name: 'Speed Striker',
    position: 'ST (C)',
    positionRatings: { ST: 20, STC: 20 },
    attributes: {
      pace: 20,
      acceleration: 20,
      stamina: 18,
      finishing: 9,
      offTheBall: 10,
      composure: 9,
      anticipation: 10,
      firstTouch: 10,
      dribbling: 11,
      strength: 10,
      jumpingReach: 10,
      decisions: 10,
      workRate: 14,
      determination: 14,
    },
  });

  const overrides: RoleWeightOverridesMap = {
    [buildRoleWeightKey('in', 'Centre Forward')]: {
      pace: 5,
      acceleration: 5,
      finishing: 0.5,
      composure: 0.5,
    },
  };

  const baseMatcherFit = scorePlayerForFm27Role(speedStriker, cfRole);
  const customMatcherFit = scorePlayerForFm27Role(speedStriker, cfRole, {
    customRoleWeights: overrides,
  });
  assert.ok(
    customMatcherFit !== null && baseMatcherFit !== null && customMatcherFit > baseMatcherFit + 15,
    `Expected custom fm27RoleMatcher fit (${customMatcherFit}) > baseline (${baseMatcherFit})`,
  );

  const baseDual = evaluateDualPhaseRoles(speedStriker, 20);
  const customDual = evaluateDualPhaseRoles(speedStriker, 20, overrides);
  const baseCf = baseDual.topInPossession.find((r) => r.name === 'Centre Forward');
  const customCf = customDual.topInPossession.find((r) => r.name === 'Centre Forward');
  assert.ok(baseCf && customCf && customCf.fit > baseCf.fit + 15);

  const customCard = analyzePlayerCard(
    speedStriker,
    [speedStriker],
    null,
    undefined,
    null,
    null,
    overrides,
  );
  const rankedCf = customCard.topIpRoles.find((r) => r.role.name === 'Centre Forward');
  assert.ok(rankedCf, 'Expected Centre Forward in topIpRoles');
  assert.equal(rankedCf.hasCustomWeights, true);

  const fillerSquad: PlayerRecord[] = [
    makeStriker({ id: 'gk1', name: 'Keeper', position: 'GK', positionRatings: { GK: 20 } }),
    makeStriker({ id: 'dr1', name: 'RB', position: 'D (R)', positionRatings: { DR: 20 } }),
    makeStriker({ id: 'dc1', name: 'RCB', position: 'D (C)', positionRatings: { DC: 20 } }),
    makeStriker({ id: 'dc2', name: 'LCB', position: 'D (C)', positionRatings: { DC: 20 } }),
    makeStriker({ id: 'dl1', name: 'LB', position: 'D (L)', positionRatings: { DL: 20 } }),
    makeStriker({ id: 'dm1', name: 'DM', position: 'DM', positionRatings: { DM: 20 } }),
    makeStriker({ id: 'mc1', name: 'RCM', position: 'M (C)', positionRatings: { MC: 20 } }),
    makeStriker({ id: 'mc2', name: 'LCM', position: 'M (C)', positionRatings: { MC: 20 } }),
    makeStriker({ id: 'amr1', name: 'RW', position: 'AM (R)', positionRatings: { AMR: 20 } }),
    makeStriker({ id: 'aml1', name: 'LW', position: 'AM (L)', positionRatings: { AML: 20 } }),
    speedStriker,
  ];
  const baseXi = solveBestXi(fillerSquad, {
    shape: '4-3-3 DM Wide',
    customSlots: [{ slotId: 'ST', ipRole: 'Centre Forward' }],
  });
  const customXi = solveBestXi(fillerSquad, {
    shape: '4-3-3 DM Wide',
    customSlots: [{ slotId: 'ST', ipRole: 'Centre Forward' }],
    customRoleWeights: overrides,
  });
  const baseStSlot = baseXi.startingXI.find((s) => s.slotId === 'ST');
  const customStSlot = customXi.startingXI.find((s) => s.slotId === 'ST');
  assert.ok(
    baseStSlot &&
      customStSlot &&
      baseStSlot.player?.id === speedStriker.id &&
      customStSlot.player?.id === speedStriker.id &&
      customStSlot.ipFitPct > baseStSlot.ipFitPct,
    `Expected custom ST ipFitPct (${customStSlot?.ipFitPct}) > base (${baseStSlot?.ipFitPct})`,
  );
});

test('R908: dual-phase role memoization stays bounded across >512 position keys/signatures and never leaks mutable shared maps', async () => {
  const { resolvePlayerPositionRatingsWithLegacyStrikerFallback } =
    await import('./tacticalPositionParity');

  // 1. Mutating returned map from resolvePlayerPositionRatingsWithLegacyStrikerFallback must not corrupt cache
  const firstMap = resolvePlayerPositionRatingsWithLegacyStrikerFallback({
    position: 'M (C)',
    secondaryPositions: ['DM'],
    positionRatings: undefined,
  });
  firstMap.MC = 1;
  const secondMap = resolvePlayerPositionRatingsWithLegacyStrikerFallback({
    position: 'M (C)',
    secondaryPositions: ['DM'],
    positionRatings: undefined,
  });
  assert.equal(secondMap.MC, 20);
  assert.equal(secondMap.DM, 15);

  // 2. Exceeding 512 distinct position keys & rating signatures evicts cleanly with exact parity
  const basePlayer = makeStriker({ position: 'ST', positionRatings: undefined });
  const refProfile = evaluateDualPhaseRoles(basePlayer, 3);
  for (let i = 0; i < 540; i += 1) {
    evaluateDualPhaseRoles(
      makeStriker({
        position: `ST`,
        secondaryPositions: [`CUSTOM_${i}`],
        positionRatings: undefined,
      }),
      1,
    );
    evaluateDualPhaseRoles(
      makeStriker({
        position: 'ST',
        positionRatings: { ST: 15 + (i % 6), [`X${i}`]: 15 },
      }),
      1,
    );
  }
  const afterEvictionProfile = evaluateDualPhaseRoles(basePlayer, 3);
  assert.deepEqual(afterEvictionProfile, refProfile);
});

test('R971: evaluateDualPhaseRoles with precomputedNormalizedRatings preserves parity, legacy ST/STC fallback, and ReadonlyMap immutability', () => {
  // 1. Primary striker with partial positionRatings omitting ST/STC receives legacy 20 fallback without mutating the map
  const legacyPrimaryStriker = makeStriker({
    position: 'ST (C)',
    secondaryPositions: [],
    positionRatings: { AML: 17 },
  });
  const primaryMap = new Map<string, number>([['AML', 17]]);
  const primaryRef = evaluateDualPhaseRoles(legacyPrimaryStriker, 3);
  const primaryPrecomputed = evaluateDualPhaseRoles(legacyPrimaryStriker, 3, null, primaryMap);
  assert.deepEqual(primaryPrecomputed, primaryRef);
  assert.deepEqual([...primaryMap.entries()], [['AML', 17]]);

  // 2. Secondary striker position receives legacy 15 fallback when ST/STC absent
  const secondaryStriker = makeStriker({
    position: 'AM (L)',
    secondaryPositions: ['ST (C)'],
    positionRatings: { AML: 18 },
  });
  const secondaryMap = new Map<string, number>([['AML', 18]]);
  const secondaryRef = evaluateDualPhaseRoles(secondaryStriker, 3);
  const secondaryPrecomputed = evaluateDualPhaseRoles(secondaryStriker, 3, null, secondaryMap);
  assert.deepEqual(secondaryPrecomputed, secondaryRef);
  assert.deepEqual([...secondaryMap.entries()], [['AML', 18]]);

  // 3. Existing low striker rating is preserved and never overwritten by legacy fallback
  const lowStriker = makeStriker({
    position: 'ST (C)',
    positionRatings: { ST: 10, STC: 10, MC: 18 },
  });
  const lowStrikerMap = new Map<string, number>([
    ['ST', 10],
    ['STC', 10],
    ['MC', 18],
  ]);
  assert.deepEqual(
    evaluateDualPhaseRoles(lowStriker, 3, null, lowStrikerMap),
    evaluateDualPhaseRoles(lowStriker, 3),
  );

  // 4. Empty or all-1 precomputed map falls back to position-string resolution cleanly
  const stringOnlyStriker = makeStriker({
    position: 'ST (C)',
    secondaryPositions: ['AM (R)'],
    positionRatings: undefined,
  });
  assert.deepEqual(
    evaluateDualPhaseRoles(stringOnlyStriker, 3, null, new Map()),
    evaluateDualPhaseRoles(stringOnlyStriker, 3),
  );
  assert.deepEqual(
    evaluateDualPhaseRoles(stringOnlyStriker, 3, null, new Map([['MC', 1]])),
    evaluateDualPhaseRoles(stringOnlyStriker, 3),
  );
});
