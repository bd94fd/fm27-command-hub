/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { PlayerRecord } from '../types/fm27';
import type { DeepTacticRecord } from '../types/fmSave';
import { solveBestXi } from './bestXiSolver';
import {
  applyCustomSlotOverrides,
  buildSwappedCustomSlots,
  buildTacticsReportData,
  resolveActiveSavedTacticIndex,
} from './pitchTacticHelpers';

const makeSquadPlayer = (
  id: string,
  name: string,
  position: string,
  extraAttrs: Record<string, number> = {},
): PlayerRecord =>
  ({
    id,
    name,
    position,
    age: 24,
    ability: 3.5,
    potential: 4.0,
    rating: 7.1,
    goals: 2,
    assists: 2,
    minutes: 900,
    apps: '10',
    wagePw: 1000,
    expires: '30/06/2028',
    nation: 'Belgium',
    status: 'Starter',
    squadUnit: 'First Team',
    attributes: {
      pace: 13,
      acceleration: 13,
      stamina: 13,
      passing: 13,
      tackling: 12,
      marking: 12,
      positioning: 12,
      decisions: 13,
      anticipation: 13,
      finishing: 12,
      offTheBall: 12,
      reflexes: 12,
      handling: 12,
      ...extraAttrs,
    },
  }) as unknown as PlayerRecord;

const sampleSquad: PlayerRecord[] = [
  makeSquadPlayer('p-gk', 'Keeper One', 'GK', { reflexes: 16, handling: 15 }),
  makeSquadPlayer('p-dr', 'Right Back', 'DR', { pace: 15, crossing: 14 }),
  makeSquadPlayer('p-dcr', 'Right Centre Back', 'DC', { tackling: 15, marking: 15 }),
  makeSquadPlayer('p-dcl', 'Left Centre Back', 'DC', { tackling: 14, heading: 15 }),
  makeSquadPlayer('p-dl', 'Left Back', 'DL', { pace: 15, stamina: 15 }),
  makeSquadPlayer('p-dm', 'Anchor Mid', 'DM', { positioning: 15, tackling: 14 }),
  makeSquadPlayer('p-mcr', 'Box Mid', 'MC', { passing: 15, stamina: 15 }),
  makeSquadPlayer('p-mcl', 'Playmaker Mid', 'MC', { passing: 16, vision: 15 }),
  makeSquadPlayer('p-amr', 'Right Winger', 'AMR', { pace: 16, dribbling: 15 }),
  makeSquadPlayer('p-aml', 'Left Winger', 'AML', { pace: 16, finishing: 14 }),
  makeSquadPlayer('p-st', 'Striker Nine', 'ST', { finishing: 16, offTheBall: 15 }),
];

test('resolveActiveSavedTacticIndex clamps negative, non-integer, and out-of-bounds indices', () => {
  const tactics = [
    { name: 'Primary 4-3-3', slots: [] },
    { name: 'Away 4-2-3-1', slots: [] },
    { name: 'Hold Lead 5-3-2', slots: [] },
  ] as unknown as DeepTacticRecord[];

  assert.equal(resolveActiveSavedTacticIndex(undefined, 2), 0);
  assert.equal(resolveActiveSavedTacticIndex([], 1), 0);
  assert.equal(resolveActiveSavedTacticIndex(tactics, -1), 0);
  assert.equal(resolveActiveSavedTacticIndex(tactics, 1.5), 0);
  assert.equal(resolveActiveSavedTacticIndex(tactics, 0), 0);
  assert.equal(resolveActiveSavedTacticIndex(tactics, 1), 1);
  assert.equal(resolveActiveSavedTacticIndex(tactics, 2), 2);
  assert.equal(resolveActiveSavedTacticIndex(tactics, 9), 2);
});

