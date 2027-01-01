import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyCustomSlotOverrides,
  buildSlotWarnings,
  buildSuspensionLookup,
  solveBestXi,
  solveBestXiBatch,
  evaluatePlayerForSlot,
  FORMATION_PRESETS,
  FORMATION_PRESET_KEYS,
  type FormationPresetKey,
  isSuspensionActiveForCompetition,
  buildLineupFromSavedTactic,
  computeDurabilityProfile,
  resolveNaturalPositionRatingsForSlot,
  buildRoleOnlyCustomSlotsKey,
  extractRoleOnlyCustomSlots,
  parseRoleOnlyCustomSlotsKey,
} from './bestXiSolver.ts';
import { PlayerRecord } from '../types/fm27.ts';
import {
  IN_POSSESSION_ROLES,
  OUT_OF_POSSESSION_ROLES,
  isRoleEligibleForPositionGroup,
} from './fm27RoleMatcher.ts';
import { buildRoleWeightKey } from './roleAttributeFit.ts';

function makePlayer(
  id: string,
  name: string,
  position: string,
  overrides: Partial<PlayerRecord> = {},
): PlayerRecord {
  return {
    id,
    uid: Number(id.replace(/\D/g, '')) || 1,
    number: 1,
    name,
    position,
    secondaryPositions: [],
    apps: '10',
    minutes: 900,
    rating: 7.1,
    goals: 0,
    xG: 0,
    xGPer90: 0,
    assists: 0,
    xA: 0,
    xAPer90: 0,
    drbPer90: 0,
    prPassesPer90: 0,
    hdrPct: 50,
    intPer90: 1,
    tckPct: 75,
    personality: 'Balanced',
    age: 24,
    ability: 3.5,
    potential: 4.0,
    condition: 95,
    sharpness: 95,
    expires: '2028-06-30',
    nation: 'Belgium',
    wagePw: 1000,
    status: 'Starter',
    attributes: {
      pace: 13,
      acceleration: 13,
      stamina: 13,
      jumpingReach: 12,
      determination: 13,
      passing: 13,
      finishing: 12,
      tackling: 12,
      firstTouch: 13,
      decisions: 13,
      workRate: 13,
      offTheBall: 13,
      handling: position.includes('GK') ? 14 : 2,
      reflexes: position.includes('GK') ? 15 : 2,
      aerialReach: position.includes('GK') ? 14 : 2,
      commandOfArea: position.includes('GK') ? 13 : 2,
      communication: position.includes('GK') ? 13 : 2,
      positioning: 13,
      concentration: 13,
      agility: 13,
    },
    ipRole: 'Central Midfielder',
    oopRole: 'Pressing Central Midfielder',
    notes: '',
    ...overrides,
  };
}

function buildFullSquad(): PlayerRecord[] {
  return [
    makePlayer('p1', 'GK One', 'GK', { ability: 4.0, positionRatings: { GK: 20 } }),
    makePlayer('p2', 'GK Two', 'GK', { ability: 3.0, positionRatings: { GK: 18 } }),
    makePlayer('p3', 'RB One', 'DR', { positionRatings: { DR: 20 } }),
    makePlayer('p4', 'CB One', 'DC', { positionRatings: { DC: 20 } }),
    makePlayer('p5', 'CB Two', 'DC', { positionRatings: { DC: 19 } }),
    makePlayer('p6', 'LB One', 'DL', { positionRatings: { DL: 20 } }),
    makePlayer('p7', 'DM One', 'DM', { positionRatings: { DM: 20 } }),
    makePlayer('p8', 'CM One', 'MC', { positionRatings: { MC: 20 } }),
    makePlayer('p9', 'CM Two', 'MC', { positionRatings: { MC: 19 } }),
    makePlayer('p10', 'RW One', 'AMR', { positionRatings: { AMR: 20 } }),
    makePlayer('p11', 'LW One', 'AML', { positionRatings: { AML: 20 } }),
    makePlayer('p12', 'ST One', 'ST', { positionRatings: { ST: 20 } }),
    // Bench / B-Team
    makePlayer('p13', 'RB Two', 'DR', { ability: 2.5, positionRatings: { DR: 17 } }),
    makePlayer('p14', 'CB Three', 'DC', { ability: 2.5, positionRatings: { DC: 17 } }),
    makePlayer('p15', 'CB Four', 'DC', { ability: 2.4, positionRatings: { DC: 16 } }),
    makePlayer('p16', 'LB Two', 'DL', { ability: 2.5, positionRatings: { DL: 17 } }),
    makePlayer('p17', 'DM Two', 'DM', { ability: 2.5, positionRatings: { DM: 17 } }),
    makePlayer('p18', 'CM Three', 'MC', { ability: 2.5, positionRatings: { MC: 17 } }),
    makePlayer('p19', 'CM Four', 'MC', { ability: 2.4, positionRatings: { MC: 16 } }),
    makePlayer('p20', 'RW Two', 'AMR', { ability: 2.5, positionRatings: { AMR: 17 } }),
    makePlayer('p21', 'LW Two', 'AML', { ability: 2.5, positionRatings: { AML: 17 } }),
    makePlayer('p22', 'ST Two', 'ST', { ability: 2.5, positionRatings: { ST: 17 } }),
  ];
}

test('solveBestXi produces deterministic Starting XI and non-overlapping Rotated B-Team', () => {
  const squad = buildFullSquad();
  const res1 = solveBestXi(squad, { shape: '4-3-3 DM Wide' });
  const res2 = solveBestXi(squad, { shape: '4-3-3 DM Wide' });

  assert.equal(res1.startingXI.length, 11);
  assert.equal(res1.rotatedBTeam.length, 11);

  const xiIds = res1.startingXI.map((s) => s.player?.id);
  const bIds = res1.rotatedBTeam.map((s) => s.player?.id);
  assert.deepEqual(
    xiIds,
    res2.startingXI.map((s) => s.player?.id),
  );

  // No overlap between Starting XI and B-Team
  for (const id of xiIds) {
    assert.ok(id);
    assert.equal(bIds.includes(id), false);
  }

  // GK slot gets GK One, B-Team GK slot gets GK Two
  const gkSlot = res1.startingXI.find((s) => s.slotId === 'GK');
  const bGkSlot = res1.rotatedBTeam.find((s) => s.slotId === 'GK');
  assert.equal(gkSlot?.player?.id, 'p1');
  assert.equal(bGkSlot?.player?.id, 'p2');
});

test('solveBestXi respects excludeInjured, excludeSuspended (via activeSuspensions), and minCondition', () => {
  const squad = buildFullSquad();
  squad[0].status = 'Injured'; // GK One injured
  squad[11].condition = 72; // ST One below 80% matchday floor

  const result = solveBestXi(squad, {
    shape: '4-3-3 DM Wide',
    excludeInjured: true,
    excludeSuspended: true,
    minCondition: 80,
    activeSuspensions: [
      {
        playerUid: 7,
        playerName: 'DM One',
        competitionName: 'League',
        matchesRemaining: 1,
        scope: 'league',
        reason: 'Yellow card accumulation',
      },
    ],
  });

  const xiIds = new Set(result.startingXI.map((s) => s.player?.id));
  assert.equal(xiIds.has('p1'), false, 'Injured GK One must be excluded');
  assert.equal(xiIds.has('p7'), false, 'Suspended DM One must be excluded');
  assert.equal(xiIds.has('p12'), false, 'Low-condition ST One must be excluded');
  assert.equal(
    result.startingXI.find((s) => s.slotId === 'GK')?.player?.id,
    'p2',
    'Healthy GK Two should take GK slot',
  );
  assert.equal(result.excludedPlayers.length, 3);
});

test('solveBestXi never places an outfielder in GK when a GK is available, and falls back only when zero GKs exist', () => {
  const onlyOutfield = buildFullSquad().filter((p) => !p.position.includes('GK'));
  const resNoGk = solveBestXi(onlyOutfield, { shape: '4-4-2' });
  const gkSlotNoGk = resNoGk.startingXI.find((s) => s.slotId === 'GK');
  assert.ok(gkSlotNoGk?.player, 'Fallback outfielder assigned only when zero GKs exist');

  // Even a low-rated GK must take GK ahead of a 5-star outfielder
  const weakGk = makePlayer('gk-weak', 'Youth GK', 'GK', {
    ability: 1.0,
    positionRatings: { GK: 15 },
    attributes: {
      pace: 5,
      acceleration: 5,
      stamina: 5,
      jumpingReach: 5,
      determination: 5,
      passing: 5,
      finishing: 1,
      tackling: 1,
      firstTouch: 5,
      decisions: 5,
      workRate: 5,
      offTheBall: 5,
      handling: 6,
      reflexes: 6,
    },
  });
  const resWithGk = solveBestXi([weakGk, ...onlyOutfield], { shape: '3-4-2-1' });
  assert.equal(resWithGk.startingXI.find((s) => s.slotId === 'GK')?.player?.id, 'gk-weak');
});

test('all 4 preset formations have 11 slots', () => {
  for (const key of Object.keys(FORMATION_PRESETS) as Array<keyof typeof FORMATION_PRESETS>) {
    assert.equal(FORMATION_PRESETS[key].length, 11, `${key} should have 11 slots`);
  }
});

test('solveBestXi enforces >= 15/20 positional familiarity gate for ST, RW/LW, and DM even when unnatural players have higher attributes', () => {
  const squad = buildFullSquad();
  // Add an elite CB (20/20 DC, 1/20 ST) with maxed attacking attributes — must NOT displace natural ST
  const eliteCb = makePlayer('cb-super', 'Super CB', 'DC', {
    ability: 5.0,
    positionRatings: { DC: 20, ST: 1, DM: 1, AMR: 1, AML: 1 },
    attributes: {
      pace: 20,
      acceleration: 20,
      stamina: 20,
      jumpingReach: 20,
      determination: 20,
      passing: 20,
      finishing: 20,
      tackling: 20,
      firstTouch: 20,
      decisions: 20,
      workRate: 20,
      offTheBall: 20,
    },
  });

  const res = solveBestXi([...squad, eliteCb], { shape: '4-3-3 DM Wide' });
  const stSlot = res.startingXI.find((s) => s.slotId === 'ST');
  const dmSlot = res.startingXI.find((s) => s.slotId === 'DM');
  const rwSlot = res.startingXI.find((s) => s.slotId === 'AMR');
  const lwSlot = res.startingXI.find((s) => s.slotId === 'AML');

  assert.equal(stSlot?.isNaturalPosition, true, 'ST must be a natural striker (>= 15/20)');
  assert.notEqual(stSlot?.player?.id, 'cb-super', 'Super CB must not be placed at ST');
  assert.equal(dmSlot?.isNaturalPosition, true, 'DM must be a natural DM (>= 15/20)');
  assert.equal(rwSlot?.isNaturalPosition, true, 'RW must be a natural winger (>= 15/20)');
  assert.equal(lwSlot?.isNaturalPosition, true, 'LW must be a natural winger (>= 15/20)');
});

test('solveBestXi respects left vs right flanks for full-backs and wingers', () => {
  const squad = buildFullSquad().filter((p) => !['DR', 'DL', 'AMR', 'AML'].includes(p.position));
  const pureRb = makePlayer('rb-only', 'Pure RB', 'DR', {
    ability: 4.5,
    positionRatings: { DR: 20, DL: 1 },
  });
  const pureLb = makePlayer('lb-only', 'Pure LB', 'DL', {
    ability: 3.5,
    positionRatings: { DL: 20, DR: 1 },
  });
  const pureRw = makePlayer('rw-only', 'Pure RW', 'AMR', {
    ability: 4.5,
    positionRatings: { AMR: 20, AML: 1 },
  });
  const pureLw = makePlayer('lw-only', 'Pure LW', 'AML', {
    ability: 3.5,
    positionRatings: { AML: 20, AMR: 1 },
  });

  const res = solveBestXi([...squad, pureRb, pureLb, pureRw, pureLw], {
    shape: '4-3-3 DM Wide',
  });
  assert.equal(res.startingXI.find((s) => s.slotId === 'DR')?.player?.id, 'rb-only');
  assert.equal(res.startingXI.find((s) => s.slotId === 'DL')?.player?.id, 'lb-only');
  assert.equal(res.startingXI.find((s) => s.slotId === 'AMR')?.player?.id, 'rw-only');
  assert.equal(res.startingXI.find((s) => s.slotId === 'AML')?.player?.id, 'lw-only');
});

