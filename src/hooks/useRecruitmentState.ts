/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * The recruitment and shortlist domain: tracked scout targets, recruitment
 * cases and shortlists, and the handlers that change them. The state itself
 * stays in App.tsx, which owns persistence, so the hook takes the setters.
 */

import { useCallback } from 'react';
import { feedback } from '../utils/feedbackBus';
import { captureEvent } from '../utils/telemetry';
import { saveTrackedScoutTargets, toggleTrackedScoutTarget } from '../services/fmStorage';
import {
  addPlayersToShortlist as addPlayersToList,
  appendRecruitmentCase,
  appendShortlist,
  patchRecruitmentCase,
  removePlayersFromShortlist as removePlayersFromList,
  removePlayerFromShortlist as removePlayerFromList,
  removeRecruitmentCase,
  removeShortlist,
} from '../utils/recruitmentLists';
import type { ActiveTab } from './useAppNavigation';
import type { HydratedSaveState } from '../utils/fmSaveHydrator';
import type { StorageLike } from '../utils/browserStorage';
import type { PlayerRecord, RecruitmentCase, ShortlistRecord } from '../types/fm27';
import type { RecruitmentTarget } from '../types/fmSave';

export interface UseRecruitmentStateOptions {
  recruitmentCases: RecruitmentCase[];
  setRecruitmentCases: React.Dispatch<React.SetStateAction<RecruitmentCase[]>>;
  shortlists: ShortlistRecord[];
  setShortlists: React.Dispatch<React.SetStateAction<ShortlistRecord[]>>;
  trackedTargets: RecruitmentTarget[];
  setTrackedTargets: React.Dispatch<React.SetStateAction<RecruitmentTarget[]>>;
  hydratedFmSave: HydratedSaveState | null;
  storage?: StorageLike | null;
  onSelectTab: (tab: ActiveTab) => void;
  onSelectPlayer: (player: PlayerRecord | null) => void;
  loadScoutTargetBuilder?: () => Promise<
    Pick<typeof import('../utils/scoutTargetFromPlayer'), 'buildScoutTargetFromPlayer'>
  >;
}

export interface RecruitmentActions {
  addCase: (entry: Omit<RecruitmentCase, 'id' | 'updatedAt'>) => void;
  trackPlayer: (player: PlayerRecord) => void;
  updateCase: (id: string, patch: Partial<RecruitmentCase>) => void;
  deleteCase: (id: string) => void;
  createShortlist: (
    name: string,
    description: string,
    initialPlayerIds?: readonly string[],
  ) => void;
  deleteShortlist: (id: string) => void;
  addPlayerToShortlist: (shortlistId: string, playerId: string) => void;
  addPlayersToShortlist: (shortlistId: string, playerIds: readonly string[]) => void;
  removePlayerFromShortlist: (shortlistId: string, playerId: string) => void;
  removePlayersFromShortlist: (shortlistId: string, playerIds: readonly string[]) => void;
  toggleTrackTarget: (target: RecruitmentTarget) => boolean;
  setTargetsTrackedBulk: (targets: readonly RecruitmentTarget[], track: boolean) => void;
  toggleTrackPlayerFromModal: (player: PlayerRecord) => void;
}

export interface ShortlistUndoDeps {
  saveTargets?: (targets: RecruitmentTarget[]) => boolean;
  notifyError?: (text: string) => void;
}

/**
 * Restores the prior shortlist in memory and persists it back to localStorage,
 * surfacing an error toast if the browser rejects the write.
 */
export function undoShortlistRemoval(
  previous: RecruitmentTarget[],
  setTrackedTargets: (targets: RecruitmentTarget[]) => void,
  deps: ShortlistUndoDeps = {},
): boolean {
  const { saveTargets = saveTrackedScoutTargets, notifyError = feedback.error } = deps;
  setTrackedTargets(previous);
  const saved = saveTargets(previous);
  if (!saved) {
    notifyError('Restored shortlist in memory, but could not save to browser storage.');
  }
  return saved;
}

export function deleteCaseWithUndo(
  previous: RecruitmentCase[],
  id: string,
  setRecruitmentCases: (next: RecruitmentCase[]) => void,
): RecruitmentCase[] {
  const target = previous.find((entry) => entry.id === id);
  const next = removeRecruitmentCase(previous, id);
  if (!target) return next;
  setRecruitmentCases(next);
  captureEvent('recruitment_case_deleted');
  feedback.undo(`Deleted recruitment case for ${target.playerName}`, () => {
    setRecruitmentCases(previous);
  });
  return next;
}

