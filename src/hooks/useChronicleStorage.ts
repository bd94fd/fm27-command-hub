/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useMemo } from 'react';
import { useWorkspaceSession } from '../context/WorkspaceSessionContext';
import {
  createChronicleStorageAdapter,
  type ChronicleStorageAdapter,
} from '../services/chronicleStorage';

export interface UseChronicleStorageResult extends ChronicleStorageAdapter {
  isDemoMode: boolean;
  sessionResetNonce: number;
}

export function useChronicleStorage(): UseChronicleStorageResult {
  const { isDemoMode, sessionResetNonce, storage } = useWorkspaceSession();
  return useMemo(
    () => ({
      ...createChronicleStorageAdapter({ isDemoMode, storage, sessionResetNonce }),
      isDemoMode,
      sessionResetNonce,
    }),
    [isDemoMode, storage, sessionResetNonce],
  );
}
