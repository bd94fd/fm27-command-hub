/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import type { PlayerRecord } from '../types/fm27';
import type { TacticSlotAssignment } from '../types/fmSave';
import { evaluatePlayerForSlot, FORMATION_PRESETS, solveBestXi } from './bestXiSolver';
import { evaluateDualPhaseRoles } from './dualPhaseRoleEngine';
import {
  IN_POSSESSION_ROLES,
  OUT_OF_POSSESSION_ROLES,
  scorePlayerForFm27Role,
  scorePlayerPureVisibleAttributeFit,
} from './fm27RoleMatcher';
import { auditStartersForRetraining } from './formationRanker';
import {
  inferBlueprintLineupFlanks,
  resolvePlayerPositionRatingsWithLegacyStrikerFallback,
} from './tacticalPositionParity';
import {
  evaluateTacticalSynergy,
  normalizeBlueprintStartersToSynergySlots,
  normalizeSolvedSlotsToSynergySlots,
} from './tacticalSynergyEngine';

function makeBlueprintSlots(positions: readonly string[]): TacticSlotAssignment[] {
  return positions.map((position, slotIndex) => ({
    slotIndex,
    position,
    inPossessionRole: 'Standard',
    outOfPossessionRole: 'Standard',
  }));
}

function countOutfieldChannels(
  slots: ReadonlyArray<{ positionGroup: string; flank: 'L' | 'C' | 'R' }>,
) {
  const outfield = slots.filter((s) => s.positionGroup !== 'Goalkeeper');
  return {
    L: outfield.filter((s) => s.flank === 'L').length,
    C: outfield.filter((s) => s.flank === 'C').length,
    R: outfield.filter((s) => s.flank === 'R').length,
  };
}

function makeTestPlayer(overrides: Partial<PlayerRecord> = {}): PlayerRecord {
  return {
    id: overrides.id ?? 'p-1',
    uid: overrides.uid ?? 1,
    number: overrides.number ?? 1,
    name: overrides.name ?? 'Test Player',
    position: overrides.position ?? 'MC',
    secondaryPositions: overrides.secondaryPositions ?? [],
    positionRatings: overrides.positionRatings,
    apps: overrides.apps ?? '10',
    minutes: overrides.minutes ?? 900,
    rating: overrides.rating ?? 7.1,
    goals: overrides.goals ?? 0,
    xG: overrides.xG ?? 0,
    xGPer90: overrides.xGPer90 ?? 0,
    assists: overrides.assists ?? 0,
    xA: overrides.xA ?? 0,
    xAPer90: overrides.xAPer90 ?? 0,
    drbPer90: overrides.drbPer90 ?? 0,
    prPassesPer90: overrides.prPassesPer90 ?? 0,
    hdrPct: overrides.hdrPct ?? 50,
    intPer90: overrides.intPer90 ?? 1,
    tckPct: overrides.tckPct ?? 75,
    personality: overrides.personality ?? 'Balanced',
    age: overrides.age ?? 25,
    ability: overrides.ability ?? 4.0,
    potential: overrides.potential ?? 4.0,
    condition: overrides.condition ?? 95,
    sharpness: overrides.sharpness ?? 95,
    expires: overrides.expires ?? '2028-06-30',
    nation: overrides.nation ?? 'Belgium',
    wagePw: overrides.wagePw ?? 1000,
    ipRole: overrides.ipRole ?? 'Central Midfielder',
    oopRole: overrides.oopRole ?? 'Pressing Central Midfielder',
    status: overrides.status ?? 'Starter',
    notes: overrides.notes ?? '',
    attributes: {
      reflexes: 16,
      handling: 15,
      oneOnOnes: 15,
      aerialReach: 15,
      commandOfArea: 14,
      communication: 14,
      kicking: 14,
      throwing: 14,
      rushingOut: 14,
      positioning: 16,
      anticipation: 15,
      concentration: 15,
      decisions: 15,
      composure: 15,
      agility: 14,
      finishing: 16,
      offTheBall: 16,
      firstTouch: 15,
      dribbling: 14,
      passing: 14,
      technique: 15,
      pace: 16,
      acceleration: 16,
      strength: 14,
      stamina: 15,
      workRate: 15,
      teamwork: 14,
      vision: 14,
      tackling: 12,
      marking: 12,
      heading: 14,
      jumpingReach: 14,
      crossing: 12,
      longShots: 13,
      ...(overrides.attributes ?? {}),
    },
  };
}

