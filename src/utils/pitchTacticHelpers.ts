/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { PersistedCustomSlot, PresetTeamInstructions } from '../services/fmStorage';
import type { PlayerRecord } from '../types/fm27';
import type { ActiveSuspensionRecord, DeepTacticRecord } from '../types/fmSave';
import {
  buildLineupFromSavedTactic,
  buildSlotWarnings,
  buildSuspensionLookup,
  evaluatePlayerForSlot,
  FORMATION_PRESETS,
  solveBestXi,
  type FormationPresetKey,
  type SolvedSlot,
} from './bestXiSolver';
import type { TacticsReportData } from './reportExport';
import { analyzeRestDefenseMatrix } from './restDefenseEngine';

/**
 * Safely resolves the active index into decoded `.fm` saved tactics.
 */
export function resolveActiveSavedTacticIndex(
  savedTactics: ReadonlyArray<DeepTacticRecord> | undefined,
  selectedIndex: number,
): number {
  if (!savedTactics || savedTactics.length === 0) return 0;
  if (!Number.isInteger(selectedIndex) || selectedIndex < 0) return 0;
  if (selectedIndex >= savedTactics.length) return savedTactics.length - 1;
  return selectedIndex;
}

export interface SwapCustomSlotsInput {
  activeShape: FormationPresetKey;
  activeSlots: ReadonlyArray<SolvedSlot>;
  customSlots: ReadonlyArray<PersistedCustomSlot>;
  sourceSlotId: string;
  targetSlotId: string;
}

/**
 * Atomically exchanges `playerId` between `sourceSlotId` and `targetSlotId`
 * while preserving each slot's FM27 dual-phase IP and OOP roles.
 */
export function buildSwappedCustomSlots({
  activeShape,
  activeSlots,
  customSlots,
  sourceSlotId,
  targetSlotId,
}: SwapCustomSlotsInput): PersistedCustomSlot[] | null {
  if (!sourceSlotId || !targetSlotId || sourceSlotId === targetSlotId) return null;

  const templates = FORMATION_PRESETS[activeShape];
  const sourceTpl = templates.find((t) => t.slotId === sourceSlotId);
  const targetTpl = templates.find((t) => t.slotId === targetSlotId);
  if (!sourceTpl || !targetTpl) return null;

  const sourceActive = activeSlots.find((s) => s.slotId === sourceSlotId);
  const targetActive = activeSlots.find((s) => s.slotId === targetSlotId);
  const sourceExisting = customSlots.find((c) => c.slotId === sourceSlotId);
  const targetExisting = customSlots.find((c) => c.slotId === targetSlotId);

  const sourcePlayerId =
    sourceActive?.player?.id ??
    (sourceExisting?.playerId !== undefined ? sourceExisting.playerId : null);
  const targetPlayerId =
    targetActive?.player?.id ??
    (targetExisting?.playerId !== undefined ? targetExisting.playerId : null);

  if (!sourcePlayerId || !targetPlayerId) return null;

  const nextSource: PersistedCustomSlot = {
    slotId: sourceSlotId,
    ipRole: sourceExisting?.ipRole ?? sourceActive?.ipRole ?? sourceTpl.defaultIpRole,
    oopRole: sourceExisting?.oopRole ?? sourceActive?.oopRole ?? sourceTpl.defaultOopRole,
    playerId: targetPlayerId,
  };

  const nextTarget: PersistedCustomSlot = {
    slotId: targetSlotId,
    ipRole: targetExisting?.ipRole ?? targetActive?.ipRole ?? targetTpl.defaultIpRole,
    oopRole: targetExisting?.oopRole ?? targetActive?.oopRole ?? targetTpl.defaultOopRole,
    playerId: sourcePlayerId,
  };

  const untouched = customSlots.filter(
    (slot) => slot.slotId !== sourceSlotId && slot.slotId !== targetSlotId,
  );
  return [...untouched, nextSource, nextTarget];
}

export interface ApplyCustomSlotOverridesOptions {
  activeSuspensions?: ReadonlyArray<ActiveSuspensionRecord>;
  nextCompetitionName?: string | null;
}

/**
 * Applies `customSlots` player overrides onto a base lineup, recalculates
 * dual-phase IP/OOP role fit percentages via `evaluatePlayerForSlot`, and
 * recomputes canonical slot warnings via `buildSlotWarnings`.
 */
export function applyCustomSlotOverrides(
  baseSlots: ReadonlyArray<SolvedSlot>,
  players: ReadonlyArray<PlayerRecord>,
  customSlots: ReadonlyArray<PersistedCustomSlot>,
  options: ApplyCustomSlotOverridesOptions = {},
): SolvedSlot[] {
  if (customSlots.length === 0) return [...baseSlots];
  const playerById = new Map(players.map((p) => [p.id, p]));
  const customMap = new Map(customSlots.map((c) => [c.slotId, c]));
  const suspensionLookup =
    (options.activeSuspensions && options.activeSuspensions.length > 0) ||
    options.nextCompetitionName ||
    players.some((p) => p.activeSuspensions && p.activeSuspensions.length > 0)
      ? buildSuspensionLookup(
          [...players],
          options.activeSuspensions ? [...options.activeSuspensions] : [],
          options.nextCompetitionName,
        )
      : undefined;

  return baseSlots.map((slot) => {
    const custom = customMap.get(slot.slotId);
    if (!custom) return slot;
    const ipRole = custom.ipRole || slot.ipRole;
    const oopRole = custom.oopRole || slot.oopRole;
    const overridePlayer = custom.playerId ? playerById.get(custom.playerId) : undefined;
    const resolvedPlayer = overridePlayer ?? slot.player;
    if (!resolvedPlayer) {
      return { ...slot, ipRole, oopRole };
    }
    const score = evaluatePlayerForSlot(
      resolvedPlayer,
      slot.positionGroup,
      ipRole,
      oopRole,
      slot.flank,
    );
    const warnings = buildSlotWarnings(resolvedPlayer, slot.label, score.isNaturalPosition, {
      suspensionLookup,
    });
    return {
      ...slot,
      player: resolvedPlayer,
      ipRole,
      oopRole,
      ipFitPct: score.ipFitPct,
      oopFitPct: score.oopFitPct,
      combinedFitPct: score.combinedFitPct,
      isNaturalPosition: score.isNaturalPosition,
      warnings,
    };
  });
}

