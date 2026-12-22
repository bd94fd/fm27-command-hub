/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Post-paint progression archive loader shared across workspace views (R698).
 * Defers synchronous `localStorage.getItem` + `JSON.parse` + normalization in
 * `loadProgressionArchive` past first paint via `requestAnimationFrame`
 * (with a `queueMicrotask` fallback), cancelling stale callbacks on unmount
 * or dependency changes and optionally subscribing to cross-tab updates.
 */

import { useEffect, useRef, useState } from 'react';
import { subscribeCrossTabStore } from '../services/crossTabSync';
import type { StorageLike } from '../utils/browserStorage';
import { loadProgressionArchive, type ProgressionSnapshot } from '../utils/progressionDiff';

const EMPTY_PROGRESSION_ARCHIVE: ProgressionSnapshot[] = [];

export interface UseDeferredProgressionArchiveOptions {
  storage?: StorageLike | null;
  enabled?: boolean;
  isDemoMode?: boolean;
  subscribeCrossTab?: boolean;
  sessionResetNonce?: number;
  snapshotResetNonce?: number;
  refreshNonce?: number;
  refreshToken?: unknown;
}

export function useDeferredProgressionArchive({
  storage,
  enabled = true,
  isDemoMode = false,
  subscribeCrossTab = false,
  sessionResetNonce = 0,
  snapshotResetNonce = 0,
  refreshNonce = 0,
  refreshToken,
}: UseDeferredProgressionArchiveOptions): ProgressionSnapshot[] {
  const [archive, setArchive] = useState<ProgressionSnapshot[]>(EMPTY_PROGRESSION_ARCHIVE);
  const [crossTabVersion, setCrossTabVersion] = useState(0);
  const lastSourceRef = useRef({
    storage,
    sessionResetNonce,
    snapshotResetNonce,
  });

  useEffect(() => {
    if (!subscribeCrossTab || isDemoMode) return;
    return subscribeCrossTabStore('progressionArchive', () => {
      setCrossTabVersion((v) => v + 1);
    });
  }, [subscribeCrossTab, isDemoMode]);

  useEffect(() => {
    const prevSource = lastSourceRef.current;
    const sourceChanged =
      prevSource.storage !== storage ||
      prevSource.sessionResetNonce !== sessionResetNonce ||
      prevSource.snapshotResetNonce !== snapshotResetNonce;
    lastSourceRef.current = {
      storage,
      sessionResetNonce,
      snapshotResetNonce,
    };

    if (!enabled) {
      setArchive((prev) => (prev.length === 0 ? prev : EMPTY_PROGRESSION_ARCHIVE));
      return;
    }

    if (sourceChanged) {
      setArchive((prev) => (prev.length === 0 ? prev : EMPTY_PROGRESSION_ARCHIVE));
    }

    let cancelled = false;
    const readArchive = () => {
      if (cancelled) return;
      const next = loadProgressionArchive(storage);
      if (cancelled) return;
      setArchive((prev) =>
        prev === next || (prev.length === 0 && next.length === 0) ? prev : next,
      );
    };

    if (typeof requestAnimationFrame === 'function') {
      const rafId = requestAnimationFrame(readArchive);
      return () => {
        cancelled = true;
        if (typeof cancelAnimationFrame === 'function') {
          cancelAnimationFrame(rafId);
        }
      };
    }

    queueMicrotask(readArchive);
    return () => {
      cancelled = true;
    };
  }, [
    enabled,
    storage,
    sessionResetNonce,
    snapshotResetNonce,
    refreshNonce,
    refreshToken,
    crossTabVersion,
  ]);

  return archive;
}