test('Cup-only suspensions (e.g. Croky Cup) do NOT exclude players from League matches, but DO exclude them from Cup matches', () => {
  const cupBan = {
    playerUid: 8,
    playerName: 'CM One',
    matchesRemaining: 1,
    competitionName: 'Croky Cup',
    scope: 'cup' as const,
    reason: 'Red Card',
  };

  assert.equal(isSuspensionActiveForCompetition(cupBan, 'Eerste Nationale VV'), false);
  assert.equal(isSuspensionActiveForCompetition(cupBan, 'Croky Cup'), true);
  assert.equal(isSuspensionActiveForCompetition(cupBan, null), true);

  const squad = buildFullSquad();
  const leagueXi = solveBestXi(squad, {
    shape: '4-3-3 DM Wide',
    excludeSuspended: true,
    activeSuspensions: [cupBan],
    nextCompetitionName: 'Eerste Nationale VV',
  });
  const leagueIds = new Set(leagueXi.startingXI.map((s) => s.player?.id));
  assert.equal(leagueIds.has('p8'), true, 'Cup-banned CM One must be eligible in league');

  const cupXi = solveBestXi(squad, {
    shape: '4-3-3 DM Wide',
    excludeSuspended: true,
    activeSuspensions: [cupBan],
    nextCompetitionName: 'Croky Cup',
  });
  const cupIds = new Set(cupXi.startingXI.map((s) => s.player?.id));
  assert.equal(cupIds.has('p8'), false, 'Cup-banned CM One must be excluded in Croky Cup');
});

test('AMC-only attacking midfielder (AMC:20, MC:2) does NOT displace natural MC:20 starters in 4-3-3 DM Wide', () => {
  const squad = buildFullSquad();
  const amcOnly = makePlayer('p99', 'Visar Shala', 'AM (RC), ST (C)', {
    ability: 4.5,
    positionRatings: { AMC: 20, AMR: 18, ST: 15, MC: 2 },
    attributes: {
      pace: 14,
      acceleration: 14,
      stamina: 11,
      jumpingReach: 7,
      determination: 14,
      passing: 15,
      finishing: 14,
      tackling: 4,
      firstTouch: 15,
      decisions: 13,
      workRate: 8,
      offTheBall: 15,
    },
  });

  const res = solveBestXi([...squad, amcOnly], { shape: '4-3-3 DM Wide' });
  const cmIds = res.startingXI
    .filter((s) => s.slotId === 'MCR' || s.slotId === 'MCL')
    .map((s) => s.player?.id);
  assert.equal(
    cmIds.includes('p99'),
    false,
    `AMC-only (MC:2) must not be placed in 4-3-3 CM slots, got ${cmIds.join(', ')}`,
  );
});

test('buildLineupFromSavedTactic maps live .fm save XI onto pitch slots', () => {
  const squad = buildFullSquad();
  const savedTactic = {
    index: 0,
    name: '433 Counter Positive',
    styleName: 'Counter',
    mentality: 'Positive',
    inPossessionFormation: '4-3-3 DM Wide',
    outOfPossessionFormation: '4-3-3 DM Wide',
    slots: [
      { slotIndex: 0, position: 'GK', playerUid: 1, playerName: squad[0].name },
      { slotIndex: 1, position: 'DR', playerUid: 2, playerName: squad[1].name },
      { slotIndex: 2, position: 'DCR', playerUid: 3, playerName: squad[2].name },
      { slotIndex: 3, position: 'DCL', playerUid: 4, playerName: squad[3].name },
      { slotIndex: 4, position: 'DL', playerUid: 5, playerName: squad[4].name },
      { slotIndex: 5, position: 'DM', playerUid: 6, playerName: squad[5].name },
      { slotIndex: 6, position: 'MCR', playerUid: 7, playerName: squad[6].name },
      { slotIndex: 7, position: 'MCL', playerUid: 8, playerName: squad[7].name },
      { slotIndex: 8, position: 'AMR', playerUid: 9, playerName: squad[8].name },
      { slotIndex: 9, position: 'AML', playerUid: 10, playerName: squad[9].name },
      { slotIndex: 10, position: 'STC', playerUid: 11, playerName: squad[10].name },
    ],
  };

  const built = buildLineupFromSavedTactic(savedTactic, squad, '4-3-3 DM Wide');
  assert.ok(built, 'Should map live save tactic');
  assert.equal(built.matchedCount, 11);
  assert.equal(built.slots.find((s) => s.slotId === 'ST')?.player?.id, squad[10].id);
  assert.equal(built.slots.find((s) => s.slotId === 'DM')?.player?.id, squad[5].id);
});

test('computeDurabilityProfile scores long-term Stamina, Natural Fitness, Sharpness & Injury-Proneness', () => {
  const ironman = makePlayer('iron', 'Ironman Anchor', 'DM', {
    sharpness: 92,
    attributes: {
      pace: 12,
      acceleration: 12,
      stamina: 16,
      naturalFitness: 15,
      jumpingReach: 12,
      determination: 14,
      passing: 13,
      finishing: 8,
      tackling: 14,
      firstTouch: 12,
      decisions: 13,
      workRate: 15,
      offTheBall: 11,
    },
  });
  const fragile = makePlayer('fragile', 'Fragile Winger', 'AMR', {
    sharpness: 55,
    scoutBadges: ['Injury-Prone'],
    attributes: {
      pace: 15,
      acceleration: 15,
      stamina: 9,
      naturalFitness: 8,
      jumpingReach: 7,
      determination: 10,
      passing: 11,
      finishing: 11,
      tackling: 5,
      firstTouch: 13,
      decisions: 11,
      workRate: 10,
      offTheBall: 13,
    },
  });

  const dIron = computeDurabilityProfile(ironman);
  const dFragile = computeDurabilityProfile(fragile);
  assert.equal(dIron.label, 'Ironman');
  assert.equal(dIron.stamina, 16);
  assert.equal(dIron.naturalFitness, 15);
  assert.equal(dIron.summary, 'Sta 16 · NatFit 15 · Sharp 92%');
  assert.equal(dFragile.label, 'Injury-Prone');
  assert.ok(dIron.score > dFragile.score + 20);
});

test('computeDurabilityProfile returns Unrated and null physicals for missing or zero attributes', () => {
  const missingAttrs = makePlayer('missing', 'Benoit Laurent', 'ST', {
    sharpness: 94,
    attributes: undefined,
  });
  const zeroAttrs = makePlayer('zeros', 'Zero Physicals', 'MC', {
    sharpness: undefined,
    attributes: {
      pace: 12,
      acceleration: 12,
      stamina: 0,
      naturalFitness: 0,
      jumpingReach: 10,
      determination: 10,
      passing: 12,
      finishing: 10,
      tackling: 10,
      firstTouch: 12,
      decisions: 12,
      workRate: 12,
      offTheBall: 12,
    },
  });

  const dMissing = computeDurabilityProfile(missingAttrs);
  assert.equal(dMissing.label, 'Unrated');
  assert.equal(dMissing.stamina, null);
  assert.equal(dMissing.naturalFitness, null);
  assert.equal(dMissing.sharpness, 94);
  assert.equal(dMissing.score, 94);
  assert.equal(dMissing.summary, 'Sta -- · NatFit -- · Sharp 94%');

  const dZero = computeDurabilityProfile(zeroAttrs);
  assert.equal(dZero.label, 'Unrated');
  assert.equal(dZero.stamina, null);
  assert.equal(dZero.naturalFitness, null);
  assert.equal(dZero.sharpness, null);
  assert.equal(dZero.score, 50);
  assert.equal(dZero.summary, 'Sta -- · NatFit -- · Sharp --');
});

test('computeDurabilityProfile handles partial attributes and preserves Injury-Prone / Low Sharpness flags', () => {
  const lowStaOnly = makePlayer('low-sta', 'Low Sta Partial', 'MC', {
    sharpness: 88,
    attributes: {
      pace: 12,
      acceleration: 12,
      stamina: 9,
      naturalFitness: 0,
      jumpingReach: 10,
      determination: 10,
      passing: 12,
      finishing: 10,
      tackling: 10,
      firstTouch: 12,
      decisions: 12,
      workRate: 12,
      offTheBall: 12,
    },
  });
  const highStaOnly = makePlayer('high-sta', 'High Sta Partial', 'MC', {
    sharpness: 88,
    attributes: {
      pace: 12,
      acceleration: 12,
      stamina: 15,
      naturalFitness: 0,
      jumpingReach: 10,
      determination: 10,
      passing: 12,
      finishing: 10,
      tackling: 10,
      firstTouch: 12,
      decisions: 12,
      workRate: 12,
      offTheBall: 12,
    },
  });
  const lowNfOnly = makePlayer('low-nf', 'Low NatFit Partial', 'DC', {
    sharpness: 85,
    attributes: {
      pace: 12,
      acceleration: 12,
      stamina: 0,
      naturalFitness: 8,
      jumpingReach: 12,
      determination: 12,
      passing: 11,
      finishing: 8,
      tackling: 13,
      firstTouch: 11,
      decisions: 12,
      workRate: 12,
      offTheBall: 10,
    },
  });
  const injuryProneMissing = makePlayer('inj-missing', 'Glass Unrated', 'AMR', {
    sharpness: 90,
    scoutBadges: ['Injury-Prone'],
    attributes: undefined,
  });
  const lowSharpMissing = makePlayer('sharp-missing', 'Rusty Unrated', 'ST', {
    sharpness: 55,
    attributes: undefined,
  });
  const validManageLoad = makePlayer('manage-load', 'Low Engine Mid', 'MC', {
    sharpness: 86,
    attributes: {
      pace: 12,
      acceleration: 12,
      stamina: 10,
      naturalFitness: 12,
      jumpingReach: 10,
      determination: 12,
      passing: 13,
      finishing: 10,
      tackling: 11,
      firstTouch: 13,
      decisions: 12,
      workRate: 12,
      offTheBall: 12,
    },
  });

  const dLowSta = computeDurabilityProfile(lowStaOnly);
  assert.equal(dLowSta.label, 'Manage Load');
  assert.equal(dLowSta.stamina, 9);
  assert.equal(dLowSta.naturalFitness, null);
  assert.equal(dLowSta.summary, 'Sta 9 · NatFit -- · Sharp 88%');

  const dHighSta = computeDurabilityProfile(highStaOnly);
  assert.equal(dHighSta.label, 'Durable');
  assert.equal(dHighSta.stamina, 15);
  assert.equal(dHighSta.naturalFitness, null);
  assert.equal(dHighSta.summary, 'Sta 15 · NatFit -- · Sharp 88%');
  assert.ok(dHighSta.score > dLowSta.score);

  const dLowNf = computeDurabilityProfile(lowNfOnly);
  assert.equal(dLowNf.label, 'Manage Load');
  assert.equal(dLowNf.stamina, null);
  assert.equal(dLowNf.naturalFitness, 8);
  assert.equal(dLowNf.summary, 'Sta -- · NatFit 8 · Sharp 85%');

  const dInjMissing = computeDurabilityProfile(injuryProneMissing);
  assert.equal(dInjMissing.label, 'Injury-Prone');
  assert.equal(dInjMissing.stamina, null);
  assert.equal(dInjMissing.naturalFitness, null);
  assert.equal(dInjMissing.summary, 'Sta -- · NatFit -- · Sharp 90% · Injury-Prone');

  const dLowSharp = computeDurabilityProfile(lowSharpMissing);
  assert.equal(dLowSharp.label, 'Low Sharpness');
  assert.equal(dLowSharp.stamina, null);
  assert.equal(dLowSharp.naturalFitness, null);
  assert.equal(dLowSharp.summary, 'Sta -- · NatFit -- · Sharp 55%');

  const dManageLoad = computeDurabilityProfile(validManageLoad);
  assert.equal(dManageLoad.label, 'Manage Load');
  assert.equal(dManageLoad.stamina, 10);
  assert.equal(dManageLoad.naturalFitness, 12);
  assert.equal(dManageLoad.summary, 'Sta 10 · NatFit 12 · Sharp 86%');
});