export interface BuildTacticsReportInput {
  players: ReadonlyArray<PlayerRecord>;
  activeShape: FormationPresetKey;
  customSlots: ReadonlyArray<PersistedCustomSlot>;
  presetName?: string;
  presetMentality?: string;
  presetTeamInstructions?: PresetTeamInstructions | null;
  savedTactics?: ReadonlyArray<DeepTacticRecord>;
  selectedSavedTacticIndex?: number;
  activeSuspensions?: ReadonlyArray<ActiveSuspensionRecord>;
  nextCompetitionName?: string | null;
}

/**
 * Builds a Zero-CA/PA TacticsReportData payload for CSV, 1080×1350 PNG card,
 * A4 print sheet, and compact share summary links.
 */
export function buildTacticsReportData({
  players,
  activeShape,
  customSlots,
  presetName = 'Home',
  presetMentality,
  presetTeamInstructions = null,
  savedTactics,
  selectedSavedTacticIndex = 0,
  activeSuspensions = [],
  nextCompetitionName = null,
}: BuildTacticsReportInput): TacticsReportData {
  const safeIndex = resolveActiveSavedTacticIndex(savedTactics, selectedSavedTacticIndex);
  const activeSavedTactic = savedTactics?.[safeIndex];
  const savedLineup = activeSavedTactic
    ? buildLineupFromSavedTactic(activeSavedTactic, [...players], activeShape, {
        customSlots: [...customSlots],
        activeSuspensions: [...activeSuspensions],
        nextCompetitionName,
      })
    : null;

  const solvedBase = savedLineup
    ? savedLineup.slots
    : solveBestXi([...players], {
        shape: activeShape,
        customSlots: [...customSlots],
        excludeInjured: true,
        excludeSuspended: true,
        activeSuspensions: [...activeSuspensions],
        nextCompetitionName,
      }).startingXI;

  const finalSlots = applyCustomSlotOverrides(solvedBase, players, customSlots, {
    activeSuspensions,
    nextCompetitionName,
  });
  const restDefense = analyzeRestDefenseMatrix(finalSlots, activeShape);

  const filled = finalSlots.filter((slot) => slot.player !== null);
  const avgFitPct =
    filled.length > 0
      ? Math.round(filled.reduce((sum, slot) => sum + slot.combinedFitPct, 0) / filled.length)
      : null;

  const hasPresetTi =
    Boolean(presetTeamInstructions) &&
    ((presetTeamInstructions?.inPossession?.length ?? 0) > 0 ||
      (presetTeamInstructions?.inTransition?.length ?? 0) > 0 ||
      (presetTeamInstructions?.outOfPossession?.length ?? 0) > 0);
  const savedTi = activeSavedTactic?.teamInstructions;
  const resolvedTeamInstructions: PresetTeamInstructions | undefined = hasPresetTi
    ? {
        inPossession: [...(presetTeamInstructions?.inPossession ?? [])],
        inTransition: [...(presetTeamInstructions?.inTransition ?? [])],
        outOfPossession: [...(presetTeamInstructions?.outOfPossession ?? [])],
      }
    : savedTi &&
        ((savedTi.inPossession?.length ?? 0) > 0 ||
          (savedTi.inTransition?.length ?? 0) > 0 ||
          (savedTi.outOfPossession?.length ?? 0) > 0)
      ? {
          inPossession: [...(savedTi.inPossession ?? [])],
          inTransition: [...(savedTi.inTransition ?? [])],
          outOfPossession: [...(savedTi.outOfPossession ?? [])],
        }
      : undefined;

  return {
    formation: activeShape,
    presetName: presetName.trim() || 'Home',
    mentality: presetMentality?.trim() || activeSavedTactic?.mentality || 'Balanced',
    restDefenseStructure: restDefense.structureLabel,
    restDefenseScore: restDefense.stabilityScore,
    avgFitPct,
    ...(resolvedTeamInstructions ? { teamInstructions: resolvedTeamInstructions } : {}),
    slots: finalSlots.map((slot) => ({
      slotId: slot.slotId,
      label: slot.label,
      playerName: slot.player?.name ?? 'Unassigned',
      position: slot.player?.position ?? '',
      ipRole: slot.ipRole,
      oopRole: slot.oopRole,
      ipFitPct: slot.player ? slot.ipFitPct : null,
      oopFitPct: slot.player ? slot.oopFitPct : null,
      combinedFitPct: slot.player ? slot.combinedFitPct : null,
      abilityStars:
        slot.player &&
        typeof slot.player.ability === 'number' &&
        Number.isFinite(slot.player.ability)
          ? slot.player.ability
          : null,
    })),
  };
}
