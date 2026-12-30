/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Lightweight context and module-level active-controller registry allowing
 * CommandHubApp to wire useSavePersistence pause/cancel controls into every
 * nested and top-level AppErrorBoundary without manual prop-drilling.
 */

import React, { createContext, useEffect, useLayoutEffect, useMemo, useRef } from 'react';

const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

export interface PersistenceResetControls {
  pauseAutosave: () => void;
  cancelPendingRestore: () => void;
}

interface RegisteredController {
  token: symbol;
  controls: PersistenceResetControls;
}

const activeControllers: RegisteredController[] = [];

export function registerPersistenceResetControls(
  token: symbol,
  controls: PersistenceResetControls,
): void {
  const existingIndex = activeControllers.findIndex((entry) => entry.token === token);
  if (existingIndex >= 0) {
    activeControllers[existingIndex] = { token, controls };
    return;
  }
  activeControllers.push({ token, controls });
}

export function unregisterPersistenceResetControls(token: symbol): void {
  const existingIndex = activeControllers.findIndex((entry) => entry.token === token);
  if (existingIndex >= 0) {
    activeControllers.splice(existingIndex, 1);
  }
}

export function getActivePersistenceResetControls(): PersistenceResetControls | null {
  return activeControllers.length > 0
    ? activeControllers[activeControllers.length - 1].controls
    : null;
}

export const PersistenceResetControlContext = createContext<PersistenceResetControls | null>(null);

export interface PersistenceResetControlProviderProps {
  pauseAutosave: () => void;
  cancelPendingRestore: () => void;
  children: React.ReactNode;
}

export const PersistenceResetControlProvider: React.FC<PersistenceResetControlProviderProps> = ({
  pauseAutosave,
  cancelPendingRestore,
  children,
}) => {
  const tokenRef = useRef<symbol | null>(null);
  if (tokenRef.current === null) {
    tokenRef.current = Symbol('persistence-reset-controls');
  }
  const token = tokenRef.current;

  const controls = useMemo<PersistenceResetControls>(
    () => ({
      pauseAutosave,
      cancelPendingRestore,
    }),
    [pauseAutosave, cancelPendingRestore],
  );

  useIsomorphicLayoutEffect(() => {
    registerPersistenceResetControls(token, controls);
    return () => {
      unregisterPersistenceResetControls(token);
    };
  }, [token, controls]);

  return (
    <PersistenceResetControlContext value={controls}>{children}</PersistenceResetControlContext>
  );
};