export function deleteShortlistWithUndo(
  previous: ShortlistRecord[],
  id: string,
  setShortlists: (next: ShortlistRecord[]) => void,
): ShortlistRecord[] {
  const target = previous.find((list) => list.id === id);
  const next = removeShortlist(previous, id);
  if (!target) return next;
  setShortlists(next);
  captureEvent('recruitment_shortlist_deleted', {
    player_count: target.playerIds.length,
  });
  feedback.undo(`Deleted shortlist "${target.name}"`, () => {
    setShortlists(previous);
  });
  return next;
}

export function removePlayerFromShortlistWithUndo(
  previous: ShortlistRecord[],
  shortlistId: string,
  playerId: string,
  setShortlists: (next: ShortlistRecord[]) => void,
): ShortlistRecord[] {
  const list = previous.find((entry) => entry.id === shortlistId);
  if (!list || !list.playerIds.includes(playerId)) return previous;
  const next = removePlayerFromList(previous, shortlistId, playerId);
  setShortlists(next);
  captureEvent('recruitment_shortlist_players_removed', {
    removed_count: 1,
    shortlist_size_after: Math.max(0, list.playerIds.length - 1),
    is_bulk: false,
  });
  feedback.undo(`Removed player from "${list.name}"`, () => {
    setShortlists(previous);
  });
  return next;
}

export function removePlayersFromShortlistWithUndo(
  previous: ShortlistRecord[],
  shortlistId: string,
  playerIds: readonly string[],
  setShortlists: (next: ShortlistRecord[]) => void,
): ShortlistRecord[] {
  const list = previous.find((entry) => entry.id === shortlistId);
  if (!list || playerIds.length === 0) return previous;
  const toRemove = new Set(playerIds);
  const removedCount = list.playerIds.filter((id) => toRemove.has(id)).length;
  if (removedCount === 0) return previous;
  const next = removePlayersFromList(previous, shortlistId, playerIds);
  setShortlists(next);
  captureEvent('recruitment_shortlist_players_removed', {
    removed_count: removedCount,
    shortlist_size_after: Math.max(0, list.playerIds.length - removedCount),
    is_bulk: playerIds.length > 1,
  });
  const noun = removedCount === 1 ? 'player' : 'players';
  feedback.undo(`Removed ${removedCount} ${noun} from "${list.name}"`, () => {
    setShortlists(previous);
  });
  return next;
}

export function setTargetsTrackedBulkWithUndo(
  previous: RecruitmentTarget[],
  targets: readonly RecruitmentTarget[],
  track: boolean,
  setTrackedTargets: (next: RecruitmentTarget[]) => void,
  deps: ShortlistUndoDeps = {},
): RecruitmentTarget[] {
  if (targets.length === 0) return previous;
  const { saveTargets = saveTrackedScoutTargets, notifyError = feedback.error } = deps;
  const keyOf = (t: RecruitmentTarget) =>
    t.uid > 0 ? `uid:${t.uid}` : `name:${t.name.trim().toLowerCase()}`;

  let next: RecruitmentTarget[];
  let changedCount = 0;

  if (track) {
    const existingKeys = new Set(previous.map(keyOf));
    const additions: RecruitmentTarget[] = [];
    for (const target of targets) {
      const k = keyOf(target);
      if (!existingKeys.has(k)) {
        existingKeys.add(k);
        additions.push(target);
      }
    }
    changedCount = additions.length;
    if (changedCount === 0) return previous;
    next = [...additions, ...previous];
  } else {
    const removeKeys = new Set(targets.map(keyOf));
    next = previous.filter((entry) => !removeKeys.has(keyOf(entry)));
    changedCount = previous.length - next.length;
    if (changedCount === 0) return previous;
  }

  setTrackedTargets(next);
  captureEvent('recruitment_targets_bulk_toggled', {
    tracked: track,
    changed_count: changedCount,
    total_tracked_count: next.length,
  });
  const saved = saveTargets(next);
  if (!saved) {
    notifyError('Updated pinned targets in memory, but could not save to browser storage.');
  }

  const noun = changedCount === 1 ? 'target' : 'targets';
  if (track) {
    feedback.success(`Pinned ${changedCount} ${noun}`);
  } else {
    feedback.undo(`Unpinned ${changedCount} ${noun}`, () => {
      undoShortlistRemoval(previous, setTrackedTargets, deps);
    });
  }
  return next;
}

