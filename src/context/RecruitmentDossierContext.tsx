/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Dedicated workspace-scoped context for shared shortlist agent quotes and
 * Club DNA pillar weights. Kept separate from WorkspaceSessionContext.tsx so
 * hub-shared-core never depends on recruitment or store-schema chunks.
 */

import React, { createContext, useContext } from 'react';
import {
  useRecruitmentDossierState,
  type RecruitmentDossierState,
} from '../hooks/useRecruitmentDossierState';
import { useWorkspaceSession } from './WorkspaceSessionContext';

const RecruitmentDossierContext = createContext<RecruitmentDossierState | null>(null);

export interface RecruitmentDossierProviderProps {
  value: RecruitmentDossierState;
  children: React.ReactNode;
}

export const RecruitmentDossierProvider: React.FC<RecruitmentDossierProviderProps> = ({
  value,
  children,
}) => (
  <RecruitmentDossierContext.Provider value={value}>{children}</RecruitmentDossierContext.Provider>
);

export function useWorkspaceRecruitmentDossier(snapshotResetNonce = 0): RecruitmentDossierState {
  const rawContext = useContext(RecruitmentDossierContext);
  const context = rawContext && typeof rawContext.saveAgentQuote === 'function' ? rawContext : null;
  const { isDemoMode, sessionResetNonce, storage } = useWorkspaceSession();
  const fallback = useRecruitmentDossierState({
    storage,
    isDemoMode,
    sessionResetNonce: sessionResetNonce + snapshotResetNonce,
    enabled: context === null,
  });
  return context ?? fallback;
}
