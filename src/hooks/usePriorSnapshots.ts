/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * R764: Session-scoped prior-snapshot loader for the Post-Deal Budget Ledger.
 * Dynamically imports `createSnapshotHistoryStorageAdapter` so Demo Mode never
 * touches real IndexedDB and startup bundles stay decoupled from `saveCacheDb`.
 */

import { useEffect, useRef, useState } from 'react';
import { useWorkspaceSession } from '../context/WorkspaceSessionContext';
import type { SaveHistoryPoint } from '../services/saveCache';

export interface UsePriorSnapshotsOptions {
  clubName?: string | null;
  enabled?: boolean;
  snapshotResetNonce?: number;
  snapshotHistoryRevision?: number;
  /** Optional pre-supplied snapshots (e.g. unit/component tests or parent override). */
  overrideSnapshots?: ReadonlyArray<SaveHistoryPoint> | null;
}

const EMPTY_SNAPSHOTS: ReadonlyArray<SaveHistoryPoint> = [];

export function usePriorSnapshots(
  options: UsePriorSnapshotsOptions,
): ReadonlyArray<SaveHistoryPoint> {
  const {
    clubName,
    enabled = true,
    snapshotResetNonce = 0,
    snapshotHistoryRevision = 0,
    overrideSnapshots,
  } = options;
  const { isDemoMode, sessionResetNonce, storage } = useWorkspaceSession();
  const trimmedClub = typeof clubName === 'string' && clubName.trim() ? clubName.trim() : undefined;
  const [snapshots, setSnapshots] = useState<ReadonlyArray<SaveHistoryPoint>>(EMPTY_SNAPSHOTS);
  const [crossTabRevision, setCrossTabRevision] = useState(0);
  const requestIdRef = useRef(0);
  const lastSourceRef = useRef<readonly unknown[]>([
    trimmedClub,
    isDemoMode,
    storage,
    sessionResetNonce,
    snapshotResetNonce,
  ]);

  useEffect(() => {
    if (!enabled || isDemoMode || overrideSnapshots !== undefined) return;
    let active = true;
    let unsubscribe: (() => void) | null = null;
    void import('../services/crossTabSync')
      .then(({ subscribeCrossTabStore }) => {
        if (!active) return;
        unsubscribe = subscribeCrossTabStore('snapshotHistory', () => {
          if (!active) return;
          setCrossTabRevision((prev) => prev + 1);
        });
      })
      .catch(() => {
        // Cross-tab sync is optional; same-tab snapshotHistoryRevision remains active.
      });
    return () => {
      active = false;
      unsubscribe?.();
    };
  }, [enabled, isDemoMode, overrideSnapshots]);

  useEffect(() => {
    const nextSource = [
      trimmedClub,
      isDemoMode,
      storage,
      sessionResetNonce,
      snapshotResetNonce,
    ] as const;
    const sourceChanged = nextSource.some((val, idx) => val !== lastSourceRef.current[idx]);
    lastSourceRef.current = nextSource;

    if (overrideSnapshots !== undefined) return;
    if (!enabled) {
      setSnapshots((prev) => (prev.length === 0 ? prev : EMPTY_SNAPSHOTS));
      return;
    }

    if (sourceChanged) {
      setSnapshots((prev) => (prev.length === 0 ? prev : EMPTY_SNAPSHOTS));
    }

    const requestId = ++requestIdRef.current;
    let cancelled = false;

    void (async () => {
      try {
        const { createSnapshotHistoryStorageAdapter } =
          await import('../services/snapshotHistoryStorage');
        if (cancelled || requestId !== requestIdRef.current) return;
        const adapter = createSnapshotHistoryStorageAdapter({
          isDemoMode,
          storage,
          sessionResetNonce,
        });
        const rows = await adapter.listLatestSaveHistoryPoints(12, trimmedClub);
        if (cancelled || requestId !== requestIdRef.current) return;
        setSnapshots(rows);
      } catch {
        if (!cancelled && requestId === requestIdRef.current) {
          setSnapshots(EMPTY_SNAPSHOTS);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    trimmedClub,
    crossTabRevision,
    enabled,
    isDemoMode,
    overrideSnapshots,
    sessionResetNonce,
    snapshotHistoryRevision,
    snapshotResetNonce,
    storage,
  ]);

  return overrideSnapshots !== undefined ? (overrideSnapshots ?? EMPTY_SNAPSHOTS) : snapshots;
}
