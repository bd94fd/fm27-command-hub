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
import type { StorageLike } from '../utils/browserStorage';
import type { ClubDnaPillarWeights } from '../utils/clubDnaWeightsSchema';
import type { ShortlistAgentQuoteMap } from '../utils/shortlistAgentQuotesSchema';

export interface UseOverlayShortlistAuditOptions {
  enabled: boolean;
  players: PlayerRecord[];
  candidateTargets: RecruitmentTarget[];
  hydratedFmSave: HydratedSaveState | null;
  liveLastMatchTactic: LastMatchTacticBlueprint | null;
  saveDate: string;
  storage?: StorageLike | null;
  clubDnaWeights?: ClubDnaPillarWeights;
  agentQuotes?: ShortlistAgentQuoteMap;
}

export function useOverlayShortlistAudit({
  enabled,
  players,
  candidateTargets,
  hydratedFmSave,
  liveLastMatchTactic,
  saveDate,
  storage,
  clubDnaWeights,
  agentQuotes,
}: UseOverlayShortlistAuditOptions): ShortlistAuditSummary | null {
  const [auditSummary, setAuditSummary] = useState<ShortlistAuditSummary | null>(null);
  const quotedTargetCacheRef = useRef<WeakMap<RecruitmentTarget, RecruitmentTarget>>(new WeakMap());

  useEffect(() => {
    if (players.length === 0 || candidateTargets.length === 0) {
      setAuditSummary(null);
      return;
    }
    if (!enabled) {
      return;
    }

    let cancelled = false;

    void Promise.all([
      import('../utils/transferAudit'),
      import('../utils/shortlistAdviceEngine'),
      import('../utils/clubDnaEngine'),
      import('../utils/shortlistAgentQuotes'),
      import('../utils/roleWeightProfilesSchema'),
    ]).then(([transferAuditMod, shortlistMod, dnaMod, quotesMod, roleWeightsMod]) => {
      if (cancelled) return;
      const decodedFinances = hydratedFmSave?.decodedPayload?.finances;
      const finances =
        decodedFinances || hydratedFmSave?.canonicalBalanceNum !== undefined
          ? {
              balanceNum: hydratedFmSave?.canonicalBalanceNum ?? decodedFinances?.balance ?? null,
              wagePayrollWeekly: decodedFinances?.wagePayrollWeekly ?? null,
              wageBudgetWeekly: decodedFinances?.wageBudgetWeekly ?? null,
              transferBudgetRemaining: decodedFinances?.transferBudgetRemaining ?? null,
              monthlyBurnRate: hydratedFmSave?.financialRunway?.monthlyBurnRate ?? null,
            }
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
        hydratedFmSave?.decodedPayload?.meta?.clubName?.trim().toLowerCase() || 'general';
      const activeRoleWeights = roleWeightsMod.getActiveRoleWeightMapForClub(
        roleWeightStore,
        roleWeightClubKey,
      );
      const summary = shortlistMod.evaluateInGameShortlist({
        shortlistTargets: effectiveTargets,
        squadPlayers: players,
        audit,
        divisionBenchmarks: hydratedFmSave?.divisionBenchmarks ?? null,
        lastMatchTactic: liveLastMatchTactic ?? hydratedFmSave?.lastMatchTactic ?? null,
        clubDnaWeights: clubDnaWeights ?? dnaMod.loadPersistedClubDnaWeights(storage),
        customRoleWeights: activeRoleWeights,
        transferBudgetRemaining: finances?.transferBudgetRemaining ?? null,
        managedClubCountry:
          hydratedFmSave?.clubCountry ?? hydratedFmSave?.decodedPayload?.meta?.clubCountry ?? null,
        gameDateIso: hydratedFmSave?.decodedPayload?.meta?.gameDateIso ?? null,
      });
      setAuditSummary(summary);
    });

    return () => {
      cancelled = true;
    };
  }, [
    enabled,
    players,
    candidateTargets,
    hydratedFmSave,
    liveLastMatchTactic,
    saveDate,
    storage,
    clubDnaWeights,
    agentQuotes,
  ]);

  return auditSummary;
}
