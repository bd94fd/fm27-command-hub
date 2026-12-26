/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Lazily computes `ShortlistAuditSummary` for global overlays (`PlayerDetailModal`
 * and `FindSimilarReplacementsDrawer`) via dynamic `import()` so `shortlistAdviceEngine`
 * and `transferAudit` never leak into the eager `index-*.js` entry bundle.
 */

import { useEffect, useRef, useState } from 'react';
import type { PlayerRecord } from '../types/fm27';
import type { LastMatchTacticBlueprint, RecruitmentTarget } from '../types/fmSave';
import type { HydratedSaveState } from '../utils/fmSaveHydrator';
import type { ShortlistAuditSummary } from '../utils/shortlistAdviceEngine';
import type { ClubFinancialInput } from '../utils/transferAudit';
import type { StorageLike } from '../utils/browserStorage';
import { resolveClubKey } from '../utils/clubKey';
import { resolveCurrencySymbol, type CurrencySymbol } from '../utils/formatting';
import type { ClubDnaPillarWeights } from '../utils/clubDnaWeightsSchema';
import type { ShortlistAgentQuoteMap } from '../utils/shortlistAgentQuotesSchema';

type OverlayShortlistAuditModules = readonly [
  typeof import('../utils/transferAudit'),
  typeof import('../utils/shortlistAdviceEngine'),
  typeof import('../utils/clubDnaEngine'),
  typeof import('../utils/shortlistAgentQuotes'),
  typeof import('../utils/roleWeightProfilesSchema'),
  typeof import('../utils/shortlistBidRealism')?,
];

const loadDefaultOverlayShortlistAuditModules = (): Promise<OverlayShortlistAuditModules> =>
  Promise.all([
    import('../utils/transferAudit'),
    import('../utils/shortlistAdviceEngine'),
    import('../utils/clubDnaEngine'),
    import('../utils/shortlistAgentQuotes'),
    import('../utils/roleWeightProfilesSchema'),
    import('../utils/shortlistBidRealism'),
  ]);

export interface UseOverlayShortlistAuditOptions {
  enabled: boolean;
  players: PlayerRecord[];
  candidateTargets: RecruitmentTarget[];
  hydratedFmSave: HydratedSaveState | null;
  liveLastMatchTactic: LastMatchTacticBlueprint | null;
  saveDate: string;
  clubKey?: string;
  currencySymbol?: CurrencySymbol;
  storage?: StorageLike | null;
  clubDnaWeights?: ClubDnaPillarWeights;
  agentQuotes?: ShortlistAgentQuoteMap;
  /** Optional test hook for simulating dynamic import rejections deterministically. */
  loadModules?: () => Promise<OverlayShortlistAuditModules>;
}