test('solveBestXi prefers adjacent DM/FB cover at CB instead of putting a pure striker at CB', () => {
  // Remove one CB so only 1 natural CB remains; include an extra DM and an extra ST
  const squad = buildFullSquad().filter((p) => p.id !== 'p4');
  const backupDm = makePlayer('dm-cover', 'Cover DM', 'DM', {
    ability: 3.0,
    positionRatings: { DM: 20, DC: 8, ST: 1 },
  });
  const youthStriker = makePlayer('st-youth', 'Youth Striker', 'ST', {
    ability: 4.5,
    positionRatings: { ST: 20, DC: 1, DM: 1 },
  });

  const res = solveBestXi([...squad, backupDm, youthStriker], {
    shape: '4-3-3 DM Wide',
  });
  const cbIds = res.startingXI
    .filter((s) => s.slotId === 'DCL' || s.slotId === 'DCR')
    .map((s) => s.player?.id);

  assert.equal(
    cbIds.includes('st-youth'),
    false,
    `Pure striker must not be placed at CB when DM/FB cover exists, got ${cbIds.join(', ')}`,
  );
});

function buildDeterministicSquad(size: number): PlayerRecord[] {
  const posPool: Array<{ pos: string; ratings?: Record<string, number> }> = [
    { pos: 'GK', ratings: { GK: 20, DC: 1, MC: 1 } },
    { pos: 'DR', ratings: { DR: 20, WBR: 17, DL: 10, DC: 8, GK: 1 } },
    { pos: 'DL', ratings: { DL: 20, WBL: 17, DR: 10, DC: 8, GK: 1 } },
    { pos: 'DC', ratings: { DC: 20, DM: 13, DR: 9, DL: 9, GK: 1 } },
    { pos: 'DM', ratings: { DM: 20, MC: 17, DC: 13, GK: 1 } },
    { pos: 'MC', ratings: { MC: 20, DM: 15, AMC: 14, GK: 1 } },
    { pos: 'AMC', ratings: { AMC: 20, MC: 14, AMR: 15, AML: 15, ST: 13, GK: 1 } },
    { pos: 'AMR', ratings: { AMR: 20, MR: 18, AML: 14, GK: 1 } },
    { pos: 'AML', ratings: { AML: 20, ML: 18, AMR: 14, GK: 1 } },
    { pos: 'ST', ratings: { ST: 20, AMC: 12, AMR: 11, AML: 11, GK: 1 } },
    { pos: 'D/WB (R)', ratings: { DR: 18, WBR: 20 } }, // omits DL/WBL to exercise fallback
    { pos: 'M (C)', ratings: undefined }, // omits positionRatings to exercise text fallback
  ];

  const players: PlayerRecord[] = [];
  for (let i = 0; i < size; i++) {
    const tpl = i < 3 ? posPool[0] : posPool[(i % (posPool.length - 1)) + 1];
    const base = 10 + ((i * 7) % 9);
    const ratings = tpl.ratings ? { ...tpl.ratings } : undefined;
    players.push(
      makePlayer(`sq-${size}-${i + 1}`, `Squad Player ${i + 1}`, tpl.pos, {
        ability: Number((2.0 + ((i * 13) % 30) / 10).toFixed(1)),
        condition: 75 + ((i * 5) % 25),
        sharpness: 55 + ((i * 11) % 45),
        status: i % 17 === 0 ? 'Surplus' : i % 23 === 0 ? 'Injured' : 'Starter',
        positionRatings: ratings,
        attributes: {
          pace: base,
          acceleration: base,
          stamina: 11 + (i % 7),
          jumpingReach: 10 + (i % 8),
          determination: 12 + (i % 6),
          passing: 11 + ((i * 3) % 8),
          finishing: 10 + ((i * 5) % 9),
          tackling: 10 + ((i * 2) % 8),
          firstTouch: 12 + (i % 6),
          decisions: 12 + ((i * 3) % 6),
          workRate: 11 + (i % 7),
          offTheBall: 11 + ((i * 4) % 7),
          handling: tpl.pos === 'GK' ? 14 + (i % 5) : 2,
          reflexes: tpl.pos === 'GK' ? 15 + (i % 4) : 2,
          aerialReach: tpl.pos === 'GK' ? 14 + (i % 4) : 2,
          commandOfArea: tpl.pos === 'GK' ? 13 + (i % 5) : 2,
          communication: tpl.pos === 'GK' ? 13 + (i % 5) : 2,
          positioning: 11 + (i % 7),
          concentration: 11 + (i % 6),
          agility: 11 + (i % 7),
        },
      }),
    );
  }
  return players;
}

test('solveBestXi maintains exact slot score parity and deterministic outputs across all 4 formations and 25 to 120 player squads', () => {
  const shapes = Object.keys(FORMATION_PRESETS) as FormationPresetKey[];
  for (const size of [25, 60, 120]) {
    const squad = buildDeterministicSquad(size);
    for (const shape of shapes) {
      const res1 = solveBestXi(squad, { shape, minCondition: 80 });
      const res2 = solveBestXi(squad, { shape, minCondition: 80 });

      assert.deepEqual(
        res1.startingXI.map((s) => ({
          slotId: s.slotId,
          id: s.player?.id ?? null,
          ip: s.ipFitPct,
          oop: s.oopFitPct,
          comb: s.combinedFitPct,
          nat: s.isNaturalPosition,
        })),
        res2.startingXI.map((s) => ({
          slotId: s.slotId,
          id: s.player?.id ?? null,
          ip: s.ipFitPct,
          oop: s.oopFitPct,
          comb: s.combinedFitPct,
          nat: s.isNaturalPosition,
        })),
      );
      assert.deepEqual(
        res1.rotatedBTeam.map((s) => s.player?.id ?? null),
        res2.rotatedBTeam.map((s) => s.player?.id ?? null),
      );
      assert.deepEqual(
        res1.excludedPlayers.map((e) => e.player.id),
        res2.excludedPlayers.map((e) => e.player.id),
      );
      assert.equal(res1.averageFitPct, res2.averageFitPct);

      // Every assigned slot must match a fresh standalone evaluatePlayerForSlot call
      for (const slot of [...res1.startingXI, ...res1.rotatedBTeam]) {
        if (!slot.player) continue;
        const standalone = evaluatePlayerForSlot(
          slot.player,
          slot.positionGroup,
          slot.ipRole,
          slot.oopRole,
          slot.flank,
        );
        assert.equal(slot.ipFitPct, standalone.ipFitPct);
        assert.equal(slot.oopFitPct, standalone.oopFitPct);
        assert.equal(slot.combinedFitPct, standalone.combinedFitPct);
        assert.equal(slot.isNaturalPosition, standalone.isNaturalPosition);
      }
    }
  }
});

test('evaluatePlayerForSlot isolates flanks when opposite-flank keys are omitted on populated positionRatings', () => {
  const omittedLeftKey = makePlayer('fb-omit', 'Omitted Left', 'DR', {
    positionRatings: { DR: 20 },
  });
  const explicitLowLeft = makePlayer('fb-low', 'Low Left', 'DR', {
    positionRatings: { DR: 20, DL: 1 },
  });

  const omitScoreLeft = evaluatePlayerForSlot(
    omittedLeftKey,
    'Full-Back / Wing-Back',
    'Full-Back',
    'Holding Full-Back',
    'L',
  );
  const omitScoreRight = evaluatePlayerForSlot(
    omittedLeftKey,
    'Full-Back / Wing-Back',
    'Full-Back',
    'Holding Full-Back',
    'R',
  );
  const lowScore = evaluatePlayerForSlot(
    explicitLowLeft,
    'Full-Back / Wing-Back',
    'Full-Back',
    'Holding Full-Back',
    'L',
  );

  // When DL/WBL is omitted on a populated { DR: 20 } map, flank-aware lookup must NOT leak DR -> DL
  assert.equal(omitScoreLeft.isNaturalPosition, false);
  assert.equal(omitScoreRight.isNaturalPosition, true);
  // When DL is explicitly 1/20, flank-aware lookup returns 1/20 -> not natural
  assert.equal(lowScore.isNaturalPosition, false);
});

test('solveBestXi picks a competent left-back ahead of a pure right-back with sparse { DR: 20 } ratings', () => {
  const baseAttrs = makePlayer('base', 'Base', 'DR').attributes;
  const squad = [
    makePlayer('gk', 'Keeper', 'GK', { positionRatings: { GK: 20 } }),
    makePlayer('rb-star', 'Elite Right Back', 'DR', {
      ability: 4.5,
      positionRatings: { DR: 20 },
      attributes: {
        ...baseAttrs,
        pace: 18,
        acceleration: 18,
        stamina: 18,
        tackling: 18,
        positioning: 18,
      },
    }),
    makePlayer('rb-spare', 'Spare Right Back', 'DR', {
      ability: 4.0,
      positionRatings: { DR: 20 },
      attributes: {
        ...baseAttrs,
        pace: 17,
        acceleration: 17,
        stamina: 17,
        tackling: 17,
        positioning: 17,
      },
    }),
    makePlayer('lb-competent', 'Competent Left Back', 'DL', {
      ability: 3.0,
      positionRatings: { DL: 16 },
      attributes: {
        ...baseAttrs,
        pace: 13,
        acceleration: 13,
        stamina: 13,
        tackling: 13,
        positioning: 13,
      },
    }),
    makePlayer('dc1', 'CB 1', 'DC', { positionRatings: { DC: 20 } }),
    makePlayer('dc2', 'CB 2', 'DC', { positionRatings: { DC: 20 } }),
    makePlayer('dm1', 'DM 1', 'DM', { positionRatings: { DM: 20 } }),
    makePlayer('dm2', 'DM 2', 'DM', { positionRatings: { DM: 20 } }),
    makePlayer('aml', 'LW', 'AML', { positionRatings: { AML: 20 } }),
    makePlayer('amc', 'CAM', 'AMC', { positionRatings: { AMC: 20 } }),
    makePlayer('amr', 'RW', 'AMR', { positionRatings: { AMR: 20 } }),
    makePlayer('st', 'Striker', 'ST', { positionRatings: { ST: 20 } }),
  ];

  const result = solveBestXi(squad, { shape: '4-2-3-1 DM AM Wide' });
  const lbSlot = result.startingXI.find(
    (s) => s.positionGroup.includes('Full-Back') && s.flank === 'L',
  );
  assert.ok(lbSlot, 'Expected a left-back slot in 4-2-3-1');
  assert.equal(lbSlot.player?.id, 'lb-competent');
  assert.equal(lbSlot.isNaturalPosition, true);
});

test('solveBestXi indexes positionRatings at most once per player and memoizes (player, slot) evaluations across the swap loop', () => {
  const baseSquad = buildDeterministicSquad(40);
  const ratingOwnKeysCounts = new Map<string, number>();
  const attrReadCounts = new Map<string, number>();

  const instrumentedSquad = baseSquad.map((player) => {
    const wrappedRatings = player.positionRatings
      ? new Proxy(player.positionRatings, {
          ownKeys(target) {
            ratingOwnKeysCounts.set(player.id, (ratingOwnKeysCounts.get(player.id) ?? 0) + 1);
            return Reflect.ownKeys(target);
          },
        })
      : undefined;

    const wrappedAttrs = new Proxy(player.attributes, {
      get(target, prop, receiver) {
        if (typeof prop === 'string') {
          attrReadCounts.set(player.id, (attrReadCounts.get(player.id) ?? 0) + 1);
        }
        return Reflect.get(target, prop, receiver);
      },
    });

    return {
      ...player,
      positionRatings: wrappedRatings,
      attributes: wrappedAttrs,
    };
  });

  const result = solveBestXi(instrumentedSquad, { shape: '4-2-3-1 DM AM Wide' });
  assert.equal(result.startingXI.length, 11);
  assert.equal(result.rotatedBTeam.length, 11);

  // Each player's positionRatings object must be enumerated at most once across both XI and B-Team passes
  for (const player of instrumentedSquad) {
    const scans = ratingOwnKeysCounts.get(player.id) ?? 0;
    assert.ok(scans <= 1, `Expected <= 1 positionRatings scan for ${player.id}, got ${scans}`);
  }

  // With 11 slots and memoized (player, slot) scoring, even if a player were evaluated
  // against every single slot once (IP + OOP roles, ~25 attrs/slot + durability reads),
  // attribute reads stay strictly bounded well below an unmemoized 20-pass swap loop.
  for (const player of instrumentedSquad) {
    const reads = attrReadCounts.get(player.id) ?? 0;
    assert.ok(
      reads <= 400,
      `Expected memoized attribute reads <= 400 for ${player.id}, got ${reads}`,
    );
  }
});