test('buildSwappedCustomSlots atomically swaps playerIds while preserving IP/OOP roles and recalculating fit', () => {
  const solved = solveBestXi(sampleSquad, { shape: '4-3-3 DM Wide' }).startingXI;
  const stBefore = solved.find((s) => s.slotId === 'ST')!;
  const gkBefore = solved.find((s) => s.slotId === 'GK')!;
  assert.ok(stBefore.player && gkBefore.player);

  // Same-slot or unknown slot returns null
  assert.equal(
    buildSwappedCustomSlots({
      activeShape: '4-3-3 DM Wide',
      activeSlots: solved,
      customSlots: [],
      sourceSlotId: 'ST',
      targetSlotId: 'ST',
    }),
    null,
  );
  assert.equal(
    buildSwappedCustomSlots({
      activeShape: '4-3-3 DM Wide',
      activeSlots: solved,
      customSlots: [],
      sourceSlotId: 'ST',
      targetSlotId: 'INVALID',
    }),
    null,
  );

  const swappedCustom = buildSwappedCustomSlots({
    activeShape: '4-3-3 DM Wide',
    activeSlots: solved,
    customSlots: [],
    sourceSlotId: 'ST',
    targetSlotId: 'GK',
  });
  assert.ok(swappedCustom);

  const stCustom = swappedCustom.find((c) => c.slotId === 'ST')!;
  const gkCustom = swappedCustom.find((c) => c.slotId === 'GK')!;
  assert.equal(stCustom.playerId, gkBefore.player.id);
  assert.equal(gkCustom.playerId, stBefore.player.id);
  // Preserves each slot's dual-phase IP/OOP roles
  assert.equal(stCustom.ipRole, stBefore.ipRole);
  assert.equal(stCustom.oopRole, stBefore.oopRole);
  assert.equal(gkCustom.ipRole, gkBefore.ipRole);
  assert.equal(gkCustom.oopRole, gkBefore.oopRole);

  // Live role fit recalculates via evaluatePlayerForSlot
  const applied = applyCustomSlotOverrides(solved, sampleSquad, swappedCustom);
  const stAfter = applied.find((s) => s.slotId === 'ST')!;
  const gkAfter = applied.find((s) => s.slotId === 'GK')!;
  assert.equal(stAfter.player?.id, gkBefore.player.id);
  assert.equal(gkAfter.player?.id, stBefore.player.id);
  assert.equal(stAfter.isNaturalPosition, false);
  assert.equal(gkAfter.isNaturalPosition, false);
  assert.ok(stAfter.combinedFitPct < stBefore.combinedFitPct);
});

test('buildTacticsReportData returns 11 IP/OOP slots, Rest-Defence score, and zero raw CA/PA', () => {
  const report = buildTacticsReportData({
    players: sampleSquad,
    activeShape: '4-3-3 DM Wide',
    customSlots: [],
    presetName: 'Home',
  });

  assert.equal(report.formation, '4-3-3 DM Wide');
  assert.equal(report.presetName, 'Home');
  assert.equal(report.slots.length, 11);
  assert.ok(
    report.restDefenseScore !== null &&
      report.restDefenseScore >= 0 &&
      report.restDefenseScore <= 100,
  );
  assert.ok(report.restDefenseStructure.length > 0);
  for (const slot of report.slots) {
    assert.ok(slot.ipRole.length > 0);
    assert.ok(slot.oopRole.length > 0);
    assert.equal('ca' in slot, false);
    assert.equal('pa' in slot, false);
  }
});

test('buildSwappedCustomSlots returns null when either source or target slot is empty', () => {
  const solved = solveBestXi(sampleSquad, { shape: '4-3-3 DM Wide' }).startingXI;
  const withEmptySt = solved.map((slot) =>
    slot.slotId === 'ST' ? { ...slot, player: null } : slot,
  );

  assert.equal(
    buildSwappedCustomSlots({
      activeShape: '4-3-3 DM Wide',
      activeSlots: withEmptySt,
      customSlots: [],
      sourceSlotId: 'ST',
      targetSlotId: 'GK',
    }),
    null,
  );

  assert.equal(
    buildSwappedCustomSlots({
      activeShape: '4-3-3 DM Wide',
      activeSlots: withEmptySt,
      customSlots: [],
      sourceSlotId: 'GK',
      targetSlotId: 'ST',
    }),
    null,
  );
});