test('R685: blueprint flank inference matches FORMATION_PRESETS for 3-4-2-1, 4-2-2-2, and 4-3-3 DM Wide', () => {
  const blueprint3421 = normalizeBlueprintStartersToSynergySlots(
    makeBlueprintSlots([
      'GK',
      'DCL',
      'DC',
      'DCR',
      'WBL',
      'MCL',
      'MCR',
      'WBR',
      'AMCL',
      'AMCR',
      'ST',
    ]),
  );
  assert.deepEqual(countOutfieldChannels(blueprint3421), { L: 3, C: 4, R: 3 });

  const preset3421Channels = countOutfieldChannels(FORMATION_PRESETS['3-4-2-1']);
  assert.deepEqual(countOutfieldChannels(blueprint3421), preset3421Channels);

  // 4-2-2-2 narrow (AMCL/AMCR + STL/STR) and wide (AML/AMR + STL/STR) both resolve to 3L/4C/3R
  const blueprint4222Narrow = normalizeBlueprintStartersToSynergySlots(
    makeBlueprintSlots([
      'GK',
      'DL',
      'DCL',
      'DCR',
      'DR',
      'DML',
      'DMR',
      'AMCL',
      'AMCR',
      'STL',
      'STR',
    ]),
  );
  assert.deepEqual(countOutfieldChannels(blueprint4222Narrow), { L: 3, C: 4, R: 3 });

  const blueprint4222Wide = normalizeBlueprintStartersToSynergySlots(
    makeBlueprintSlots(['GK', 'DL', 'DCL', 'DCR', 'DR', 'DML', 'DMR', 'AML', 'AMR', 'STL', 'STR']),
  );
  assert.deepEqual(countOutfieldChannels(blueprint4222Wide), { L: 3, C: 4, R: 3 });

  // 4-3-3 DM Wide remains 2L/6C/2R per R482
  const blueprint433 = normalizeBlueprintStartersToSynergySlots(
    makeBlueprintSlots(['GK', 'DL', 'DCL', 'DCR', 'DR', 'DM', 'MCL', 'MCR', 'AML', 'AMR', 'ST']),
  );
  assert.deepEqual(countOutfieldChannels(blueprint433), { L: 2, C: 6, R: 2 });

  // Verify solved 3-4-2-1 synergy normalizer parity
  const solved3421 = solveBestXi([makeTestPlayer({ id: 'gk', position: 'GK' })], {
    shape: '3-4-2-1',
    includeBTeam: false,
  });
  const solved3421Slots = normalizeSolvedSlotsToSynergySlots(solved3421.startingXI);
  assert.deepEqual(countOutfieldChannels(solved3421Slots), countOutfieldChannels(blueprint3421));

  // Synergy report produces matching channel verdicts for 3-4-2-1 blueprint vs solved slots
  const blueprint3421WithRoles = normalizeBlueprintStartersToSynergySlots(
    FORMATION_PRESETS['3-4-2-1'].map((tpl, slotIndex) => ({
      slotIndex,
      position: tpl.slotId,
      inPossessionRole: tpl.defaultIpRole,
      outOfPossessionRole: tpl.defaultOopRole,
    })),
  );
  const blueprintSynergy = evaluateTacticalSynergy({ slots: blueprint3421WithRoles });
  const solvedSynergy = evaluateTacticalSynergy({ slots: solved3421Slots });
  assert.deepEqual(blueprintSynergy.channels, solvedSynergy.channels);

  // Unrecognized code defaults to C
  assert.deepEqual(inferBlueprintLineupFlanks(['UNKNOWN_CODE']), ['C']);
});

