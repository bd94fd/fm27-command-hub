/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Top-level workspace session context providing a session-scoped StorageLike
 * adapter, normalized club key, Demo Mode flag, and transition reset nonce.
 * During Demo Mode, storage is backed by an ephemeral in-memory map so edits
 * stay interactive without touching window.localStorage or broadcasting across tabs.
 */

import React, { createContext, useContext, useMemo } from 'react';
import {
  createMemoryStorage,
  resolveBrowserStorage,
  type StorageLike,
} from '../utils/browserStorage';
import { resolveClubKey } from '../utils/clubKey';

export interface WorkspaceSessionContextValue {
  isDemoMode: boolean;
  clubKey: string;
  sessionResetNonce: number;
  storage: StorageLike | null;
}

const WorkspaceSessionContext = createContext<WorkspaceSessionContextValue | null>(null);

export interface WorkspaceSessionProviderProps {
  isDemoMode: boolean;
  clubKey: string;
  sessionResetNonce: number;
  /** Optional pre-created session storage adapter (e.g. owned by CommandHubApp). */
  storage?: StorageLike | null;
  children: React.ReactNode;
}

export const WorkspaceSessionProvider: React.FC<WorkspaceSessionProviderProps> = ({
  isDemoMode,
  clubKey,
  sessionResetNonce,
  storage: providedStorage,
  children,
}) => {
  const normalizedClubKey = useMemo(() => {
    const trimmed = clubKey.trim();
    if (!trimmed) return 'general';
    return trimmed.startsWith('club:') || trimmed.startsWith('club-uid:') || trimmed === 'general'
      ? trimmed
      : resolveClubKey(trimmed, null);
  }, [clubKey]);

  const fallbackStorage = useMemo<StorageLike | null>(() => {
    if (providedStorage !== undefined) return providedStorage;
    if (isDemoMode) return createMemoryStorage();
    return resolveBrowserStorage();
  }, [providedStorage, isDemoMode, sessionResetNonce]);

  const value = useMemo<WorkspaceSessionContextValue>(
    () => ({
      isDemoMode,
      clubKey: normalizedClubKey,
      sessionResetNonce,
      storage: fallbackStorage,
    }),
    [isDemoMode, normalizedClubKey, sessionResetNonce, fallbackStorage],
  );

  return (
    <WorkspaceSessionContext.Provider value={value}>{children}</WorkspaceSessionContext.Provider>
  );
};

export function useWorkspaceSession(): WorkspaceSessionContextValue {
  const context = useContext(WorkspaceSessionContext);
  if (context) return context;
  return {
    isDemoMode: false,
    clubKey: 'general',
    sessionResetNonce: 0,
    storage: resolveBrowserStorage(),
  };
}
