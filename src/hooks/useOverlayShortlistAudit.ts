/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Lazily computes `ShortlistAuditSummary` for global overlays (`PlayerDetailModal`
 * and `FindSimilarReplacementsDrawer`) via dynamic `import()` so `shortlistAdviceEngine`
 * and `transferAudit` never leak into the eager `index-*.js` entry bundle.
 */

import { useEffect, useState } from 'react';
import type { PlayerRecord } from '../types/fm27';
import type {
  ClubGovernanceState,
  LastMatchTacticBlueprint,
  RecruitmentTarget,
} from '../types/fmSave';
import type { HydratedSaveState } from '../utils/fmSaveHydrator';
import type { ShortlistAuditSummary } from '../utils/shortlistAdviceEngine';
import type { StorageLike } from '../utils/browserStorage';

export interface UseOverlayShortlistAuditOptions {
  enabled: boolean;
  players: PlayerRecord[];
  candidateTargets: RecruitmentTarget[];
  hydratedFmSave: HydratedSaveState | null;
  liveGovernance: ClubGovernanceState | null;
  liveLastMatchTactic: LastMatchTacticBlueprint | null;
  saveDate: string;
  storage?: StorageLike | null;
}

export function useOverlayShortlistAudit({
  enabled,
  players,
  candidateTargets,
  hydratedFmSave,
  liveGovernance,
  liveLastMatchTactic,
  saveDate,
  storage,
}: UseOverlayShortlistAuditOptions): ShortlistAuditSummary | null {
  const [auditSummary, setAuditSummary] = useState<ShortlistAuditSummary | null>(null);

  useEffect(() => {
    if (!enabled || players.length === 0 || candidateTargets.length === 0) {
      setAuditSummary(null);
      return;
    }

    let cancelled = false;

    void Promise.all([
      import('../utils/transferAudit'),
      import('../utils/shortlistAdviceEngine'),
      import('../utils/clubDnaEngine'),
    ]).then(([transferAuditMod, shortlistMod, dnaMod]) => {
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

      const audit = transferAuditMod.buildSquadTransferAudit(
        players,
        saveDate,
        finances,
        hydratedFmSave?.divisionBenchmarks ?? null,
      );
      const summary = shortlistMod.evaluateInGameShortlist({
        shortlistTargets: candidateTargets,
        squadPlayers: players,
        audit,
        divisionBenchmarks: hydratedFmSave?.divisionBenchmarks ?? null,
        lastMatchTactic: liveLastMatchTactic ?? hydratedFmSave?.lastMatchTactic ?? null,
        clubDnaWeights: dnaMod.loadPersistedClubDnaWeights(storage),
        transferBudgetRemaining: finances?.transferBudgetRemaining ?? null,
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
    liveGovernance,
    liveLastMatchTactic,
    saveDate,
    storage,
  ]);

  return auditSummary;
}