export function addPlayersToShortlistWithFeedback(
  previous: ShortlistRecord[],
  shortlistId: string,
  playerIds: readonly string[],
  setShortlists: React.Dispatch<React.SetStateAction<ShortlistRecord[]>>,
): number {
  const list = previous.find((entry) => entry.id === shortlistId);
  if (!list || playerIds.length === 0) return 0;
  const existing = new Set(list.playerIds);
  const uniqueNewIds = new Set(playerIds.filter((id) => Boolean(id) && !existing.has(id)));
  const newCount = uniqueNewIds.size;
  setShortlists((prev) => addPlayersToList(prev, shortlistId, playerIds));
  if (newCount > 0) {
    captureEvent('recruitment_shortlist_players_added', {
      added_count: newCount,
      shortlist_size_after: list.playerIds.length + newCount,
      is_bulk: playerIds.length > 1,
    });
    const noun = newCount === 1 ? 'player' : 'players';
    feedback.success(`Added ${newCount} ${noun} to "${list.name}"`);
  } else {
    feedback.info(`Selected players are already in "${list.name}"`);
  }
  return newCount;
}

export function useRecruitmentState(options: UseRecruitmentStateOptions): RecruitmentActions {
  const {
    recruitmentCases,
    setRecruitmentCases,
    shortlists,
    setShortlists,
    trackedTargets,
    setTrackedTargets,
    hydratedFmSave,
    storage,
    onSelectTab,
    onSelectPlayer,
    loadScoutTargetBuilder = () => import('../utils/scoutTargetFromPlayer'),
  } = options;

  const addCase = (entry: Omit<RecruitmentCase, 'id' | 'updatedAt'>) => {
    const id = `rec-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setRecruitmentCases((prev) => appendRecruitmentCase(prev, entry, id, new Date().toISOString()));
    captureEvent('recruitment_case_created', {
      stage: entry.stage,
      interest: entry.interest,
    });
  };

  const updateCase = (id: string, patch: Partial<RecruitmentCase>) => {
    setRecruitmentCases((prev) => patchRecruitmentCase(prev, id, patch, new Date().toISOString()));
    captureEvent('recruitment_case_updated', {
      updated_stage: patch.stage !== undefined,
      updated_interest: patch.interest !== undefined,
      updated_notes: patch.notes !== undefined,
    });
  };

  const deleteCase = useCallback(
    (id: string) => {
      deleteCaseWithUndo(recruitmentCases, id, setRecruitmentCases);
    },
    [recruitmentCases, setRecruitmentCases],
  );

  const createShortlist = useCallback(
    (name: string, description: string, initialPlayerIds?: readonly string[]) => {
      const trimmedName = name.trim();
      if (!trimmedName) return;
      const id = `sl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const uniqueInitial = initialPlayerIds
        ? Array.from(new Set(initialPlayerIds.filter(Boolean)))
        : [];
      setShortlists((prev) =>
        appendShortlist(
          prev,
          trimmedName,
          description.trim(),
          id,
          new Date().toISOString(),
          uniqueInitial,
        ),
      );
      captureEvent('recruitment_shortlist_created', {
        initial_player_count: uniqueInitial.length,
      });
      if (uniqueInitial.length > 0) {
        const noun = uniqueInitial.length === 1 ? 'player' : 'players';
        feedback.success(`Created "${trimmedName}" with ${uniqueInitial.length} ${noun}`);
      } else {
        feedback.success(`Created shortlist "${trimmedName}"`);
      }
    },
    [setShortlists],
  );

  const deleteShortlist = useCallback(
    (id: string) => {
      deleteShortlistWithUndo(shortlists, id, setShortlists);
    },
    [shortlists, setShortlists],
  );

  const addPlayerToShortlist = useCallback(
    (shortlistId: string, playerId: string) => {
      addPlayersToShortlistWithFeedback(shortlists, shortlistId, [playerId], setShortlists);
    },
    [shortlists, setShortlists],
  );

  const addPlayersToShortlist = useCallback(
    (shortlistId: string, playerIds: readonly string[]) => {
      addPlayersToShortlistWithFeedback(shortlists, shortlistId, playerIds, setShortlists);
    },
    [shortlists, setShortlists],
  );

  const removePlayerFromShortlist = useCallback(
    (shortlistId: string, playerId: string) => {
      removePlayerFromShortlistWithUndo(shortlists, shortlistId, playerId, setShortlists);
    },
    [shortlists, setShortlists],
  );

  const removePlayersFromShortlist = useCallback(
    (shortlistId: string, playerIds: readonly string[]) => {
      removePlayersFromShortlistWithUndo(shortlists, shortlistId, playerIds, setShortlists);
    },
    [shortlists, setShortlists],
  );

  const saveTargetsToSession = useCallback(
    (targets: RecruitmentTarget[]) =>
      storage !== undefined
        ? saveTrackedScoutTargets(targets, storage)
        : saveTrackedScoutTargets(targets),
    [storage],
  );

  const toggleTrackTarget = useCallback(
    (target: RecruitmentTarget): boolean => {
      const previous = trackedTargets;
      const { targets: next, tracked } =
        storage !== undefined
          ? toggleTrackedScoutTarget(target, previous, storage)
          : toggleTrackedScoutTarget(target, previous);
      setTrackedTargets(next);
      captureEvent('recruitment_target_toggled', {
        tracked,
        total_tracked_count: next.length,
      });
      if (tracked) {
        feedback.success(`Added ${target.name} to Shortlist`);
      } else {
        feedback.undo(`Removed ${target.name} from Shortlist`, () => {
          undoShortlistRemoval(previous, setTrackedTargets, { saveTargets: saveTargetsToSession });
        });
      }
      return tracked;
    },
    [trackedTargets, setTrackedTargets, storage, saveTargetsToSession],
  );

  const setTargetsTrackedBulk = useCallback(
    (targets: readonly RecruitmentTarget[], track: boolean) => {
      setTargetsTrackedBulkWithUndo(trackedTargets, targets, track, setTrackedTargets, {
        saveTargets: saveTargetsToSession,
      });
    },
    [trackedTargets, setTrackedTargets, saveTargetsToSession],
  );

  const toggleTrackPlayerFromModal = (player: PlayerRecord) => {
    const scoutPool =
      hydratedFmSave?.recruitmentTargets ??
      hydratedFmSave?.decodedPayload?.recruitmentTargets ??
      [];
    const saveDate =
      hydratedFmSave?.decodedPayload?.meta?.gameDateIso ??
      hydratedFmSave?.decodedPayload?.meta?.gameDateDmy;
    void loadScoutTargetBuilder()
      .then(({ buildScoutTargetFromPlayer }) => {
        toggleTrackTarget(buildScoutTargetFromPlayer(player, scoutPool, saveDate));
      })
      .catch(() => {
        feedback.error(
          `Could not shortlist ${player.name} while offline. Reconnect briefly and try again.`,
        );
      });
  };

  const trackPlayer = (player: PlayerRecord) => {
    const exists = recruitmentCases.some(
      (c) => c.playerId === player.id || c.playerName.toLowerCase() === player.name.toLowerCase(),
    );
    if (!exists) {
      addCase({
        playerId: player.id,
        playerName: player.name,
        position: player.position,
        age: player.age,
        currentClub: hydratedFmSave?.decodedPayload?.meta?.clubName || 'Managed Squad',
        targetIpRole: player.ipRole,
        targetOopRole: player.oopRole,
        interest: 'Interested',
        stage: 'Shortlisted',
        estimatedFee: 'In-Squad / Renewal',
        estimatedWagePw: player.wagePw,
        expiresOn: player.expires,
        notes: player.notes,
      });
    }
    onSelectPlayer(null);
    onSelectTab('recruitment');
  };

  return {
    addCase,
    trackPlayer,
    updateCase,
    deleteCase,
    createShortlist,
    deleteShortlist,
    addPlayerToShortlist,
    addPlayersToShortlist,
    removePlayerFromShortlist,
    removePlayersFromShortlist,
    toggleTrackTarget,
    setTargetsTrackedBulk,
    toggleTrackPlayerFromModal,
  };
}