test('InteractivePitchBuilder guards undo drafts by presetId, exits preview mode on preset select, and maintains light-mode contrast', () => {
  const src = readFileSync(
    join(process.cwd(), 'src/components/InteractivePitchBuilder.tsx'),
    'utf8',
  );

  assert.match(
    src,
    /\},\s*\[activeShape,\s*activeTacticPresetId,\s*selectedSavedTacticIndex\]\);/,
    'expected undo/swap/drag cleanup effect to reset on activeShape, activeTacticPresetId, and selectedSavedTacticIndex',
  );
  assert.match(
    src,
    /undoSwapDraft\.presetId !== activeTacticPresetId/,
    'expected handleUndoSwap to guard against cross-preset undo',
  );
  assert.match(
    src,
    /undoResetDraft\.presetId !== activeTacticPresetId/,
    'expected handleUndoResetSlots to guard against cross-preset undo',
  );
  assert.match(
    src,
    /onSelectTacticPreset\(preset\.id\);\s*if \(lineupMode === 'best' \|\| lineupMode === 'bteam'\)/,
    'expected selecting a named preset to exit best/bteam preview mode',
  );
  assert.match(
    src,
    /const handleApplyBestXiToCustom = \(\) => \{[\s\S]*?setUndoSwapDraft\(null\);/,
    'expected handleApplyBestXiToCustom to clear undoSwapDraft',
  );
  assert.match(
    src,
    /const handleResetSlots = \(\) => \{[\s\S]*?setUndoSwapDraft\(null\);/,
    'expected handleResetSlots to clear undoSwapDraft',
  );
  assert.match(
    src,
    /aria-label="Save preset name"[\s\S]*?text-emerald-700 dark:text-emerald-300/,
    'expected preset rename submit button to use light-mode emerald contrast',
  );
});

test('R559: applyCustomSlotOverrides recomputes warnings on manual swaps, clears stale warnings, preserves unassigned warnings, and honors suspension context', () => {
  const solved = solveBestXi(sampleSquad, { shape: '4-3-3 DM Wide' }).startingXI;
  const stBefore = solved.find((s) => s.slotId === 'ST')!;
  assert.equal(stBefore.player?.id, 'p-st');
  assert.deepEqual(stBefore.warnings, []);

  const riskyGk: PlayerRecord = {
    ...makeSquadPlayer('p-risky-gk', 'Injured Surplus Keeper', 'GK', {
      reflexes: 15,
      handling: 14,
    }),
    status: 'Injured',
    contractDetails: {
      promisedPlayingTime: 'Surplus To Requirements',
      releaseClauses: [],
      optionalExtensionYears: 0,
      bonuses: {},
      loanWageContributionPct: 0,
    },
    scoutBadges: ['Injury-Prone'],
    sharpness: 52,
  };
  const squadWithRisky = [...sampleSquad, riskyGk];

  // 1. 3-argument call adds out-of-position, injury, surplus, low sharpness, and injury-prone warnings
  const swappedInRisky = applyCustomSlotOverrides(solved, squadWithRisky, [
    { slotId: 'ST', ipRole: stBefore.ipRole, oopRole: stBefore.oopRole, playerId: riskyGk.id },
  ]);
  const stWithRisky = swappedInRisky.find((s) => s.slotId === 'ST')!;
  assert.equal(stWithRisky.player?.id, riskyGk.id);
  assert.equal(stWithRisky.isNaturalPosition, false);
  assert.ok(
    stWithRisky.warnings.some((w) => w.includes('Out of natural position (GK in ST)')),
    `Expected out-of-position warning, got: ${JSON.stringify(stWithRisky.warnings)}`,
  );
  assert.ok(stWithRisky.warnings.includes('Player is currently injured'));
  assert.ok(stWithRisky.warnings.includes('Marked Surplus To Requirements (Transfer Listed)'));
  assert.ok(stWithRisky.warnings.includes('Low match sharpness (52%)'));
  assert.ok(stWithRisky.warnings.includes('Injury-Prone — manage double-gameweek load'));

  // 2. Swapping a healthy natural striker back into the slot clears all stale warnings
  const swappedBackHealthy = applyCustomSlotOverrides(swappedInRisky, squadWithRisky, [
    { slotId: 'ST', ipRole: stBefore.ipRole, oopRole: stBefore.oopRole, playerId: 'p-st' },
  ]);
  const stHealthy = swappedBackHealthy.find((s) => s.slotId === 'ST')!;
  assert.equal(stHealthy.player?.id, 'p-st');
  assert.equal(stHealthy.isNaturalPosition, true);
  assert.deepEqual(stHealthy.warnings, []);

  // 3. Role-only override on an unassigned slot preserves its unassigned warning
  const withUnassignedSt = solved.map((slot) =>
    slot.slotId === 'ST' ? { ...slot, player: null, warnings: ['Unassigned slot'] } : slot,
  );
  const roleOnlyOverride = applyCustomSlotOverrides(withUnassignedSt, sampleSquad, [
    { slotId: 'ST', ipRole: 'Channel Forward', oopRole: stBefore.oopRole },
  ]);
  const stUnassigned = roleOnlyOverride.find((s) => s.slotId === 'ST')!;
  assert.equal(stUnassigned.player, null);
  assert.equal(stUnassigned.ipRole, 'Channel Forward');
  assert.deepEqual(stUnassigned.warnings, ['Unassigned slot']);

  // 4. Optional 4th parameter computes competition-scoped suspension warnings
  const activeSuspensions = [
    {
      playerUid: 9001,
      playerName: 'Striker Nine',
      matchesRemaining: 2,
      competitionName: 'Eerste Nationale VV',
      reason: 'Yellow card accumulation',
      scope: 'league' as const,
    },
  ];
  const leagueSuspended = applyCustomSlotOverrides(
    swappedInRisky,
    squadWithRisky,
    [{ slotId: 'ST', ipRole: stBefore.ipRole, oopRole: stBefore.oopRole, playerId: 'p-st' }],
    { activeSuspensions, nextCompetitionName: 'Eerste Nationale VV' },
  );
  const stLeague = leagueSuspended.find((s) => s.slotId === 'ST')!;
  assert.deepEqual(stLeague.warnings, ['Suspended (2m · Eerste Nationale VV)']);

  const cupNotSuspended = applyCustomSlotOverrides(
    swappedInRisky,
    squadWithRisky,
    [{ slotId: 'ST', ipRole: stBefore.ipRole, oopRole: stBefore.oopRole, playerId: 'p-st' }],
    { activeSuspensions, nextCompetitionName: 'Belgian Cup' },
  );
  const stCup = cupNotSuspended.find((s) => s.slotId === 'ST')!;
  assert.deepEqual(stCup.warnings, []);
});

