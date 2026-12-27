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
import type { StorageLike, StorageWriteResult } from '../utils/browserStorage';
import {
  DNA_STORAGE_KEY,
  normalizeClubDnaWeights,
  readPersistedClubDnaWeights,
  writePersistedClubDnaWeights,
  DEFAULT_CLUB_DNA_WEIGHTS,
  type ClubDnaPillarWeights,
} from '../utils/clubDnaWeightsSchema';
import { emitFeedback, emitStorageQuotaWarning, feedback } from '../utils/feedbackBus';
import { captureEvent, reportWorkflowFailure } from '../utils/telemetry';
import {
  readShortlistAgentQuotes,
  removeShortlistAgentQuote,
  SHORTLIST_AGENT_QUOTES_KEY,
  subscribeShortlistAgentQuotesUpdates,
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

function reportDossierWorkflowFailure(
  store: 'shortlist_agent_quotes' | 'club_dna_weights',
  stage: string,
  featureLabel: string,
  operation: 'put' | 'delete',
): void {
  reportWorkflowFailure({
    scope: `${store}.storage`,
    stage,
    message: `${featureLabel} ${stage.replace('_', ' ')} failed in browser storage`,
    event: { name: 'storage_write_failed', properties: { store, operation } },
  });
}

function reportQuoteStorageFailure(
  result: StorageWriteResult,
  stage: 'save_quote' | 'clear_quote',
  operation: 'put' | 'delete',
): void {
  emitStorageQuotaWarning({
    storeKey: SHORTLIST_AGENT_QUOTES_KEY,
    featureLabel: 'Shortlist agent quotes',
    quotaExceeded: result.quotaExceeded,
  });
  reportDossierWorkflowFailure(
    'shortlist_agent_quotes',
    stage,
    'Shortlist agent quotes',
    operation,
  );
}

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
  const isSelfWritingQuotesRef = useRef(false);

  const applyQuotes = useCallback((next: ShortlistAgentQuoteMap) => {
    agentQuotesRef.current = next;
    setAgentQuotes(next);
  }, []);

  const isFirstMountRef = useRef(true);
  useEffect(() => {
    if (!enabled) return;
    if (isFirstMountRef.current) {
      isFirstMountRef.current = false;
      return;
    }
    setClubDnaWeightsState(readPersistedClubDnaWeights(storage));
    applyQuotes(readShortlistAgentQuotes(storage));
  }, [enabled, storage, sessionResetNonce, applyQuotes]);

  useEffect(() => {
    if (!enabled) return;
    return subscribeShortlistAgentQuotesUpdates(() => {
      if (isSelfWritingQuotesRef.current) return;
      const freshQuotes = readShortlistAgentQuotes(storage);
      if (JSON.stringify(freshQuotes) === JSON.stringify(agentQuotesRef.current)) return;
      applyQuotes(freshQuotes);
    }, storage);
  }, [enabled, storage, applyQuotes]);

  useEffect(() => {
    if (!enabled || isDemoMode) return;
    const unsubQuotes = subscribeCrossTabStore('shortlistAgentQuotes', () => {
      applyQuotes(readShortlistAgentQuotes(storage));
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
  }, [enabled, isDemoMode, storage, applyQuotes]);

  const writeQuotesGuarded = useCallback(
    (next: ShortlistAgentQuoteMap): StorageWriteResult => {
      isSelfWritingQuotesRef.current = true;
      try {
        const result = writeShortlistAgentQuotes(next, storage);
        return result;
      } finally {
        isSelfWritingQuotesRef.current = false;
      }
    },
    [storage],
  );

  const saveAgentQuote = useCallback(
    (quote: ShortlistAgentQuote) => {
      const prev = agentQuotesRef.current;
      const isUpdate = Object.hasOwn(prev, String(quote.targetUid));
      const next = upsertShortlistAgentQuote(prev, quote);
      applyQuotes(next);
      const result = writeQuotesGuarded(next);
      if (!result.ok) {
        reportQuoteStorageFailure(result, 'save_quote', 'put');
        return;
      }
      captureEvent('agent_quote_saved', {
        interest: quote.interest,
        deal_type: quote.dealType,
        has_dismiss_reason: Boolean(quote.dismissReason),
        has_notes: Boolean(quote.notes?.trim()),
        is_update: isUpdate,
      });
    },
    [applyQuotes, writeQuotesGuarded],
  );

  const clearAgentQuote = useCallback(
    (targetUid: number, targetName?: string) => {
      const prev = agentQuotesRef.current;
      const existing = prev[String(targetUid)];
      const priorQuote: ShortlistAgentQuote | null = existing ? { ...existing } : null;
      const next = removeShortlistAgentQuote(prev, targetUid);
      applyQuotes(next);
      const result = writeQuotesGuarded(next);
      if (!result.ok) {
        reportQuoteStorageFailure(result, 'clear_quote', 'delete');
      } else if (priorQuote) {
        captureEvent('agent_quote_cleared');
      }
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
    [applyQuotes, saveAgentQuote, writeQuotesGuarded],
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
        reportDossierWorkflowFailure('club_dna_weights', 'save_weights', 'Club DNA weights', 'put');
        return;
      }
      const isDefault =
        normalized.physicalIntensity === DEFAULT_CLUB_DNA_WEIGHTS.physicalIntensity &&
        normalized.technicalSecurity === DEFAULT_CLUB_DNA_WEIGHTS.technicalSecurity &&
        normalized.tacticalDiscipline === DEFAULT_CLUB_DNA_WEIGHTS.tacticalDiscipline &&
        normalized.aerialDominance === DEFAULT_CLUB_DNA_WEIGHTS.aerialDominance;
      captureEvent('club_dna_weights_updated', { is_default: isDefault });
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
