/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useRef, type Dispatch, type SetStateAction } from 'react';
import type { ParsedPlayerDelta, SquadMergeResult } from '../utils/fmFileImporter';
import type { PlayerRecord } from '../types/fm27';
import type { PlayerAutoUpdate } from '../components/AutoSyncWorkspace';

export interface SquadDeltaUpdatesOptions {
  players: PlayerRecord[];
  setPlayers: Dispatch<SetStateAction<PlayerRecord[]>>;
  isDemoMode?: boolean;
  onExitDemoForRealImport?: () => void;
}

export interface SquadDeltaUpdates {
  bulkMergePlayers: (parsedPlayers: ParsedPlayerDelta[]) => Promise<SquadMergeResult>;
  applyPlayerUpdates: (updates: PlayerAutoUpdate[]) => Promise<string[]>;
}

/** Applies parsed or model-suggested player changes onto the live squad. */
export function useSquadDeltaUpdates({
  players,
  setPlayers,
  isDemoMode = false,
  onExitDemoForRealImport,
}: SquadDeltaUpdatesOptions): SquadDeltaUpdates {
  const depsRef = useRef({ players, setPlayers, isDemoMode, onExitDemoForRealImport });
  depsRef.current = { players, setPlayers, isDemoMode, onExitDemoForRealImport };

  const bulkMergePlayers = useCallback(async (parsedPlayers: ParsedPlayerDelta[]) => {
    const { mergeParsedPlayersIntoSquad } = await import('../utils/fmFileImporter');
    const {
      players: current,
      setPlayers: update,
      isDemoMode: replacingDemo,
      onExitDemoForRealImport: clearDemo,
    } = depsRef.current;
    const previousSquad = current.slice();
    const baseSquad = replacingDemo ? [] : current;
    const result = mergeParsedPlayersIntoSquad(baseSquad, parsedPlayers);
    if (result.matchedCount > 0 || result.addedCount > 0) {
      if (replacingDemo) {
        clearDemo?.();
        depsRef.current.isDemoMode = false;
      }
      depsRef.current.players = result.updatedSquad;
      update(result.updatedSquad);
      if (replacingDemo) {
        return result;
      }
      return {
        ...result,
        previousSquad,
        undo: () => {
          depsRef.current.players = previousSquad;
          depsRef.current.setPlayers(previousSquad);
        },
      };
    }
    return result;
  }, []);

  const applyPlayerUpdates = useCallback(async (updates: PlayerAutoUpdate[]): Promise<string[]> => {
    if (!updates || updates.length === 0) return [];
    const { applyAnalystPlayerUpdates } = await import('../utils/tacticalAnalystContextAsync');
    const { players: current, setPlayers: update } = depsRef.current;
    const { updatedPlayers, matchedNames } = applyAnalystPlayerUpdates(current, updates);
    if (matchedNames.length > 0) {
      depsRef.current.players = updatedPlayers;
      update(updatedPlayers);
    }
    return matchedNames;
  }, []);

  return { bulkMergePlayers, applyPlayerUpdates };
}
