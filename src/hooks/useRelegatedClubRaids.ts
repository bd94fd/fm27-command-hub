/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Asynchronous, non-blocking loader for the latest comparable save snapshot pair
 * and its detected Relegated Club Raids report. Shared between League Report
 * (relegated club count) and Transfers (Relegated Club Raids view) so counts
 * always agree without statically pulling snapshot history into the boot bundle.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { useWorkspaceSession } from '../context/WorkspaceSessionContext';
import { createLazyModuleLoader } from '../utils/lazyModuleCache';
import type { RelegatedClubRaidsReport } from '../utils/relegatedClubRaids';

const crossTabSyncLoader = createLazyModuleLoader(
  () => import('../services/crossTabSync'),
  'useRelegatedClubRaids:crossTabSync',
);

export interface UseRelegatedClubRaidsOptions {
  /** Only load snapshot history when the consuming view is active. */
  enabled?: boolean;
  /** Managed club name used to select the latest same-club snapshot pair. */
  clubName?: string | null;
  /** Bumped when save data changes so the snapshot pair refreshes automatically. */
  refreshKey?: string | number;
}

export interface UseRelegatedClubRaidsResult {
  loading: boolean;
  hasSnapshotPair: boolean;
  fromDate: string;
  toDate: string;
  toClubName: string | null;
  report: RelegatedClubRaidsReport | null;
  relegatedClubsCount: number;
}

const INITIAL_STATE: UseRelegatedClubRaidsResult = {
  loading: false,
  hasSnapshotPair: false,
  fromDate: '',
  toDate: '',
  toClubName: null,
  report: null,
  relegatedClubsCount: 0,
};

export function useRelegatedClubRaids({
  enabled = true,
  clubName = null,
  refreshKey = '',
}: UseRelegatedClubRaidsOptions = {}): UseRelegatedClubRaidsResult {
  const { isDemoMode, sessionResetNonce, storage } = useWorkspaceSession();
  const [state, setState] = useState<UseRelegatedClubRaidsResult>(() => ({
    ...INITIAL_STATE,
    loading: enabled,
  }));
  const isMountedRef = useRef(true);
  const requestIdRef = useRef(0);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      requestIdRef.current += 1;
    };
  }, []);

  const loadRaids = useCallback(async () => {
    const requestId = ++requestIdRef.current;
    setState((prev) => ({ ...prev, loading: true }));
    try {
      const [
        { createSnapshotHistoryStorageAdapter },
        { selectJourneyPair },
        { detectRelegatedClubRaids },
      ] = await Promise.all([
        import('../services/snapshotHistoryStorage'),
        import('../utils/saveJourneyTimeline'),
        import('../utils/relegatedClubRaids'),
      ]);
      const adapter = createSnapshotHistoryStorageAdapter({
        isDemoMode,
        storage,
        sessionResetNonce,
      });
      const trimmedClub =
        typeof clubName === 'string' && clubName.trim() ? clubName.trim() : undefined;
      const items = await adapter.listSaveHistoryPoints();
      if (!isMountedRef.current || requestId !== requestIdRef.current) return;
      const pair = selectJourneyPair(items, trimmedClub) ?? selectJourneyPair(items);
      if (!pair) {
        setState({
          ...INITIAL_STATE,
          loading: false,
        });
        return;
      }
      const report = detectRelegatedClubRaids(pair.previous, pair.latest);
      setState({
        loading: false,
        hasSnapshotPair: true,
        fromDate: pair.previous.inGameDate || '',
        toDate: pair.latest.inGameDate || '',
        toClubName: pair.latest.clubName || null,
        report,
        relegatedClubsCount: report.available ? report.relegatedClubs.length : 0,
      });
    } catch {
      if (!isMountedRef.current || requestId !== requestIdRef.current) return;
      setState({
        ...INITIAL_STATE,
        loading: false,
      });
    }
  }, [clubName, isDemoMode, sessionResetNonce, storage]);

  useEffect(() => {
    if (!enabled) return;
    void loadRaids();
  }, [enabled, loadRaids, refreshKey]);

  useEffect(() => {
    if (!enabled || isDemoMode) return;
    let active = true;
    let unsubscribe: (() => void) | null = null;
    void crossTabSyncLoader
      .load()
      .then(({ subscribeCrossTabStore }) => {
        if (!active) return;
        unsubscribe = subscribeCrossTabStore('snapshotHistory', () => {
          if (!active) return;
          void loadRaids();
        });
      })
      .catch(() => {
        // Non-fatal if cross-tab coordinator chunk fails to load
      });
    return () => {
      active = false;
      unsubscribe?.();
    };
  }, [enabled, isDemoMode, loadRaids]);

  return state;
}
