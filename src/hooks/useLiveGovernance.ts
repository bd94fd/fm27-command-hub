/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useState } from 'react';
import type { ClubGovernanceState, LastMatchTacticBlueprint } from '../types/fmSave';
import type { PlayerRecord } from '../types/fm27';
import type { HydratedSaveState } from '../utils/fmSaveHydrator';
import type { StorageLike } from '../utils/browserStorage';

interface LiveGovernanceOptions {
  hydratedFmSave: HydratedSaveState | null;
  players: PlayerRecord[];
  dictionaryVersion: number;
  selectedSavedTacticIndex?: number;
  storage?: StorageLike | null;
}

/**
 * The governance and last-match tactic the shell shows.
 *
 * The save already carries both, so they are exposed immediately. The decoded
 * payload can then sharpen them, which needs heavy modules, so that runs
 * as a dynamic import after the first paint and falls back to the save values
 * if it cannot.
 */
export function useLiveGovernance({
  hydratedFmSave,
  players,
  dictionaryVersion,
  selectedSavedTacticIndex = 0,
  storage,
}: LiveGovernanceOptions) {
  const [derivedGovernance, setDerivedGovernance] = useState<ClubGovernanceState | null>(null);
  const [derivedTacticState, setDerivedTacticState] = useState<{
    save: HydratedSaveState;
    tacticIndex: number;
    blueprint: LastMatchTacticBlueprint | null;
  } | null>(null);

  const savedTactics = hydratedFmSave?.decodedPayload?.tactics;
  const tacticsCount = savedTactics?.length ?? 0;
  const syncClampedTacticIndex =
    tacticsCount === 0 ||
    !Number.isInteger(selectedSavedTacticIndex) ||
    selectedSavedTacticIndex < 0
      ? 0
      : selectedSavedTacticIndex >= tacticsCount
        ? tacticsCount - 1
        : selectedSavedTacticIndex;
  const isNonZeroMultiTacticSlot = tacticsCount > 1 && syncClampedTacticIndex > 0;

  useEffect(() => {
    if (!hydratedFmSave?.decodedPayload) {
      setDerivedGovernance(null);
      setDerivedTacticState(null);
      return;
    }
    let cancelled = false;
    void Promise.all([
      import('../utils/clubGovernanceAndTactics'),
      import('../utils/fm27BinaryDictionary'),
      import('../utils/fm27TacticRoleInference'),
      import('../utils/pitchTacticHelpers'),
    ])
      .then(
        ([
          { buildClubGovernanceState, buildLastMatchTacticBlueprint },
          { loadFm27BinaryDictionary },
          { loadTacticRoleOverrides },
          { resolveActiveSavedTacticIndex },
        ]) => {
          if (cancelled || !hydratedFmSave.decodedPayload) return;
          const dict = loadFm27BinaryDictionary(storage);
          const clampedTacticIndex = resolveActiveSavedTacticIndex(
            hydratedFmSave.decodedPayload.tactics,
            selectedSavedTacticIndex,
          );
          const hasMultiTacticNonZeroSlot =
            (hydratedFmSave.decodedPayload.tactics?.length ?? 0) > 1 && clampedTacticIndex > 0;
          setDerivedGovernance(
            buildClubGovernanceState(hydratedFmSave.decodedPayload, players, dict, storage),
          );
          const derivedBlueprint =
            buildLastMatchTacticBlueprint(
              hydratedFmSave.decodedPayload,
              players,
              clampedTacticIndex,
              loadTacticRoleOverrides(storage),
              dict,
              storage,
            ) ?? (hasMultiTacticNonZeroSlot ? null : (hydratedFmSave.lastMatchTactic ?? null));
          setDerivedTacticState({
            save: hydratedFmSave,
            tacticIndex: clampedTacticIndex,
            blueprint: derivedBlueprint,
          });
        },
      )
      .catch(() => {
        // fallback cleanly to hydratedFmSave persisted governance/tactic
      });
    return () => {
      cancelled = true;
    };
  }, [hydratedFmSave, players, dictionaryVersion, selectedSavedTacticIndex, storage]);

  const liveGovernance = hydratedFmSave
    ? (derivedGovernance ?? hydratedFmSave.governance ?? null)
    : null;
  const matchingDerivedTactic =
    derivedTacticState &&
    derivedTacticState.save === hydratedFmSave &&
    derivedTacticState.tacticIndex === syncClampedTacticIndex
      ? derivedTacticState.blueprint
      : null;
  const liveLastMatchTactic = hydratedFmSave
    ? (matchingDerivedTactic ??
      (isNonZeroMultiTacticSlot ? null : (hydratedFmSave.lastMatchTactic ?? null)))
    : null;

  return { liveGovernance, liveLastMatchTactic };
}