test('solveBestXi caches are strictly ephemeral per call and reflect mutated PlayerRecord inputs immediately', () => {
  const squad = buildFullSquad();
  const res1 = solveBestXi(squad, { shape: '4-3-3 DM Wide' });
  assert.equal(res1.startingXI.find((s) => s.slotId === 'ST')?.player?.id, 'p12');

  // Mutate p12 in place to become Surplus with low ST familiarity and verify next solve reflects it
  const striker = squad.find((p) => p.id === 'p12')!;
  striker.status = 'Surplus';
  striker.positionRatings = { ST: 1, DC: 20 };

  const res2 = solveBestXi(squad, { shape: '4-3-3 DM Wide' });
  assert.equal(
    res2.startingXI.find((s) => s.slotId === 'ST')?.player?.id,
    'p22',
    'Mutated PlayerRecord must not read stale data from prior solveBestXi calls',
  );
});

test('R229: buildLineupFromSavedTactic skips fallback solveBestXi on 11/11 match and still fills partial 7/11 tactics', () => {
  const squad = buildFullSquad();
  const benchPositionRatingReads = new Map<string, number>();

  const instrumentedSquad = squad.map((player) => {
    const isBench = Number(player.id.replace(/\D/g, '')) >= 13;
    if (!isBench || !player.positionRatings) return player;
    return {
      ...player,
      positionRatings: new Proxy(player.positionRatings, {
        ownKeys(target) {
          benchPositionRatingReads.set(
            player.id,
            (benchPositionRatingReads.get(player.id) ?? 0) + 1,
          );
          return Reflect.ownKeys(target);
        },
      }),
    };
  });

  const fullSlots = [
    {
      slotIndex: 0,
      position: 'GK',
      playerName: 'GK One',
      inPossessionRole: 'No-Nonsense Goalkeeper',
    },
    { slotIndex: 1, position: 'DR', playerName: 'RB One' },
    { slotIndex: 2, position: 'DC', playerName: 'CB One' },
    { slotIndex: 3, position: 'DC', playerName: 'CB Two' },
    { slotIndex: 4, position: 'DL', playerName: 'LB One' },
    { slotIndex: 5, position: 'DM', playerName: 'DM One' },
    { slotIndex: 6, position: 'MC', playerName: 'CM One' },
    { slotIndex: 7, position: 'MC', playerName: 'CM Two' },
    { slotIndex: 8, position: 'AMR', playerName: 'RW One' },
    { slotIndex: 9, position: 'AML', playerName: 'LW One' },
    { slotIndex: 10, position: 'ST', playerName: 'ST One' },
  ];

  const fullResult = buildLineupFromSavedTactic(
    {
      index: 0,
      name: 'Full XI',
      styleName: 'Balanced',
      mentality: 'Positive',
      inPossessionFormation: '4-3-3 DM Wide',
      outOfPossessionFormation: '4-3-3 DM Wide',
      slots: fullSlots,
    },
    instrumentedSquad,
    '4-3-3 DM Wide',
  );
  assert.ok(fullResult);
  assert.equal(fullResult.matchedCount, 11);
  assert.equal(fullResult.slots.length, 11);
  assert.equal(fullResult.slots.filter((s) => s.player !== null).length, 11);
  // Bench players must never be touched by fallback solveBestXi when all 11 slots already matched
  assert.equal(
    benchPositionRatingReads.size,
    0,
    `Expected 0 bench positionRatings scans on 11/11 match, got ${benchPositionRatingReads.size}`,
  );

  // Partial 7/11 saved tactic must still invoke fallback solveBestXi for the remaining 4 slots
  const partialResult = buildLineupFromSavedTactic(
    {
      index: 1,
      name: 'Partial XI',
      styleName: 'Balanced',
      mentality: 'Positive',
      inPossessionFormation: '4-3-3 DM Wide',
      outOfPossessionFormation: '4-3-3 DM Wide',
      slots: fullSlots.slice(0, 7),
    },
    instrumentedSquad,
    '4-3-3 DM Wide',
  );
  assert.ok(partialResult);
  assert.equal(partialResult.matchedCount, 7);
  assert.equal(partialResult.slots.length, 11);
  const assignedIds = partialResult.slots
    .map((s) => s.player?.id)
    .filter((id): id is string => Boolean(id));
  assert.equal(assignedIds.length, 11);
  assert.equal(
    new Set(assignedIds).size,
    11,
    'Partial fallback must not duplicate assigned players',
  );
  assert.ok(
    benchPositionRatingReads.size > 0,
    'Partial 7/11 saved tactic should invoke fallback solveBestXi over remaining squad',
  );
});

test('R229: role-only customSlots helpers ignore playerId edits and react to ipRole, oopRole, and slot order changes', () => {
  const baseSlots = [
    {
      slotId: 'MC_L',
      ipRole: 'Deep-Lying Playmaker',
      oopRole: 'Pressing Central Midfielder',
      playerId: 'p8',
    },
    { slotId: 'ST', playerId: 'p12' },
  ];
  const playerOnlyEdit = [
    {
      slotId: 'MC_L',
      ipRole: 'Deep-Lying Playmaker',
      oopRole: 'Pressing Central Midfielder',
      playerId: 'p18',
    },
    { slotId: 'ST', playerId: 'p22' },
    { slotId: 'GK', playerId: 'p2' },
  ];

  const baseKey = buildRoleOnlyCustomSlotsKey(baseSlots);
  const playerEditKey = buildRoleOnlyCustomSlotsKey(playerOnlyEdit);
  assert.equal(playerEditKey, baseKey, 'playerId-only edits must keep role-only key identical');

  const parsed = parseRoleOnlyCustomSlotsKey(baseKey);
  assert.deepEqual(parsed, extractRoleOnlyCustomSlots(baseSlots));
  assert.deepEqual(parsed, [
    { slotId: 'MC_L', ipRole: 'Deep-Lying Playmaker', oopRole: 'Pressing Central Midfielder' },
  ]);

  // Changing ipRole or oopRole or clearing a role must change the key
  const ipChangedKey = buildRoleOnlyCustomSlotsKey([
    {
      slotId: 'MC_L',
      ipRole: 'Box-to-Box Midfielder',
      oopRole: 'Pressing Central Midfielder',
      playerId: 'p8',
    },
  ]);
  assert.notEqual(ipChangedKey, baseKey);

  const oopClearedKey = buildRoleOnlyCustomSlotsKey([
    { slotId: 'MC_L', ipRole: 'Deep-Lying Playmaker', playerId: 'p8' },
  ]);
  assert.notEqual(oopClearedKey, baseKey);

  // Reordering role slots must change the key
  const orderA = buildRoleOnlyCustomSlotsKey([
    { slotId: 'MC_L', ipRole: 'Deep-Lying Playmaker' },
    { slotId: 'MC_R', ipRole: 'Box-to-Box Midfielder' },
  ]);
  const orderB = buildRoleOnlyCustomSlotsKey([
    { slotId: 'MC_R', ipRole: 'Box-to-Box Midfielder' },
    { slotId: 'MC_L', ipRole: 'Deep-Lying Playmaker' },
  ]);
  assert.notEqual(orderA, orderB);

  // Empty / playerId-only arrays collapse to empty key
  assert.equal(buildRoleOnlyCustomSlotsKey([]), '');
  assert.equal(buildRoleOnlyCustomSlotsKey([{ slotId: 'ST', playerId: 'p12' }]), '');
  assert.deepEqual(parseRoleOnlyCustomSlotsKey(''), []);
});

test('R517: all 77 built-in FORMATION_PRESETS slots assign catalog-backed, position-eligible IP and OOP roles', () => {
  const ipByName = new Map(IN_POSSESSION_ROLES.map((r) => [r.name, r]));
  const oopByName = new Map(OUT_OF_POSSESSION_ROLES.map((r) => [r.name, r]));

  const presetKeys = Object.keys(FORMATION_PRESETS) as FormationPresetKey[];
  let totalSlots = 0;

  for (const key of presetKeys) {
    const slots = FORMATION_PRESETS[key];
    assert.equal(slots.length, 11, `Preset ${key} must define 11 slots`);
    totalSlots += slots.length;

    for (const slot of slots) {
      const ipRole = ipByName.get(slot.defaultIpRole);
      assert.ok(
        ipRole,
        `${key} ${slot.slotId}: defaultIpRole "${slot.defaultIpRole}" must exist in IN_POSSESSION_ROLES`,
      );
      assert.equal(
        isRoleEligibleForPositionGroup(ipRole, slot.positionGroup),
        true,
        `${key} ${slot.slotId}: defaultIpRole "${slot.defaultIpRole}" must be eligible for "${slot.positionGroup}"`,
      );

      const oopRole = oopByName.get(slot.defaultOopRole);
      assert.ok(
        oopRole,
        `${key} ${slot.slotId}: defaultOopRole "${slot.defaultOopRole}" must exist in OUT_OF_POSSESSION_ROLES`,
      );
      assert.equal(
        isRoleEligibleForPositionGroup(oopRole, slot.positionGroup),
        true,
        `${key} ${slot.slotId}: defaultOopRole "${slot.defaultOopRole}" must be eligible for "${slot.positionGroup}"`,
      );
    }
  }

  assert.equal(totalSlots, 77, 'Expected 77 total slots across all 7 built-in formation presets');

  // Verify specific R517 preset alignments
  const mcr442 = FORMATION_PRESETS['4-4-2'].find((s) => s.slotId === 'MCR');
  const mcr3421 = FORMATION_PRESETS['3-4-2-1'].find((s) => s.slotId === 'MCR');
  const amc4231 = FORMATION_PRESETS['4-2-3-1 DM AM Wide'].find((s) => s.slotId === 'AMC');
  const dml4231 = FORMATION_PRESETS['4-2-3-1 DM AM Wide'].find((s) => s.slotId === 'DML');
  assert.equal(mcr442?.defaultIpRole, 'Midfield Playmaker');
  assert.equal(mcr3421?.defaultIpRole, 'Midfield Playmaker');
  assert.equal(amc4231?.defaultIpRole, 'Advanced Playmaker');
  assert.equal(dml4231?.defaultIpRole, 'Deep-Lying Playmaker');
});

