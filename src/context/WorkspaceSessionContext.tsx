/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Top-level workspace session context providing a session-scoped StorageLike
 * adapter, normalized club key, Demo Mode flag, and transition reset nonce.
 * During Demo Mode, storage is backed by an ephemeral in-memory map so edits
 * stay interactive without touching window.localStorage or broadcasting across tabs.
 */

import React, {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
} from 'react';
import {
  activateDemoSessionStorage,
  createMemoryStorage,
  deactivateDemoSessionStorage,
  resolveBrowserStorage,
  resolvePersistentBrowserStorage,
  type StorageLike,
} from '../utils/browserStorage';
import { resolveClubKey } from '../utils/clubKey';
import { releaseFeedbackSessionScope, syncFeedbackSessionScope } from '../utils/feedbackBus';

const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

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
  const scopeTokenRef = useRef<symbol | null>(null);
  if (scopeTokenRef.current === null) {
    scopeTokenRef.current = Symbol('workspace-demo-session');
  }
  const scopeToken = scopeTokenRef.current;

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
    return resolvePersistentBrowserStorage();
  }, [providedStorage, isDemoMode, sessionResetNonce]);

  // Synchronize the active-session storage scope before children render so
  // render-phase initializers (useState/useMemo) and child effects immediately
  // resolve the Demo Mode memory adapter (or persistent storage on exit).
  if (isDemoMode) {
    activateDemoSessionStorage(scopeToken, fallbackStorage);
  } else {
    deactivateDemoSessionStorage(scopeToken);
  }
  syncFeedbackSessionScope(
    scopeToken,
    {
      isDemoMode,
      clubKey: normalizedClubKey,
      sessionResetNonce,
    },
    { notifyListeners: false },
  );

  // Re-activate after StrictMode simulated unmount/remount before passive child effects run.
  useIsomorphicLayoutEffect(() => {
    if (isDemoMode) {
      activateDemoSessionStorage(scopeToken, fallbackStorage);
    } else {
      deactivateDemoSessionStorage(scopeToken);
    }
    syncFeedbackSessionScope(scopeToken, {
      isDemoMode,
      clubKey: normalizedClubKey,
      sessionResetNonce,
    });
  }, [scopeToken, isDemoMode, fallbackStorage, normalizedClubKey, sessionResetNonce]);

  // Deterministically clean up on unmount without deactivating between nonce updates.
  useEffect(() => {
    return () => {
      deactivateDemoSessionStorage(scopeToken);
      releaseFeedbackSessionScope(scopeToken);
    };
  }, [scopeToken]);

  const value = useMemo<WorkspaceSessionContextValue>(
    () => ({
      isDemoMode,
      clubKey: normalizedClubKey,
      sessionResetNonce,
      storage: fallbackStorage,
    }),
    [isDemoMode, normalizedClubKey, sessionResetNonce, fallbackStorage],
  );

  return <WorkspaceSessionContext value={value}>{children}</WorkspaceSessionContext>;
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
