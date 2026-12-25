/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useState } from 'react';
import type { ClubGovernanceState, LastMatchTacticBlueprint } from '../types/fmSave';
import type { PlayerRecord } from '../types/fm27';
import type { HydratedSaveState } from '../utils/fmSaveHydrator';
import { isMemoryStorage, resolveBrowserStorage, type StorageLike } from '../utils/browserStorage';
import { subscribeGovernanceStoreUpdates } from '../utils/governanceStoreSync';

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
  const [derivedGovernance, setDerivedGovernance] = useState<{
    save: HydratedSaveState;
    governance: ClubGovernanceState | null;
  } | null>(null);
  const [derivedTacticState, setDerivedTacticState] = useState<{
    save: HydratedSaveState;
    tacticIndex: number;
    blueprint: LastMatchTacticBlueprint | null;
  } | null>(null);
  const [storeSyncRevision, setStoreSyncRevision] = useState(0);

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
    const resolvedStorage = storage === undefined ? resolveBrowserStorage() : storage;
    const bumpRevision = () => setStoreSyncRevision((rev) => rev + 1);
    const unsubSameTab = subscribeGovernanceStoreUpdates(
      ['tacticRoleOverrides', 'binaryDictionary'],
      bumpRevision,
      resolvedStorage,
    );

    let cancelled = false;
    let unsubOverridesCrossTab: (() => void) | null = null;
    let unsubDictionaryCrossTab: (() => void) | null = null;

    if (resolvedStorage && !isMemoryStorage(resolvedStorage)) {
      void import('../services/crossTabSync')
        .then(({ subscribeCrossTabStore }) => {
          if (cancelled) return;
          unsubOverridesCrossTab = subscribeCrossTabStore('tacticRoleOverrides', bumpRevision);
          unsubDictionaryCrossTab = subscribeCrossTabStore('binaryDictionary', bumpRevision);
        })
        .catch(() => {
          // Cross-tab sync is optional; same-tab updates remain active.
        });
    }

    return () => {
      cancelled = true;
      unsubSameTab();
      unsubOverridesCrossTab?.();
      unsubDictionaryCrossTab?.();
    };
  }, [storage]);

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
          setDerivedGovernance({
            save: hydratedFmSave,
            governance: buildClubGovernanceState(
              hydratedFmSave.decodedPayload,
              players,
              dict,
              storage,
            ),
          });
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
        if (!cancelled) {
          setDerivedGovernance(null);
          setDerivedTacticState(null);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [
    hydratedFmSave,
    players,
    dictionaryVersion,
    selectedSavedTacticIndex,
    storage,
    storeSyncRevision,
  ]);

  const matchingDerivedGovernance =
    derivedGovernance && derivedGovernance.save === hydratedFmSave
      ? derivedGovernance.governance
      : null;
  const liveGovernance = hydratedFmSave
    ? (matchingDerivedGovernance ?? hydratedFmSave.governance ?? null)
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