test('R560: solveBestXi excludes trialists with "On trial" reason while keeping incoming loans eligible', () => {
  const clubSquad: PlayerRecord[] = [
    makePlayer('gk1', 'Club Keeper', 'GK', { ability: 3.0 }),
    makePlayer('rb1', 'Club RB', 'D (R)', { ability: 3.0 }),
    makePlayer('cb1', 'Club CB1', 'D (C)', { ability: 3.0 }),
    makePlayer('cb2', 'Club CB2', 'D (C)', { ability: 3.0 }),
    makePlayer('lb1', 'Club LB', 'D (L)', { ability: 3.0 }),
    makePlayer('dm1', 'Club DM', 'DM', { ability: 3.0 }),
    makePlayer('cm1', 'Club CM1', 'M (C)', { ability: 3.0 }),
    makePlayer('cm2', 'Club CM2', 'M (C)', { ability: 3.0 }),
    makePlayer('rw1', 'Club RW', 'AM (R)', { ability: 3.0 }),
    makePlayer('lw1', 'Club LW', 'AM (L)', { ability: 3.0 }),
    makePlayer('st1', 'Loan Striker', 'ST (C)', { ability: 3.5, onLoan: true }),
    makePlayer('st2', 'Backup Striker', 'ST (C)', { ability: 2.5 }),
    makePlayer('trial1', 'Star Trialist', 'ST (C)', {
      ability: 4.5,
      potential: 4.5,
      onTrial: true,
      attributes: {
        pace: 18,
        acceleration: 18,
        stamina: 18,
        jumpingReach: 17,
        determination: 18,
        passing: 17,
        finishing: 19,
        tackling: 10,
        firstTouch: 18,
        decisions: 18,
        workRate: 18,
        offTheBall: 19,
      },
    }),
  ];

  const solved = solveBestXi(clubSquad, { shape: '4-3-3 DM Wide' });
  const xiIds = solved.startingXI.map((s) => s.player?.id).filter(Boolean);
  const bTeamIds = solved.rotatedBTeam.map((s) => s.player?.id).filter(Boolean);

  assert.equal(xiIds.includes('trial1'), false, 'Trialist must not enter startingXI');
  assert.equal(bTeamIds.includes('trial1'), false, 'Trialist must not enter rotatedBTeam');
  assert.equal(xiIds.includes('st1'), true, 'Incoming loan player must remain eligible');

  const excludedTrialist = solved.excludedPlayers.find((e) => e.player.id === 'trial1');
  assert.ok(excludedTrialist, 'Trialist must appear in excludedPlayers');
  assert.ok(excludedTrialist.reasons.includes('On trial'));

  // Explicit opt-in override still allows evaluating trialists when requested
  const withTrialists = solveBestXi(clubSquad, {
    shape: '4-3-3 DM Wide',
    excludeTrialists: false,
  });
  assert.equal(
    withTrialists.startingXI.some((s) => s.player?.id === 'trial1'),
    true,
  );
});

test('R560: buildLineupFromSavedTactic skips trialists in both saved slots and fallback slots', () => {
  const players: PlayerRecord[] = [
    makePlayer('p1', 'Club Keeper', 'GK', { uid: 101 }),
    makePlayer('p2', 'Club RB', 'D (R)', { uid: 102 }),
    makePlayer('p3', 'Club CB1', 'D (C)', { uid: 103 }),
    makePlayer('p4', 'Club CB2', 'D (C)', { uid: 104 }),
    makePlayer('p5', 'Club LB', 'D (L)', { uid: 105 }),
    makePlayer('p6', 'Club DM', 'DM', { uid: 106 }),
    makePlayer('p7', 'Club CM1', 'M (C)', { uid: 107 }),
    makePlayer('p8', 'Club CM2', 'M (C)', { uid: 108 }),
    makePlayer('p9', 'Club RW', 'AM (R)', { uid: 109 }),
    makePlayer('p10', 'Club LW', 'AM (L)', { uid: 110 }),
    makePlayer('p11', 'Club ST', 'ST (C)', { uid: 111, ability: 2.5 }),
    makePlayer('trial-saved', 'Saved Trialist', 'AM (R)', {
      uid: 201,
      ability: 4.5,
      onTrial: true,
    }),
    makePlayer('trial-fb', 'Fallback Trialist', 'ST (C)', {
      uid: 202,
      ability: 4.5,
      onTrial: true,
    }),
  ];

  const savedTactic = {
    index: 0,
    name: 'Test 4-3-3',
    styleName: 'Custom',
    formation: '4-3-3 DM Wide',
    mentality: 'Positive',
    slots: [
      { slotIndex: 0, position: 'GK', playerUid: 101, playerName: 'Club Keeper' },
      { slotIndex: 1, position: 'DR', playerUid: 102, playerName: 'Club RB' },
      { slotIndex: 2, position: 'DCR', playerUid: 103, playerName: 'Club CB1' },
      { slotIndex: 3, position: 'DCL', playerUid: 104, playerName: 'Club CB2' },
      { slotIndex: 4, position: 'DL', playerUid: 105, playerName: 'Club LB' },
      { slotIndex: 5, position: 'DM', playerUid: 106, playerName: 'Club DM' },
      { slotIndex: 6, position: 'MCR', playerUid: 107, playerName: 'Club CM1' },
      { slotIndex: 7, position: 'MCL', playerUid: 108, playerName: 'Club CM2' },
      { slotIndex: 8, position: 'AMR', playerUid: 201, playerName: 'Saved Trialist' },
    ],
  };

  const result = buildLineupFromSavedTactic(savedTactic, players, '4-3-3 DM Wide');
  assert.ok(result);
  const assignedIds = result.slots.map((s) => s.player?.id).filter(Boolean);
  assert.equal(assignedIds.includes('trial-saved'), false);
  assert.equal(assignedIds.includes('trial-fb'), false);
  assert.equal(assignedIds.includes('p9'), true);
  assert.equal(assignedIds.includes('p11'), true);
});

test('R560: evaluatePlayerForSlot recognizes slash-chained compound flank strings without positionRatings', () => {
  const naturalCases: Array<{
    position: string;
    positionGroup: string;
    ipRole: string;
    oopRole: string;
    flank: 'L' | 'R';
  }> = [
    {
      position: 'D/M (L)',
      positionGroup: 'Full-Back / Wing-Back',
      ipRole: 'Wing-Back',
      oopRole: 'Holding Full-Back',
      flank: 'L',
    },
    {
      position: 'D/WB/M (R)',
      positionGroup: 'Full-Back / Wing-Back',
      ipRole: 'Wing-Back',
      oopRole: 'Holding Full-Back',
      flank: 'R',
    },
    {
      position: 'D/AM (L)',
      positionGroup: 'Full-Back / Wing-Back',
      ipRole: 'Wing-Back',
      oopRole: 'Holding Full-Back',
      flank: 'L',
    },
    {
      position: 'AM/ST (R)',
      positionGroup: 'Wide Midfielder / Winger',
      ipRole: 'Winger',
      oopRole: 'Tracking Winger',
      flank: 'R',
    },
  ];

  for (const tc of naturalCases) {
    const player = makePlayer('compound', 'Compound Flank', tc.position, {
      positionRatings: undefined,
    });
    const score = evaluatePlayerForSlot(player, tc.positionGroup, tc.ipRole, tc.oopRole, tc.flank);
    assert.equal(
      score.isNaturalPosition,
      true,
      `Expected ${tc.position} to be natural for ${tc.positionGroup} (${tc.flank})`,
    );

    const wrongFlank: 'L' | 'R' = tc.flank === 'L' ? 'R' : 'L';
    const wrongFlankScore = evaluatePlayerForSlot(
      player,
      tc.positionGroup,
      tc.ipRole,
      tc.oopRole,
      wrongFlank,
    );
    assert.equal(
      wrongFlankScore.isNaturalPosition,
      false,
      `Expected ${tc.position} to be non-natural on opposite flank (${wrongFlank})`,
    );
    assert.ok(
      score.selectionScore >= wrongFlankScore.selectionScore + 20,
      `Natural fit must avoid the -20 out-of-position penalty for ${tc.position}`,
    );
  }
});

test('R613: solveBestXi treats all-1 positionRatings identically to omitted positionRatings for natural strikers and goalkeepers', () => {
  const allOnes: Record<string, number> = {
    GK: 1,
    DC: 1,
    DL: 1,
    DR: 1,
    WBL: 1,
    WBR: 1,
    DM: 1,
    MC: 1,
    ML: 1,
    MR: 1,
    AMC: 1,
    AML: 1,
    AMR: 1,
    ST: 1,
    STC: 1,
  };

  const makeSquad = (withAllOnes: boolean): PlayerRecord[] =>
    buildFullSquad().map((p) => ({
      ...p,
      positionRatings: withAllOnes ? { ...allOnes } : undefined,
    }));

  const resAllOnes = solveBestXi(makeSquad(true), { shape: '4-2-3-1 DM AM Wide' });
  const resOmitted = solveBestXi(makeSquad(false), { shape: '4-2-3-1 DM AM Wide' });

  const stAllOnes = resAllOnes.startingXI.find((s) => s.positionGroup === 'Striker');
  const stOmitted = resOmitted.startingXI.find((s) => s.positionGroup === 'Striker');
  assert.ok(stAllOnes?.player && stOmitted?.player);
  assert.equal(stAllOnes.player.id, stOmitted.player.id);
  assert.equal(stAllOnes.isNaturalPosition, true);
  assert.equal(stAllOnes.combinedFitPct, stOmitted.combinedFitPct);

  const gkAllOnes = resAllOnes.startingXI.find((s) => s.positionGroup === 'Goalkeeper');
  const gkOmitted = resOmitted.startingXI.find((s) => s.positionGroup === 'Goalkeeper');
  assert.ok(gkAllOnes?.player && gkOmitted?.player);
  assert.equal(gkAllOnes.player.id, gkOmitted.player.id);
  assert.equal(gkAllOnes.isNaturalPosition, true);

  assert.deepEqual(
    resAllOnes.startingXI.map((s) => ({
      slotId: s.slotId,
      playerId: s.player?.id ?? null,
      combinedFitPct: s.combinedFitPct,
      isNaturalPosition: s.isNaturalPosition,
    })),
    resOmitted.startingXI.map((s) => ({
      slotId: s.slotId,
      playerId: s.player?.id ?? null,
      combinedFitPct: s.combinedFitPct,
      isNaturalPosition: s.isNaturalPosition,
    })),
  );
});

test('R664: applyCustomSlotOverrides enforces unique starters, excludes injured/suspended/trialist players, and recomputes combinedFitPct and averageFitPct', async () => {
  const { applyCustomSlotOverrides } = await import('./bestXiSolver.ts');
  const squad = buildFullSquad();
  const injuredSt = makePlayer('inj-st', 'Injured Striker', 'ST (C)', {
    status: 'Injured',
    ability: 4.5,
  });
  const suspendedSt = makePlayer('sus-st', 'Suspended Striker', 'ST (C)', {
    uid: 888,
    ability: 4.5,
  });
  const trialistSt = makePlayer('tri-st', 'Trialist Striker', 'ST (C)', {
    onTrial: true,
    ability: 4.5,
  });
  const benchCb = makePlayer('bench-cb', 'Bench Defender', 'D (C)', {
    ability: 2.5,
    positionRatings: { DC: 18, ST: 2 },
  });
  const allPlayers = [...squad, injuredSt, suspendedSt, trialistSt, benchCb];
  const suspensions = [
    {
      playerUid: 888,
      playerName: 'Suspended Striker',
      competitionName: 'League',
      matchesRemaining: 1,
      scope: 'all' as const,
      reason: 'Red Card',
    },
  ];

  const baseXi = solveBestXi(allPlayers, {
    shape: '4-3-3 DM Wide',
    excludeInjured: true,
    excludeSuspended: true,
    activeSuspensions: suspensions,
    nextCompetitionName: 'League',
  });

  // 1. Ineligible overrides (injured, suspended, trialist) are rejected
  const rejectedXi = applyCustomSlotOverrides(baseXi, allPlayers, {
    customSlots: [
      { slotId: 'ST', playerId: injuredSt.id },
      { slotId: 'AMR', playerId: suspendedSt.id },
      { slotId: 'AML', playerId: trialistSt.id },
    ],
    activeSuspensions: suspensions,
    nextCompetitionName: 'League',
  });
  const rejectedIds = rejectedXi.startingXI.map((s) => s.player?.id);
  assert.equal(rejectedIds.includes(injuredSt.id), false);
  assert.equal(rejectedIds.includes(suspendedSt.id), false);
  assert.equal(rejectedIds.includes(trialistSt.id), false);

  // 2. Moving an existing starter (GK) into ST deduplicates starters and recomputes combinedFitPct + averageFitPct
  const gkSlot = baseXi.startingXI.find((s) => s.slotId === 'GK');
  const stSlotBefore = baseXi.startingXI.find((s) => s.slotId === 'ST');
  assert.ok(gkSlot?.player && stSlotBefore?.player);

  const movedXi = applyCustomSlotOverrides(baseXi, allPlayers, {
    customSlots: [
      { slotId: 'ST', playerId: benchCb.id },
      // Duplicate override targeting benchCb in a second slot must be ignored
      { slotId: 'AMR', playerId: benchCb.id },
    ],
    activeSuspensions: suspensions,
    nextCompetitionName: 'League',
  });
  const movedIds = movedXi.startingXI.map((s) => s.player?.id).filter(Boolean);
  assert.equal(
    new Set(movedIds).size,
    movedIds.length,
    'Starting XI must never contain duplicates',
  );
  const stSlotAfter = movedXi.startingXI.find((s) => s.slotId === 'ST');
  assert.equal(stSlotAfter?.player?.id, benchCb.id);
  assert.ok(
    stSlotAfter!.combinedFitPct < stSlotBefore.combinedFitPct,
    `Expected out-of-position CB at ST (${stSlotAfter!.combinedFitPct}) < natural ST (${stSlotBefore.combinedFitPct})`,
  );
  const expectedAvg = Math.round(
    movedXi.startingXI.reduce((sum, s) => sum + s.combinedFitPct, 0) / movedXi.startingXI.length,
  );
  assert.equal(movedXi.averageFitPct, expectedAvg);

  // 3. Moving an existing starter from one slot to another refills their old slot cleanly without duplicating them
  const existingStarter = baseXi.startingXI.find((s) => s.slotId === 'DCR')?.player;
  assert.ok(existingStarter);
  const swappedXi = applyCustomSlotOverrides(baseXi, allPlayers, {
    customSlots: [{ slotId: 'ST', playerId: existingStarter.id }],
    activeSuspensions: suspensions,
    nextCompetitionName: 'League',
  });
  const swappedIds = swappedXi.startingXI.map((s) => s.player?.id).filter(Boolean);
  assert.equal(
    new Set(swappedIds).size,
    swappedIds.length,
    'Moving an existing starter to another slot must not duplicate them',
  );
  assert.equal(swappedXi.startingXI.find((s) => s.slotId === 'ST')?.player?.id, existingStarter.id);
  assert.notEqual(
    swappedXi.startingXI.find((s) => s.slotId === 'DCR')?.player?.id,
    existingStarter.id,
  );
});

