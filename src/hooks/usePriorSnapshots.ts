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
  const [snapshots, setSnapshots] = useState<ReadonlyArray<SaveHistoryPoint>>(EMPTY_SNAPSHOTS);
  const requestIdRef = useRef(0);

  useEffect(() => {
    if (overrideSnapshots !== undefined) return;
    if (!enabled) {
      setSnapshots(EMPTY_SNAPSHOTS);
      return;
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
        const trimmedClub =
          typeof clubName === 'string' && clubName.trim() ? clubName.trim() : undefined;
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
    clubName,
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