test('R685: ratings-only goalkeepers have cross-engine parity across fm27RoleMatcher, formationRanker, and bestXiSolver', () => {
  const gkIpRole = IN_POSSESSION_ROLES.find((r) => r.positionGroup === 'Goalkeeper')!;
  const gkOopRole = OUT_OF_POSSESSION_ROLES.find((r) => r.positionGroup === 'Goalkeeper')!;
  const cbIpRole = IN_POSSESSION_ROLES.find((r) => r.positionGroup === 'Centre-Back')!;
  assert.ok(gkIpRole && gkOopRole && cbIpRole);

  const textGk = makeTestPlayer({
    id: 'gk-text',
    name: 'Text GK',
    position: 'GK',
    positionRatings: { GK: 20 },
  });
  const ratingsOnlyGk = makeTestPlayer({
    id: 'gk-ratings-only',
    name: 'Ratings-Only GK',
    position: '',
    positionRatings: { GK: 20 },
  });

  // 1. fm27RoleMatcher.scorePlayerForFm27Role
  assert.equal(
    scorePlayerForFm27Role(ratingsOnlyGk, gkIpRole),
    scorePlayerForFm27Role(textGk, gkIpRole),
  );
  assert.equal(
    scorePlayerForFm27Role(ratingsOnlyGk, gkOopRole),
    scorePlayerForFm27Role(textGk, gkOopRole),
  );
  assert.equal(
    scorePlayerForFm27Role(ratingsOnlyGk, cbIpRole),
    scorePlayerForFm27Role(textGk, cbIpRole),
  );

  // 2. fm27RoleMatcher.scorePlayerPureVisibleAttributeFit (including backward-compat without positionRatings)
  const ratingsOnlyPure = scorePlayerPureVisibleAttributeFit(ratingsOnlyGk, gkIpRole);
  const textPure = scorePlayerPureVisibleAttributeFit(textGk, gkIpRole);
  assert.ok(ratingsOnlyPure !== null);
  assert.deepEqual(ratingsOnlyPure, textPure);
  assert.equal(scorePlayerPureVisibleAttributeFit(ratingsOnlyGk, cbIpRole), null);

  const legacyTextOnlyPure = scorePlayerPureVisibleAttributeFit(
    { position: 'GK', attributes: textGk.attributes },
    gkIpRole,
  );
  assert.ok(legacyTextOnlyPure !== null);
  assert.equal(
    scorePlayerPureVisibleAttributeFit({ position: 'GK', attributes: textGk.attributes }, cbIpRole),
    null,
  );

  // 3. bestXiSolver.evaluatePlayerForSlot
  assert.deepEqual(
    evaluatePlayerForSlot(ratingsOnlyGk, 'Goalkeeper', gkIpRole.name, gkOopRole.name, 'C'),
    evaluatePlayerForSlot(textGk, 'Goalkeeper', gkIpRole.name, gkOopRole.name, 'C'),
  );

  // 4. formationRanker.auditStartersForRetraining isolates ratings-only GK even if placed in an outfield slot
  const candidates = auditStartersForRetraining([
    {
      slotId: 'DC',
      label: 'DC',
      positionGroup: 'Centre-Back',
      flank: 'C',
      x: 50,
      y: 78,
      ipRole: cbIpRole.name,
      oopRole: 'Covering Centre-Back',
      player: ratingsOnlyGk,
      ipFitPct: 20,
      oopFitPct: 20,
      combinedFitPct: 20,
      isNaturalPosition: false,
      warnings: [],
    },
  ]);
  assert.deepEqual(candidates, []);
});

test('R685: legacy partial-rating strikers receive ST/STC fallback in dualPhaseRoleEngine without fabricating non-striker positions', () => {
  const legacyStriker = makeTestPlayer({
    id: 'st-legacy',
    name: 'Legacy Striker',
    position: 'ST (C)',
    positionRatings: { AML: 14, AMC: 12 },
  });

  const resolved = resolvePlayerPositionRatingsWithLegacyStrikerFallback(legacyStriker);
  assert.equal(resolved['ST'], 20);
  assert.equal(resolved['STC'], 20);
  assert.equal(resolved['AML'], 14);
  assert.equal(resolved['AMC'], 12);
  assert.equal(resolved['MC'], undefined);

  const dualPhase = evaluateDualPhaseRoles(legacyStriker);
  assert.ok(dualPhase.bestInPossession !== null, 'Legacy striker must receive IP roles');
  assert.ok(dualPhase.bestOutOfPossession !== null, 'Legacy striker must receive OOP roles');
  assert.ok(
    dualPhase.topInPossession.some((r) => r.position === 'ST' || r.position === 'STC'),
    'Legacy striker IP roles must include striker roles',
  );
  assert.ok(
    dualPhase.topOutOfPossession.some((r) => r.position === 'ST' || r.position === 'STC'),
    'Legacy striker OOP roles must include striker roles',
  );

  // Secondary striker fallback maps to 15 when ST/STC keys are absent
  const secondaryStriker = makeTestPlayer({
    id: 'st-secondary',
    position: 'AM (L)',
    secondaryPositions: ['ST (C)'],
    positionRatings: { AML: 20 },
  });
  const secondaryResolved = resolvePlayerPositionRatingsWithLegacyStrikerFallback(secondaryStriker);
  assert.equal(secondaryResolved['ST'], 15);
  assert.equal(secondaryResolved['STC'], 15);

  // Explicit low ST rating must NOT be overwritten
  const lowStPlayer = makeTestPlayer({
    id: 'st-low',
    position: 'ST (C)',
    positionRatings: { AML: 20, ST: 8 },
  });
  const lowStResolved = resolvePlayerPositionRatingsWithLegacyStrikerFallback(lowStPlayer);
  assert.equal(lowStResolved['ST'], 8);
  assert.equal(lowStResolved['STC'], 8);

  // Non-striker positions must NOT be fabricated when positionRatings is populated
  const nonStrikerPartial = makeTestPlayer({
    id: 'mc-partial',
    position: 'M (C)',
    positionRatings: { AML: 20 },
  });
  const nonStrikerResolved =
    resolvePlayerPositionRatingsWithLegacyStrikerFallback(nonStrikerPartial);
  assert.equal(nonStrikerResolved['MC'], undefined);
  assert.equal(nonStrikerResolved['ST'], undefined);
});