test('solveBestXiBatch and includeBTeam: false match single-shape solveBestXi with empty rotatedBTeam', () => {
  const squad: PlayerRecord[] = [
    makePlayer('gk1', 'Keeper 1', 'GK', { ability: 4.0 }),
    makePlayer('gk2', 'Keeper 2', 'GK', { ability: 3.0 }),
    makePlayer('dr1', 'Right Back 1', 'D (R)', { ability: 3.8 }),
    makePlayer('dr2', 'Right Back 2', 'D/WB (R)', { ability: 3.2 }),
    makePlayer('dc1', 'Center Back 1', 'D (C)', { ability: 4.1 }),
    makePlayer('dc2', 'Center Back 2', 'D (C)', { ability: 3.9 }),
    makePlayer('dc3', 'Center Back 3', 'D (C)', { ability: 3.5 }),
    makePlayer('dl1', 'Left Back 1', 'D (L)', { ability: 3.7 }),
    makePlayer('dl2', 'Left Back 2', 'D/WB (L)', { ability: 3.1 }),
    makePlayer('dm1', 'Anchor DM', 'DM', { ability: 4.0 }),
    makePlayer('mc1', 'Midfielder 1', 'M (C)', { ability: 4.2 }),
    makePlayer('mc2', 'Midfielder 2', 'M (C)', { ability: 3.8 }),
    makePlayer('mc3', 'Midfielder 3', 'M (C)', { ability: 3.4 }),
    makePlayer('amc1', 'Playmaker', 'AM (C)', { ability: 4.0 }),
    makePlayer('amr1', 'Right Winger', 'AM (R)', { ability: 3.9 }),
    makePlayer('aml1', 'Left Winger', 'AM (L)', { ability: 3.8 }),
    makePlayer('st1', 'Striker 1', 'ST (C)', { ability: 4.3 }),
    makePlayer('st2', 'Striker 2', 'ST (C)', { ability: 3.6 }),
    makePlayer('inj1', 'Injured Mid', 'M (C)', { ability: 4.5, status: 'Injured' }),
  ];

  // Empty shapes returns empty array
  assert.deepEqual(solveBestXiBatch(squad, []), []);

  // Single-shape includeBTeam: false skips B-Team while preserving startingXI parity
  const singleWithB = solveBestXi(squad, { shape: '4-3-3 DM Wide' });
  const singleNoB = solveBestXi(squad, { shape: '4-3-3 DM Wide', includeBTeam: false });
  assert.ok(singleWithB.rotatedBTeam.length > 0);
  assert.deepEqual(singleNoB.rotatedBTeam, []);
  assert.deepEqual(singleNoB.startingXI, singleWithB.startingXI);
  assert.equal(singleNoB.averageFitPct, singleWithB.averageFitPct);
  assert.deepEqual(singleNoB.excludedPlayers, singleWithB.excludedPlayers);

  // Batch solve across all 7 formations matches individual solveBestXi calls
  const batchNoB = solveBestXiBatch(squad, FORMATION_PRESET_KEYS, { includeBTeam: false });
  const batchWithB = solveBestXiBatch(squad, FORMATION_PRESET_KEYS, { includeBTeam: true });
  assert.equal(batchNoB.length, FORMATION_PRESET_KEYS.length);
  assert.equal(batchWithB.length, FORMATION_PRESET_KEYS.length);

  for (let i = 0; i < FORMATION_PRESET_KEYS.length; i += 1) {
    const shape = FORMATION_PRESET_KEYS[i]!;
    const expected = solveBestXi(squad, { shape });
    assert.deepEqual(batchNoB[i]!.startingXI, expected.startingXI);
    assert.equal(batchNoB[i]!.averageFitPct, expected.averageFitPct);
    assert.deepEqual(batchNoB[i]!.excludedPlayers, expected.excludedPlayers);
    assert.deepEqual(batchNoB[i]!.rotatedBTeam, []);

    assert.deepEqual(batchWithB[i]!.startingXI, expected.startingXI);
    assert.deepEqual(batchWithB[i]!.rotatedBTeam, expected.rotatedBTeam);
    assert.equal(batchWithB[i]!.averageFitPct, expected.averageFitPct);
  }
});

test('R685: buildLineupFromSavedTactic fills vacant AML slot via vacant-only fallback and preserves custom role overrides', () => {
  const squad = buildFullSquad();
  const hybridForward = makePlayer('hybrid-fwd', 'Hybrid Forward', 'ST (C), AM (L)', {
    ability: 4.4,
    positionRatings: { ST: 20, STC: 20, AML: 18 },
    attributes: {
      finishing: 17,
      composure: 16,
      offTheBall: 17,
      dribbling: 16,
      pace: 17,
      acceleration: 17,
      crossing: 15,
      technique: 16,
      passing: 14,
      decisions: 15,
      workRate: 15,
    },
  });
  // Only 10 starters + Hybrid Forward (no other eligible winger) so full-formation fallback
  // would place Hybrid Forward at ST and leave AML vacant.
  const tenStarterNames = new Set([
    'GK One',
    'RB One',
    'CB One',
    'CB Two',
    'LB One',
    'DM One',
    'CM One',
    'CM Two',
    'RW One',
    'ST One',
  ]);
  const tenStarters = squad.filter((p) => tenStarterNames.has(p.name));
  const minimalSquad = [...tenStarters, hybridForward];

  const savedTactic = {
    index: 0,
    name: '10 Matched + Vacant AML',
    styleName: 'Balanced',
    mentality: 'Positive',
    inPossessionFormation: '4-3-3 DM Wide',
    outOfPossessionFormation: '4-3-3 DM Wide',
    slots: [
      { slotIndex: 0, position: 'GK', playerName: 'GK One' },
      { slotIndex: 1, position: 'DR', playerName: 'RB One' },
      { slotIndex: 2, position: 'DCR', playerName: 'CB One' },
      { slotIndex: 3, position: 'DCL', playerName: 'CB Two' },
      { slotIndex: 4, position: 'DL', playerName: 'LB One' },
      { slotIndex: 5, position: 'DM', playerName: 'DM One' },
      { slotIndex: 6, position: 'MCR', playerName: 'CM One' },
      { slotIndex: 7, position: 'MCL', playerName: 'CM Two' },
      { slotIndex: 8, position: 'AMR', playerName: 'RW One' },
      { slotIndex: 9, position: 'AML', playerName: 'Missing Winger' },
      { slotIndex: 10, position: 'ST', playerName: 'ST One' },
    ],
  };

  const result = buildLineupFromSavedTactic(savedTactic, minimalSquad, '4-3-3 DM Wide', {
    customSlots: [{ slotId: 'AML', ipRole: 'Inside Forward', oopRole: 'Tracking Winger' }],
  });
  assert.ok(result);
  assert.equal(result.matchedCount, 10);
  const amlSlot = result.slots.find((s) => s.slotId === 'AML');
  assert.ok(amlSlot);
  assert.equal(amlSlot.player?.id, 'hybrid-fwd');
  assert.equal(amlSlot.ipRole, 'Inside Forward');
  assert.equal(amlSlot.oopRole, 'Tracking Winger');
  assert.equal(result.slots.find((s) => s.slotId === 'ST')?.player?.name, 'ST One');
});

test('R685: buildLineupFromSavedTactic resolves standard canonical aliases and preserves side-specific preferences', () => {
  const squad = [
    makePlayer('p-gk', 'Keeper', 'GK'),
    makePlayer('p-rwb', 'Right Wingback', 'D/WB (R)'),
    makePlayer('p-cb1', 'Centre Back One', 'D (C)'),
    makePlayer('p-cb2', 'Centre Back Two', 'D (C)'),
    makePlayer('p-lwb', 'Left Wingback', 'D/WB (L)'),
    makePlayer('p-cdm1', 'Anchor One', 'DM'),
    makePlayer('p-cdm2', 'Anchor Two', 'DM'),
    makePlayer('p-rw', 'Right Winger', 'AM (R)'),
    makePlayer('p-cam', 'Number Ten', 'AM (C)'),
    makePlayer('p-lw', 'Left Winger', 'AM (L)'),
    makePlayer('p-cf', 'Center Forward', 'ST (C)'),
  ];

  const aliasTactic = {
    index: 0,
    name: '4-2-3-1 Aliases',
    styleName: 'Balanced',
    mentality: 'Positive',
    inPossessionFormation: '4-2-3-1 DM AM Wide',
    outOfPossessionFormation: '4-2-3-1 DM AM Wide',
    slots: [
      { slotIndex: 0, position: 'GK', playerName: 'Keeper' },
      { slotIndex: 1, position: 'RWB', playerName: 'Right Wingback' },
      { slotIndex: 2, position: 'CB', playerName: 'Centre Back One' },
      { slotIndex: 3, position: 'CB', playerName: 'Centre Back Two' },
      { slotIndex: 4, position: 'LWB', playerName: 'Left Wingback' },
      { slotIndex: 5, position: 'CDM', playerName: 'Anchor One' },
      { slotIndex: 6, position: 'CDM', playerName: 'Anchor Two' },
      { slotIndex: 7, position: 'RW', playerName: 'Right Winger' },
      { slotIndex: 8, position: 'CAM', playerName: 'Number Ten' },
      { slotIndex: 9, position: 'LW', playerName: 'Left Winger' },
      { slotIndex: 10, position: 'CF', playerName: 'Center Forward' },
    ],
  };

  const aliasResult = buildLineupFromSavedTactic(aliasTactic, squad, '4-2-3-1 DM AM Wide');
  assert.ok(aliasResult);
  assert.equal(aliasResult.matchedCount, 11);
  assert.equal(aliasResult.slots.filter((s) => s.player !== null).length, 11);

  // Side-specific codes (RCB, LCB, RCM, LCM) must still map to their preferred side slots first
  const sidedSquad = buildFullSquad();
  const sidedResult = buildLineupFromSavedTactic(
    {
      index: 1,
      name: 'Sided 4-3-3',
      styleName: 'Balanced',
      mentality: 'Positive',
      inPossessionFormation: '4-3-3 DM Wide',
      outOfPossessionFormation: '4-3-3 DM Wide',
      slots: [
        { slotIndex: 0, position: 'GK', playerName: 'GK One' },
        { slotIndex: 1, position: 'DR', playerName: 'RB One' },
        { slotIndex: 2, position: 'LCB', playerName: 'CB Two' },
        { slotIndex: 3, position: 'RCB', playerName: 'CB One' },
        { slotIndex: 4, position: 'DL', playerName: 'LB One' },
        { slotIndex: 5, position: 'DM', playerName: 'DM One' },
        { slotIndex: 6, position: 'LCM', playerName: 'CM Two' },
        { slotIndex: 7, position: 'RCM', playerName: 'CM One' },
        { slotIndex: 8, position: 'AMR', playerName: 'RW One' },
        { slotIndex: 9, position: 'AML', playerName: 'LW One' },
        { slotIndex: 10, position: 'ST', playerName: 'ST One' },
      ],
    },
    sidedSquad,
    '4-3-3 DM Wide',
  );
  assert.ok(sidedResult);
  assert.equal(sidedResult.matchedCount, 11);
  assert.equal(sidedResult.slots.find((s) => s.slotId === 'DCL')?.player?.name, 'CB Two');
  assert.equal(sidedResult.slots.find((s) => s.slotId === 'DCR')?.player?.name, 'CB One');
  assert.equal(sidedResult.slots.find((s) => s.slotId === 'MCL')?.player?.name, 'CM Two');
  assert.equal(sidedResult.slots.find((s) => s.slotId === 'MCR')?.player?.name, 'CM One');
});

