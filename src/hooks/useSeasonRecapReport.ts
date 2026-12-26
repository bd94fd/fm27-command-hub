/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared Season Recap input builder and memoized React hook (R834).
 * Centralizes explicit `isFastSync` gating across SeasonRecapAwardsCard and
 * SaveChroniclePanel so no caller can omit Fast Sync state.
 */

import { useMemo } from 'react';
import { useCurrency } from '../context/CurrencyContext';
import {
  buildSeasonRecapReport,
  type SeasonRecapInput,
  type SeasonRecapReport,
} from '../utils/seasonRecapAwards';

export type UseSeasonRecapReportParams = Omit<SeasonRecapInput, 'currencySymbol'> & {
  currencySymbol?: SeasonRecapInput['currencySymbol'];
};

export function buildSeasonRecapInput(
  params: UseSeasonRecapReportParams,
  fallbackCurrencySymbol?: SeasonRecapInput['currencySymbol'],
): SeasonRecapInput {
  return {
    clubName: params.clubName,
    saveDate: params.saveDate,
    players: params.players,
    matches: params.matches,
    loansOut: params.loansOut,
    leagueStanding: params.leagueStanding,
    finances: params.finances,
    governance: params.governance,
    divisionBenchmarks: params.divisionBenchmarks,
    bankBalance: params.bankBalance,
    runwayLabel: params.runwayLabel,
    tacticFormation: params.tacticFormation,
    currencySymbol: params.currencySymbol ?? fallbackCurrencySymbol,
    includeDetailedGrades: params.includeDetailedGrades,
    isFastSync: Boolean(params.isFastSync),
  };
}

export function useSeasonRecapReport(params: UseSeasonRecapReportParams): SeasonRecapReport {
  const { currencySymbol: contextCurrencySymbol } = useCurrency();
  const effectiveCurrencySymbol = params.currencySymbol ?? contextCurrencySymbol;
  const {
    clubName,
    saveDate,
    players,
    matches,
    loansOut,
    leagueStanding,
    finances,
    governance,
    divisionBenchmarks,
    bankBalance,
    runwayLabel,
    tacticFormation,
    includeDetailedGrades,
    isFastSync,
  } = params;

  return useMemo(
    () =>
      buildSeasonRecapReport(
        buildSeasonRecapInput(
          {
            clubName,
            saveDate,
            players,
            matches,
            loansOut,
            leagueStanding,
            finances,
            governance,
            divisionBenchmarks,
            bankBalance,
            runwayLabel,
            tacticFormation,
            includeDetailedGrades,
            isFastSync,
          },
          effectiveCurrencySymbol,
        ),
      ),
    [
      clubName,
      saveDate,
      players,
      matches,
      loansOut,
      leagueStanding,
      finances,
      governance,
      divisionBenchmarks,
      bankBalance,
      runwayLabel,
      tacticFormation,
      effectiveCurrencySymbol,
      includeDetailedGrades,
      isFastSync,
    ],
  );
}
