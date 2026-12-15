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