test('R685: applyCustomSlotOverrides refreshes rotatedBTeam without duplicates and preserves empty rotatedBTeam', () => {
  const squad = buildFullSquad();
  const baseWithB = solveBestXi(squad, { shape: '4-3-3 DM Wide', includeBTeam: true });
  const originalStarterSt = baseWithB.startingXI.find((s) => s.slotId === 'ST')?.player;
  const backupSt = baseWithB.rotatedBTeam.find((s) => s.slotId === 'ST')?.player;
  assert.ok(originalStarterSt);
  assert.ok(backupSt);
  assert.notEqual(originalStarterSt.id, backupSt.id);

  const promoted = applyCustomSlotOverrides(baseWithB, squad, {
    customSlots: [{ slotId: 'ST', playerId: backupSt.id }],
  });

  const xiIds = new Set(
    promoted.startingXI.map((s) => s.player?.id).filter((id): id is string => Boolean(id)),
  );
  const bIds = new Set(
    promoted.rotatedBTeam.map((s) => s.player?.id).filter((id): id is string => Boolean(id)),
  );
  assert.ok(xiIds.has(backupSt.id), 'Promoted backup striker must be in startingXI');
  assert.ok(!bIds.has(backupSt.id), 'Promoted backup striker must be removed from rotatedBTeam');
  for (const id of xiIds) {
    assert.ok(!bIds.has(id), `Player ${id} must not be duplicated in startingXI and rotatedBTeam`);
  }
  assert.ok(
    bIds.has(originalStarterSt.id),
    'Displaced starter must become eligible and appear in rotatedBTeam',
  );

  // When rotatedBTeam is empty (includeBTeam: false), keep it empty
  const baseNoB = solveBestXi(squad, { shape: '4-3-3 DM Wide', includeBTeam: false });
  assert.deepEqual(baseNoB.rotatedBTeam, []);
  const overriddenNoB = applyCustomSlotOverrides(baseNoB, squad, {
    customSlots: [{ slotId: 'ST', playerId: backupSt.id }],
  });
  assert.deepEqual(overriddenNoB.rotatedBTeam, []);
  assert.equal(overriddenNoB.startingXI.find((s) => s.slotId === 'ST')?.player?.id, backupSt.id);
});

test('R738: evaluatePlayerForSlot drops wrong-flank combinedFitPct below 55 when positionRatings is absent', () => {
  const pureLeftBack = makePlayer('r738-lb', 'Pure Left Back', 'D (L)', {
    positionRatings: undefined,
    attributes: {
      pace: 15,
      acceleration: 15,
      stamina: 15,
      workRate: 15,
      tackling: 15,
      marking: 15,
      positioning: 14,
      anticipation: 14,
      concentration: 14,
      crossing: 15,
      dribbling: 14,
      passing: 14,
      firstTouch: 14,
      technique: 14,
      decisions: 14,
      offTheBall: 14,
    },
  });

  const leftScore = evaluatePlayerForSlot(
    pureLeftBack,
    'Full-Back / Wing-Back',
    'Full-Back',
    'Full-Back',
    'L',
  );
  const rightScore = evaluatePlayerForSlot(
    pureLeftBack,
    'Full-Back / Wing-Back',
    'Full-Back',
    'Full-Back',
    'R',
  );

  assert.equal(leftScore.isNaturalPosition, true);
  assert.ok(
    leftScore.combinedFitPct >= 75,
    `Expected LB fit >= 75, got ${leftScore.combinedFitPct}`,
  );
  assert.equal(rightScore.isNaturalPosition, false);
  assert.ok(
    rightScore.combinedFitPct < 55,
    `Expected wrong-flank RB combinedFitPct < 55, got ${rightScore.combinedFitPct}`,
  );
});

test('R818: resolveNaturalPositionRatingsForSlot preserves lowercase positionRatings without inflating to 20', () => {
  // Lowercase { st: 10 } is below natural threshold (15) and must NOT inflate to 20
  const lowStOnly = resolveNaturalPositionRatingsForSlot(
    { primaryPosition: 'ST', positionRatings: { st: 10 } },
    'Striker',
    'C',
  );
  assert.equal(lowStOnly, null);

  // When natural in another slot, { st: 10 } must remain 10 for both ST and STC in the returned map
  const lowStWithNaturalWinger = resolveNaturalPositionRatingsForSlot(
    { primaryPosition: 'ST', positionRatings: { st: 10, amr: 18 } },
    'Wide Midfielder / Winger',
    'R',
  );
  assert.ok(lowStWithNaturalWinger !== null);
  assert.equal(lowStWithNaturalWinger.get('ST'), 10);
  assert.equal(lowStWithNaturalWinger.get('STC'), 10);
  assert.equal(lowStWithNaturalWinger.get('AMR'), 18);

  // Lowercase natural striker { st: 16 } preserves exact 16 for both ST and STC
  const naturalSt = resolveNaturalPositionRatingsForSlot(
    { primaryPosition: 'STC', positionRatings: { st: 16 } },
    'Striker',
    'C',
  );
  assert.ok(naturalSt !== null);
  assert.equal(naturalSt.get('ST'), 16);
  assert.equal(naturalSt.get('STC'), 16);

  // Missing primary slot still receives the natural-20 fallback
  const missingPrimary = resolveNaturalPositionRatingsForSlot(
    { primaryPosition: 'ST', positionRatings: { amr: 18 } },
    'Striker',
    'C',
  );
  assert.ok(missingPrimary !== null);
  assert.equal(missingPrimary.get('ST'), 20);
  assert.equal(missingPrimary.get('STC'), 20);
});

test('R818: applyCustomSlotOverrides forwards customRoleWeights identically to displacedSlots and rotatedBTeam', () => {
  const baseSquad = buildFullSquad();
  const backupSt1 = makePlayer('r818-st-b1', 'Custom Weight Striker 1', 'ST', {
    ability: 3.0,
    positionRatings: { ST: 20, STC: 20 },
    attributes: {
      finishing: 18,
      offTheBall: 18,
      composure: 18,
      pace: 16,
      acceleration: 16,
      dribbling: 16,
      firstTouch: 16,
      anticipation: 16,
      // Intentionally low tackling so a custom weight focused on tackling drastically lowers fit
      tackling: 2,
    },
  });
  const backupSt2 = makePlayer('r818-st-b2', 'Custom Weight Striker 2', 'ST', {
    ability: 2.5,
    positionRatings: { ST: 20, STC: 20 },
    attributes: {
      finishing: 16,
      offTheBall: 16,
      composure: 16,
      pace: 15,
      acceleration: 15,
      dribbling: 15,
      firstTouch: 15,
      anticipation: 15,
      tackling: 2,
    },
  });
  const squad = [...baseSquad, backupSt1, backupSt2];

  const baseXi = solveBestXi(squad, { shape: '4-3-3 DM Wide', includeBTeam: true });
  const stSlot = baseXi.startingXI.find((s) => s.slotId === 'ST');
  assert.ok(stSlot);

  const customRoleWeights = {
    [buildRoleWeightKey('in', stSlot.ipRole)]: { tackling: 5.0 },
  };

  const solvedWithWeights = solveBestXi(squad, {
    shape: '4-3-3 DM Wide',
    includeBTeam: true,
    customRoleWeights,
  });

  // Lock backupSt2 at ST so another striker lands in rotatedBTeam ST
  const overridden = applyCustomSlotOverrides(solvedWithWeights, squad, {
    customSlots: [{ slotId: 'ST', playerId: backupSt2.id }],
    customRoleWeights,
  });

  const bTeamSt = overridden.rotatedBTeam.find((s) => s.slotId === 'ST');
  assert.ok(bTeamSt?.player, 'Expected rotatedBTeam ST slot to be filled');

  const expectedBTeamScore = evaluatePlayerForSlot(
    bTeamSt.player,
    bTeamSt.positionGroup,
    bTeamSt.ipRole,
    bTeamSt.oopRole,
    bTeamSt.flank,
    customRoleWeights,
  );
  const defaultUnweightedScore = evaluatePlayerForSlot(
    bTeamSt.player,
    bTeamSt.positionGroup,
    bTeamSt.ipRole,
    bTeamSt.oopRole,
    bTeamSt.flank,
  );

  assert.notEqual(
    expectedBTeamScore.ipFitPct,
    defaultUnweightedScore.ipFitPct,
    'Custom role weights should meaningfully change striker ipFitPct',
  );
  assert.equal(bTeamSt.ipFitPct, expectedBTeamScore.ipFitPct);
  assert.equal(bTeamSt.combinedFitPct, expectedBTeamScore.combinedFitPct);
});

test('R818: computeDurabilityProfile treats missing physicals + sharpness 0 as Unrated while preserving Low Sharpness', () => {
  const unratedZeroSharp = makePlayer('r818-unrated', 'Unrated Zero Sharp', 'MC', {
    sharpness: 0,
    attributes: {},
  });
  const dUnrated = computeDurabilityProfile(unratedZeroSharp);
  assert.equal(dUnrated.label, 'Unrated');
  assert.equal(dUnrated.score, 50);
  assert.equal(dUnrated.sharpness, null);
  assert.equal(dUnrated.stamina, null);
  assert.equal(dUnrated.naturalFitness, null);

  // Decoded physical attributes with sharpness: 0 must still report Low Sharpness
  const decodedZeroSharp = makePlayer('r818-decoded-zero', 'Decoded Zero Sharp', 'MC', {
    sharpness: 0,
    attributes: { stamina: 14, naturalFitness: 14 },
  });
  const dDecodedZero = computeDurabilityProfile(decodedZeroSharp);
  assert.equal(dDecodedZero.label, 'Low Sharpness');
  assert.equal(dDecodedZero.sharpness, 0);

  // Decoded physical attributes with sharpness: 50 must still report Low Sharpness
  const decodedLowSharp = makePlayer('r818-decoded-low', 'Decoded Low Sharp', 'MC', {
    sharpness: 50,
    attributes: { stamina: 15, naturalFitness: 15 },
  });
  const dDecodedLow = computeDurabilityProfile(decodedLowSharp);
  assert.equal(dDecodedLow.label, 'Low Sharpness');
  assert.equal(dDecodedLow.sharpness, 50);

  // Missing physical attributes with positive low sharpness (0 < sharpness < 65) stays Low Sharpness
  const missingAttrsPositiveLowSharp = makePlayer('r818-pos-low', 'Positive Low Sharp', 'MC', {
    sharpness: 50,
    attributes: {},
  });
  const dPosLow = computeDurabilityProfile(missingAttrsPositiveLowSharp);
  assert.equal(dPosLow.label, 'Low Sharpness');
  assert.equal(dPosLow.sharpness, 50);
});

