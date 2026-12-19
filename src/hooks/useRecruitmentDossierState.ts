/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared workspace-scoped state for shortlist agent quotes and Club DNA pillar
 * weights so RecruitmentWorkspace and global overlays (ScoutTargetDetailModal,
 * FindSimilarReplacementsDrawer, CommandPaletteModal) stay in lockstep without
 * duplicating storage reads or cross-tab subscriptions.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { subscribeCrossTabStore } from '../services/crossTabSync';
import type { StorageLike } from '../utils/browserStorage';
import {
  DNA_STORAGE_KEY,
  normalizeClubDnaWeights,
  readPersistedClubDnaWeights,
  writePersistedClubDnaWeights,
  DEFAULT_CLUB_DNA_WEIGHTS,
  type ClubDnaPillarWeights,
} from '../utils/clubDnaWeightsSchema';
import { emitFeedback, emitStorageQuotaWarning, feedback } from '../utils/feedbackBus';
import {
  readShortlistAgentQuotes,
  removeShortlistAgentQuote,
  SHORTLIST_AGENT_QUOTES_KEY,
  upsertShortlistAgentQuote,
  writeShortlistAgentQuotes,
  type ShortlistAgentQuote,
  type ShortlistAgentQuoteMap,
} from '../utils/shortlistAgentQuotesSchema';

export interface UseRecruitmentDossierStateOptions {
  storage: StorageLike | null;
  isDemoMode: boolean;
  sessionResetNonce: number;
  enabled?: boolean;
}

export interface RecruitmentDossierState {
  agentQuotes: ShortlistAgentQuoteMap;
  clubDnaWeights: ClubDnaPillarWeights;
  saveAgentQuote: (quote: ShortlistAgentQuote) => void;
  clearAgentQuote: (targetUid: number, targetName?: string) => void;
  setClubDnaWeights: (weights: ClubDnaPillarWeights) => void;
}

const EMPTY_QUOTES: ShortlistAgentQuoteMap = {};

export function useRecruitmentDossierState({
  storage,
  isDemoMode,
  sessionResetNonce,
  enabled = true,
}: UseRecruitmentDossierStateOptions): RecruitmentDossierState {
  const [agentQuotes, setAgentQuotes] = useState<ShortlistAgentQuoteMap>(() =>
    enabled ? readShortlistAgentQuotes(storage) : EMPTY_QUOTES,
  );
  const [clubDnaWeights, setClubDnaWeightsState] = useState<ClubDnaPillarWeights>(() =>
    enabled ? readPersistedClubDnaWeights(storage) : DEFAULT_CLUB_DNA_WEIGHTS,
  );

  const agentQuotesRef = useRef<ShortlistAgentQuoteMap>(agentQuotes);
  agentQuotesRef.current = agentQuotes;

  const isFirstMountRef = useRef(true);
  useEffect(() => {
    if (!enabled) return;
    if (isFirstMountRef.current) {
      isFirstMountRef.current = false;
      return;
    }
    setClubDnaWeightsState(readPersistedClubDnaWeights(storage));
    setAgentQuotes(readShortlistAgentQuotes(storage));
  }, [enabled, storage, sessionResetNonce]);

  useEffect(() => {
    if (!enabled || isDemoMode) return;
    const unsubQuotes = subscribeCrossTabStore('shortlistAgentQuotes', () => {
      setAgentQuotes(readShortlistAgentQuotes(storage));
      emitFeedback({ text: 'Shortlist agent quotes updated from another tab.', tone: 'info' });
    });
    const unsubDna = subscribeCrossTabStore('clubDnaWeights', () => {
      setClubDnaWeightsState(readPersistedClubDnaWeights(storage));
      emitFeedback({ text: 'Club DNA weights updated from another tab.', tone: 'info' });
    });
    return () => {
      unsubQuotes();
      unsubDna();
    };
  }, [enabled, isDemoMode, storage]);

  const saveAgentQuote = useCallback(
    (quote: ShortlistAgentQuote) => {
      setAgentQuotes((prev) => {
        const next = upsertShortlistAgentQuote(prev, quote);
        const result = writeShortlistAgentQuotes(next, storage);
        if (!result.ok) {
          emitStorageQuotaWarning({
            storeKey: SHORTLIST_AGENT_QUOTES_KEY,
            featureLabel: 'Shortlist agent quotes',
            quotaExceeded: result.quotaExceeded,
          });
        }
        return next;
      });
    },
    [storage],
  );

  const clearAgentQuote = useCallback(
    (targetUid: number, targetName?: string) => {
      const existing = agentQuotesRef.current[String(targetUid)];
      const priorQuote: ShortlistAgentQuote | null = existing ? { ...existing } : null;
      setAgentQuotes((prev) => {
        const next = removeShortlistAgentQuote(prev, targetUid);
        const result = writeShortlistAgentQuotes(next, storage);
        if (!result.ok) {
          emitStorageQuotaWarning({
            storeKey: SHORTLIST_AGENT_QUOTES_KEY,
            featureLabel: 'Shortlist agent quotes',
            quotaExceeded: result.quotaExceeded,
          });
        }
        return next;
      });
      if (!priorQuote) return;
      let undone = false;
      feedback.undo(
        targetName ? `Cleared agent quote for ${targetName}` : 'Cleared agent quote',
        () => {
          if (undone) return;
          undone = true;
          saveAgentQuote(priorQuote);
        },
      );
    },
    [saveAgentQuote, storage],
  );

  const setClubDnaWeights = useCallback(
    (weights: ClubDnaPillarWeights) => {
      const normalized = normalizeClubDnaWeights(weights) ?? { ...DEFAULT_CLUB_DNA_WEIGHTS };
      setClubDnaWeightsState(normalized);
      const result = writePersistedClubDnaWeights(normalized, storage);
      if (!result.ok) {
        emitStorageQuotaWarning({
          storeKey: DNA_STORAGE_KEY,
          featureLabel: 'Club DNA weights',
          quotaExceeded: result.quotaExceeded,
        });
      }
    },
    [storage],
  );

  return useMemo(
    () => ({
      agentQuotes,
      clubDnaWeights,
      saveAgentQuote,
      clearAgentQuote,
      setClubDnaWeights,
    }),
    [agentQuotes, clubDnaWeights, saveAgentQuote, clearAgentQuote, setClubDnaWeights],
  );
}