export function useOverlayShortlistAudit({
  enabled,
  players,
  candidateTargets,
  hydratedFmSave,
  liveLastMatchTactic,
  saveDate,
  clubKey,
  currencySymbol,
  storage,
  clubDnaWeights,
  agentQuotes,
  loadModules = loadDefaultOverlayShortlistAuditModules,
}: UseOverlayShortlistAuditOptions): ShortlistAuditSummary | null {
  const [auditSummary, setAuditSummary] = useState<ShortlistAuditSummary | null>(null);
  const [roleWeightRevision, setRoleWeightRevision] = useState(0);
  const quotedTargetCacheRef = useRef<WeakMap<RecruitmentTarget, RecruitmentTarget>>(new WeakMap());

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    let unsubscribe: (() => void) | null = null;

    void import('../utils/roleWeightProfilesSchema')
      .then((roleWeightsMod) => {
        if (cancelled) return;
        unsubscribe = roleWeightsMod.subscribeRoleWeightProfilesUpdates(() => {
          setRoleWeightRevision((rev) => rev + 1);
        }, storage);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        console.warn('[useOverlayShortlistAudit] Failed to subscribe to role weight updates:', err);
      });

    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, [enabled, storage]);

  useEffect(() => {
    if (players.length === 0 || candidateTargets.length === 0) {
      setAuditSummary(null);
      return;
    }
    if (!enabled) {
      return;
    }

    let cancelled = false;
    const controller = new AbortController();

    void loadModules()
      .then(
        async ([
          transferAuditMod,
          shortlistMod,
          dnaMod,
          quotesMod,
          roleWeightsMod,
          bidRealismMod,
        ]) => {
          if (cancelled || controller.signal.aborted) return;
          const decodedFinances = hydratedFmSave?.decodedPayload?.finances;
          const resolvedCurrency =
            currencySymbol ??
            (hydratedFmSave?.balanceLabel || hydratedFmSave?.wageComplianceLabel
              ? resolveCurrencySymbol(
                  hydratedFmSave?.balanceLabel,
                  hydratedFmSave?.wageComplianceLabel,
                )
              : undefined);
          const finances: ClubFinancialInput | undefined =
            decodedFinances || hydratedFmSave?.canonicalBalanceNum !== undefined
              ? {
                  balanceNum:
                    hydratedFmSave?.canonicalBalanceNum ?? decodedFinances?.balance ?? null,
                  wagePayrollWeekly: decodedFinances?.wagePayrollWeekly ?? null,
                  wageBudgetWeekly: decodedFinances?.wageBudgetWeekly ?? null,
                  transferBudgetRemaining: decodedFinances?.transferBudgetRemaining ?? null,
                  monthlyBurnRate: hydratedFmSave?.financialRunway?.monthlyBurnRate ?? null,
                  ...(resolvedCurrency ? { currencySymbol: resolvedCurrency } : {}),
                }
              : resolvedCurrency
                ? { currencySymbol: resolvedCurrency }
                : undefined;

          const effectiveTargets = agentQuotes
            ? quotesMod.stabilizeQuotedTargets(
                candidateTargets,
                quotesMod.applyAgentQuotesToTargets(candidateTargets, agentQuotes),
                quotedTargetCacheRef.current,
              )
            : candidateTargets;

          const audit = transferAuditMod.buildSquadTransferAudit(
            players,
            saveDate,
            finances,
            hydratedFmSave?.divisionBenchmarks ?? null,
          );
          const roleWeightStore = roleWeightsMod.readRoleWeightProfilesStore(storage);
          const roleWeightClubKey =
            clubKey?.trim() ||
            resolveClubKey(
              hydratedFmSave?.decodedPayload?.meta?.clubName ?? null,
              hydratedFmSave?.decodedPayload?.meta?.clubUid ?? null,
            );
          const activeRoleWeights = roleWeightsMod.getActiveRoleWeightMapForClub(
            roleWeightStore,
            roleWeightClubKey,
          );
          const managedClubCountry =
            hydratedFmSave?.clubCountry ??
            hydratedFmSave?.decodedPayload?.meta?.clubCountry ??
            null;
          const gameDateIso = hydratedFmSave?.decodedPayload?.meta?.gameDateIso ?? null;
          const managedClubReputation = hydratedFmSave?.clubReputation ?? null;
          const baseSummary = await shortlistMod.evaluateInGameShortlistAsync(
            {
              shortlistTargets: effectiveTargets,
              squadPlayers: players,
              audit,
              divisionBenchmarks: hydratedFmSave?.divisionBenchmarks ?? null,
              lastMatchTactic: liveLastMatchTactic ?? hydratedFmSave?.lastMatchTactic ?? null,
              clubDnaWeights: clubDnaWeights ?? dnaMod.loadPersistedClubDnaWeights(storage),
              customRoleWeights: activeRoleWeights,
              transferBudgetRemaining: finances?.transferBudgetRemaining ?? null,
              managedClubReputation,
              managedClubCountry,
              gameDateIso,
            },
            { signal: controller.signal },
          );
          if (cancelled || controller.signal.aborted || !baseSummary) return;
          const summary = bidRealismMod
            ? bidRealismMod.attachBidRealismToShortlistAudit(baseSummary, {
                audit,
                transferBudgetRemaining: finances?.transferBudgetRemaining ?? null,
                managedClubReputation,
                managedClubCountry,
                gameDateIso,
              })
            : baseSummary;
          setAuditSummary(summary);
        },
      )
      .catch((err: unknown) => {
        if (cancelled) return;
        console.warn('[useOverlayShortlistAudit] Failed to load shortlist audit modules:', err);
        setAuditSummary(null);
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [
    enabled,
    players,
    candidateTargets,
    hydratedFmSave,
    liveLastMatchTactic,
    saveDate,
    clubKey,
    currencySymbol,
    storage,
    clubDnaWeights,
    agentQuotes,
    roleWeightRevision,
    loadModules,
  ]);

  return auditSummary;
}