test('R887: buildSwappedCustomSlots preserves existing customOverrides, untouched slots, and falls back to customSlots playerIds', () => {
  // Missing slot IDs return null
  assert.equal(
    buildSwappedCustomSlots({
      activeShape: '4-3-3 DM Wide',
      activeSlots: [],
      customSlots: [],
      sourceSlotId: '',
      targetSlotId: 'ST',
    }),
    null,
  );

  // When activeSlots omit players, playerIds and roles resolve from existing customSlots and template defaults
  const swappedFromCustom = buildSwappedCustomSlots({
    activeShape: '4-3-3 DM Wide',
    activeSlots: [],
    customSlots: [
      { slotId: 'ST', ipRole: 'Channel Forward', oopRole: 'Pressing Forward', playerId: 'p-st' },
      { slotId: 'GK', ipRole: 'Sweeper Keeper', oopRole: 'Sweeper Keeper', playerId: 'p-gk' },
      { slotId: 'DM', ipRole: 'Half-Back', oopRole: 'Screening DM', playerId: 'p-dm' },
    ],
    sourceSlotId: 'ST',
    targetSlotId: 'GK',
  });
  assert.ok(swappedFromCustom);
  assert.equal(swappedFromCustom.length, 3);
  assert.deepEqual(
    swappedFromCustom.find((c) => c.slotId === 'DM'),
    { slotId: 'DM', ipRole: 'Half-Back', oopRole: 'Screening DM', playerId: 'p-dm' },
  );
  assert.deepEqual(
    swappedFromCustom.find((c) => c.slotId === 'ST'),
    { slotId: 'ST', ipRole: 'Channel Forward', oopRole: 'Pressing Forward', playerId: 'p-gk' },
  );
  assert.deepEqual(
    swappedFromCustom.find((c) => c.slotId === 'GK'),
    { slotId: 'GK', ipRole: 'Sweeper Keeper', oopRole: 'Sweeper Keeper', playerId: 'p-st' },
  );

  // Template default role fallback when customSlots omit ipRole/oopRole and activeSlots are empty
  const swappedWithTplDefaults = buildSwappedCustomSlots({
    activeShape: '4-3-3 DM Wide',
    activeSlots: [],
    customSlots: [
      { slotId: 'ST', playerId: 'p-st' } as unknown as {
        slotId: string;
        ipRole: string;
        oopRole: string;
        playerId: string;
      },
      { slotId: 'GK', playerId: 'p-gk' } as unknown as {
        slotId: string;
        ipRole: string;
        oopRole: string;
        playerId: string;
      },
    ],
    sourceSlotId: 'ST',
    targetSlotId: 'GK',
  });
  assert.ok(swappedWithTplDefaults);
  assert.ok((swappedWithTplDefaults.find((c) => c.slotId === 'ST')?.ipRole ?? '').length > 0);
  assert.ok((swappedWithTplDefaults.find((c) => c.slotId === 'GK')?.oopRole ?? '').length > 0);
});