test('R825: solveBestXiWarRoomAndFullFit reuses single solve on fully fit squad and matches dual solveBestXi when injured/suspended players exist', async () => {
  const { solveBestXiWarRoomAndFullFit } = await import('./bestXiSolver.ts');
  const fitSquad = buildFullSquad();

  // 1) Fully fit squad -> single-solve fast path returns exact same object reference
  const fitRes = solveBestXiWarRoomAndFullFit(fitSquad, { shape: '4-3-3 DM Wide' });
  assert.equal(fitRes.reusedSingleSolve, true);
  assert.equal(fitRes.fullFitSolved, fitRes.warRoomSolved);
  assert.deepEqual(
    fitRes.warRoomSolved,
    solveBestXi(fitSquad, { shape: '4-3-3 DM Wide', excludeInjured: true, excludeSuspended: true }),
  );

  // 2) Squad with injured + suspended stars -> shares PreparedSquadSolveContext and matches dual solveBestXi
  const injuredStar = makePlayer('r825-inj', 'Injured Ace', 'ST (C)', {
    status: 'Injured',
    ability: 4.9,
  });
  const suspendedStar = makePlayer('r825-sus', 'Suspended Ace', 'M (C)', {
    uid: 82599,
    ability: 4.9,
  });
  const mixedSquad = [...fitSquad, injuredStar, suspendedStar];
  const suspensions = [
    {
      playerUid: 82599,
      playerName: 'Suspended Ace',
      competitionName: 'Premier League',
      matchesRemaining: 2,
      scope: 'all' as const,
      reason: 'Red Card',
    },
  ];
  const mixedRes = solveBestXiWarRoomAndFullFit(mixedSquad, {
    shape: '4-3-3 DM Wide',
    activeSuspensions: suspensions,
    nextCompetitionName: 'Premier League',
  });
  assert.equal(mixedRes.reusedSingleSolve, false);
  assert.notEqual(mixedRes.fullFitSolved, mixedRes.warRoomSolved);

  const expectedWarRoom = solveBestXi(mixedSquad, {
    shape: '4-3-3 DM Wide',
    excludeInjured: true,
    excludeSuspended: true,
    activeSuspensions: suspensions,
    nextCompetitionName: 'Premier League',
  });
  const expectedFullFit = solveBestXi(mixedSquad, {
    shape: '4-3-3 DM Wide',
    excludeInjured: false,
    excludeSuspended: false,
  });
  assert.deepEqual(mixedRes.warRoomSolved, expectedWarRoom);
  assert.deepEqual(mixedRes.fullFitSolved, expectedFullFit);
});

test('R861: applyCustomSlotOverrides enforces minSharpness, minCondition, excludePlayerIds, and baseline excludedPlayers', () => {
  const baseSquad = buildFullSquad();
  const unfitStar = makePlayer('st_unfit_star', 'Unfit Star Striker', 'STC', {
    ability: 5.0,
    sharpness: 30,
    condition: 95,
    attributes: { finishing: 19, pace: 18, acceleration: 18, offTheBall: 18, composure: 18 },
  });
  const tiredStar = makePlayer('st_tired_star', 'Tired Star Striker', 'STC', {
    ability: 4.9,
    sharpness: 95,
    condition: 55,
    attributes: { finishing: 19, pace: 18, acceleration: 18, offTheBall: 18, composure: 18 },
  });
  const excludedStar = makePlayer('st_excluded_star', 'Manually Excluded Star', 'STC', {
    ability: 4.8,
    sharpness: 95,
    condition: 95,
    attributes: { finishing: 19, pace: 18, acceleration: 18, offTheBall: 18, composure: 18 },
  });
  const squad = [...baseSquad, unfitStar, tiredStar, excludedStar];

  // 1. Commit 30a3cde4 repro: minSharpness 70 excludes st_unfit_star; moving starter ST to DR must not refill ST or B-Team with st_unfit_star
  const baseSharp = solveBestXi(squad, {
    shape: '4-3-3 DM Wide',
    minSharpness: 70,
    minCondition: 80,
    excludePlayerIds: ['st_excluded_star'],
    includeBTeam: true,
  });
  const starterSt = baseSharp.startingXI.find((s) => s.slotId === 'ST')?.player;
  assert.ok(starterSt);
  assert.notEqual(starterSt.id, 'st_unfit_star');
  assert.notEqual(starterSt.id, 'st_tired_star');
  assert.notEqual(starterSt.id, 'st_excluded_star');

  // Even when filter options are omitted on applyCustomSlotOverrides, baseline bestXi.excludedPlayers persist
  const movedWithoutFilterOpts = applyCustomSlotOverrides(baseSharp, squad, {
    customSlots: [{ slotId: 'DR', playerId: starterSt.id }],
  });
  const allPickedWithoutOpts = new Set([
    ...movedWithoutFilterOpts.startingXI.map((s) => s.player?.id).filter(Boolean),
    ...movedWithoutFilterOpts.rotatedBTeam.map((s) => s.player?.id).filter(Boolean),
  ]);
  assert.equal(
    movedWithoutFilterOpts.startingXI.find((s) => s.slotId === 'DR')?.player?.id,
    starterSt.id,
  );
  assert.equal(allPickedWithoutOpts.has('st_unfit_star'), false);
  assert.equal(allPickedWithoutOpts.has('st_tired_star'), false);
  assert.equal(allPickedWithoutOpts.has('st_excluded_star'), false);

  // 2. Direct manual override targeting an excluded player is rejected
  const rejectedManual = applyCustomSlotOverrides(baseSharp, squad, {
    customSlots: [
      { slotId: 'ST', playerId: 'st_unfit_star' },
      { slotId: 'DR', playerId: 'st_tired_star' },
      { slotId: 'DL', playerId: 'st_excluded_star' },
    ],
  });
  assert.equal(rejectedManual, baseSharp);

  // 3. Passing stricter minCondition, minSharpness, and excludePlayerIds directly to applyCustomSlotOverrides
  const baseUnfiltered = solveBestXi(squad, {
    shape: '4-3-3 DM Wide',
    includeBTeam: true,
  });
  const drStarter = baseUnfiltered.startingXI.find((s) => s.slotId === 'DR')?.player;
  assert.ok(drStarter);
  const tightened = applyCustomSlotOverrides(baseUnfiltered, squad, {
    customSlots: [{ slotId: 'DL', playerId: drStarter.id }],
    minSharpness: 70,
    minCondition: 80,
    excludePlayerIds: ['st_excluded_star'],
  });
  const tightenedIds = new Set([
    ...tightened.startingXI.map((s) => s.player?.id).filter(Boolean),
    ...tightened.rotatedBTeam.map((s) => s.player?.id).filter(Boolean),
  ]);
  assert.equal(tightenedIds.has('st_unfit_star'), false);
  assert.equal(tightenedIds.has('st_tired_star'), false);
  assert.equal(tightenedIds.has('st_excluded_star'), false);

  const excludedMap = new Map(tightened.excludedPlayers.map((e) => [e.player.id, e.reasons]));
  assert.ok(excludedMap.get('st_unfit_star')?.some((r) => r.includes('Sharpness')));
  assert.ok(excludedMap.get('st_tired_star')?.some((r) => r.includes('Condition')));
  assert.ok(excludedMap.get('st_excluded_star')?.includes('Manually excluded'));

  // No duplicates across startingXI and rotatedBTeam
  const xiIds = tightened.startingXI.map((s) => s.player?.id).filter(Boolean);
  assert.equal(new Set(xiIds).size, xiIds.length);
  for (const bSlot of tightened.rotatedBTeam) {
    if (bSlot.player) {
      assert.equal(xiIds.includes(bSlot.player.id), false);
    }
  }
});

test('R904: solveBestXi keeps unrated zero-sharpness players eligible under minSharpness while excluding genuinely low-sharpness players', () => {
  const unratedZeroSharpSt = makePlayer('st_unrated_zero', 'Unrated Zero Sharp ST', 'ST', {
    ability: 4.5,
    sharpness: 0,
    positionRatings: { ST: 20 },
    attributes: {},
  });
  const decodedZeroSharpSt = makePlayer('st_decoded_zero', 'Decoded Zero Sharp ST', 'ST', {
    ability: 4.5,
    sharpness: 0,
    positionRatings: { ST: 20 },
    attributes: { stamina: 14 },
  });
  const decodedLowSharpSt = makePlayer('st_decoded_low', 'Decoded Low Sharp ST', 'ST', {
    ability: 4.5,
    sharpness: 45,
    positionRatings: { ST: 20 },
    attributes: { naturalFitness: 13 },
  });
  const missingPhysicalsPositiveLowSharpSt = makePlayer(
    'st_pos_low_no_phys',
    'Missing Phys Low Sharp ST',
    'ST',
    {
      ability: 4.5,
      sharpness: 45,
      positionRatings: { ST: 20 },
      attributes: {},
    },
  );

  assert.equal(computeDurabilityProfile(unratedZeroSharpSt).label, 'Unrated');
  assert.equal(computeDurabilityProfile(unratedZeroSharpSt).sharpness, null);

  const squad = [
    ...buildFullSquad().filter((p) => p.id !== 'p12'),
    unratedZeroSharpSt,
    decodedZeroSharpSt,
    decodedLowSharpSt,
    missingPhysicalsPositiveLowSharpSt,
  ];

  const result = solveBestXi(squad, {
    shape: '4-3-3 DM Wide',
    minSharpness: 60,
  });

  const excludedMap = new Map(result.excludedPlayers.map((e) => [e.player.id, e.reasons]));
  assert.equal(
    excludedMap.has('st_unrated_zero'),
    false,
    'Unrated player with sharpness 0 and missing stamina/naturalFitness must stay eligible',
  );
  assert.deepEqual(excludedMap.get('st_decoded_zero'), ['Sharpness 0% < 60%']);
  assert.deepEqual(excludedMap.get('st_decoded_low'), ['Sharpness 45% < 60%']);
  assert.deepEqual(excludedMap.get('st_pos_low_no_phys'), ['Sharpness 45% < 60%']);
});

test('R968: solveBestXi excludes only suspended duplicate-name UID and buildSlotWarnings avoids undefinedm', () => {
  const suspendedMid = makePlayer('carlos_mid', 'Carlos Silva', 'MC', {
    uid: 101,
    ability: 4.8,
    positionRatings: { MC: 20 },
  });
  const eligibleStriker = makePlayer('carlos_st', 'Carlos Silva', 'ST', {
    uid: 202,
    ability: 4.9,
    positionRatings: { ST: 20 },
  });
  const squad = [...buildFullSquad().filter((p) => p.id !== 'p12'), suspendedMid, eligibleStriker];
  const suspensions = [
    {
      playerUid: 101,
      playerName: 'Carlos Silva',
      competitionName: 'Premier League',
      scope: 'league' as const,
      matchesRemaining: undefined as unknown as number,
      reason: 'Red card',
    },
  ];

  const result = solveBestXi(squad, {
    shape: '4-3-3 DM Wide',
    excludeSuspended: true,
    activeSuspensions: suspensions,
    nextCompetitionName: 'Premier League',
  });

  assert.equal(
    result.startingXI.some((slot) => slot.player?.uid === 202),
    true,
    'Eligible Carlos Silva (uid 202) should start in Best XI',
  );
  assert.equal(
    result.excludedPlayers.some((entry) => entry.player.uid === 202),
    false,
    'Eligible Carlos Silva (uid 202) must not be listed in excludedPlayers',
  );
  assert.equal(
    result.excludedPlayers.some((entry) => entry.player.uid === 101),
    true,
    'Suspended Carlos Silva (uid 101) should be excluded',
  );

  const lookup = buildSuspensionLookup(squad, suspensions, 'Premier League');
  const warnings = buildSlotWarnings(suspendedMid, 'MC', true, { suspensionLookup: lookup });
  assert.ok(warnings.some((w) => w === 'Suspended (Active ban · Premier League)'));
  assert.equal(
    warnings.some((w) => w.includes('undefinedm')),
    false,
  );
});