test('R887: buildTacticsReportData covers savedTactics reconstruction, team-instruction precedence, unassigned slots, and non-finite ability', () => {
  const savedTactic = {
    name: 'Zelzate High Press',
    mentality: 'Attacking',
    teamInstructions: {
      inPossession: ['Shorter Passing'],
      inTransition: ['Counter-Press'],
      outOfPossession: ['High Press'],
    },
    slots: [
      {
        slotIndex: 0,
        position: 'GK',
        playerName: 'Keeper One',
        inPossessionRole: 'Sweeper Keeper',
        outOfPossessionRole: 'Goalkeeper',
      },
      {
        slotIndex: 10,
        position: 'ST',
        playerName: 'Striker Nine',
        inPossessionRole: 'Channel Forward',
        outOfPossessionRole: 'Pressing Forward',
      },
    ],
  } as unknown as DeepTacticRecord;

  // 1. Saved tactic teamInstructions & mentality used when preset overrides are absent
  const squadWithNanAbility = sampleSquad.map((p) =>
    p.id === 'p-st' ? { ...p, ability: Number.NaN } : p,
  );
  const fromSaved = buildTacticsReportData({
    players: squadWithNanAbility,
    activeShape: '4-3-3 DM Wide',
    customSlots: [],
    presetName: '   ',
    savedTactics: [savedTactic],
    selectedSavedTacticIndex: 0,
  });
  assert.equal(fromSaved.presetName, 'Home');
  assert.equal(fromSaved.mentality, 'Attacking');
  assert.deepEqual(fromSaved.teamInstructions, {
    inPossession: ['Shorter Passing'],
    inTransition: ['Counter-Press'],
    outOfPossession: ['High Press'],
  });
  const strikerSlot = fromSaved.slots.find((s) => s.playerName === 'Striker Nine');
  assert.ok(strikerSlot);
  assert.equal(strikerSlot.abilityStars, null);

  // 2. presetTeamInstructions and presetMentality take precedence over savedTactic
  const withPresetOverride = buildTacticsReportData({
    players: sampleSquad,
    activeShape: '4-3-3 DM Wide',
    customSlots: [],
    presetName: 'Away Block',
    presetMentality: 'Cautious',
    presetTeamInstructions: {
      inPossession: [],
      inTransition: ['Regroup'],
      outOfPossession: [],
    },
    savedTactics: [savedTactic],
  });
  assert.equal(withPresetOverride.presetName, 'Away Block');
  assert.equal(withPresetOverride.mentality, 'Cautious');
  assert.deepEqual(withPresetOverride.teamInstructions, {
    inPossession: [],
    inTransition: ['Regroup'],
    outOfPossession: [],
  });

  // 3. Empty squad produces unassigned slots and null avgFitPct / per-slot fit percentages
  const emptyReport = buildTacticsReportData({
    players: [],
    activeShape: '4-3-3 DM Wide',
    customSlots: [],
    presetTeamInstructions: {
      inPossession: [],
      inTransition: [],
      outOfPossession: [],
    },
  });
  assert.equal(emptyReport.avgFitPct, null);
  assert.equal(emptyReport.mentality, 'Balanced');
  assert.equal(emptyReport.teamInstructions, undefined);
  assert.equal(emptyReport.slots.length, 11);
  for (const slot of emptyReport.slots) {
    assert.equal(slot.playerName, 'Unassigned');
    assert.equal(slot.position, '');
    assert.equal(slot.ipFitPct, null);
    assert.equal(slot.oopFitPct, null);
    assert.equal(slot.combinedFitPct, null);
    assert.equal(slot.abilityStars, null);
  }
});
