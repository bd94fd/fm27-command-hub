/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { CompactBinaryDiffSnapshot } from './fm27BinaryDictionary';
import type {
  ClubGovernanceState,
  CompactDivisionClubSnapshot,
  FormerPlayerRecord,
} from '../types/fmSave';
import type { DecodedFmSavePayload, HydratedSaveState } from './fmSaveHydrator';
import { normalizeClubUid } from './clubKey';
import { formatDisplayDate } from './dateFormat';

/** The part of a save history point that comes from the save itself. */
export interface SaveHistoryPointDraft {
  saveName: string;
  inGameDate: string;
  clubName: string;
  players: HydratedSaveState['updatedSquad'];
  matches: HydratedSaveState['updatedMatches'];
  balance?: string;
  balanceNum: number | null;
  monthlyBurnRate: number | null;
  wagePayrollWeekly: number | null;
  wageBudgetWeekly: number | null;
  transferBudgetRemaining: number | null;
  leaguePosition: number | null;
  played: number | null;
  won: number | null;
  drawn: number | null;
  lost: number | null;
  points: number | null;
  goalsFor: number | null;
  goalsAgainst: number | null;
  tacticName: string | null;
  tacticFormation: string | null;
  tacticMentality: string | null;
  activeInjuriesCount: number;
  activeSuspensionsCount: number;
  promisesAtRiskCount: number | null;
  managerExpires: string | null;
  boardGrade: string | null;
  supporterGrade: string | null;
  binaryDiffSnapshot: CompactBinaryDiffSnapshot | null;
  divisionName?: string | null;
  divisionClubs?: CompactDivisionClubSnapshot[];
  formerPlayers?: FormerPlayerRecord[];
}

/** `#3 · 12 GP` and `3` both read as 3; anything else is no position at all. */
export function parseLeaguePosition(label: string | null | undefined): number | null {
  const parsed = Number((label || '').match(/^#?(\d+)/)?.[1] ?? '');
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

export function countPromisesAtRisk(
  governance: ClubGovernanceState | null | undefined,
): number | null {
  if (!governance || governance.seasonStatsAvailable === false) {
    return null;
  }
  return governance.playerPromiseAudits.filter(
    (promise) => promise.status === 'breached' || promise.status === 'at_risk',
  ).length;
}

export function buildBinaryDiffSnapshot(
  hydrated: HydratedSaveState,
  decoded: DecodedFmSavePayload,
): CompactBinaryDiffSnapshot | null {
  if (!decoded.tactics?.length && !decoded.binaryForensics) return null;
  const formattedDate = formatDisplayDate(hydrated.saveDateLabel);
  return {
    label: `${formattedDate} · ${decoded.meta.fileName || decoded.meta.clubName || 'FM27 Save'}`,
    inGameDate: formattedDate,
    fmBuild: decoded.binaryForensics?.fmBuild || decoded.meta.build || undefined,
    tactics: decoded.tactics || [],
    binaryForensics: decoded.binaryForensics ?? null,
  };
}

export function buildCompactDivisionClubs(
  decoded: DecodedFmSavePayload,
): CompactDivisionClubSnapshot[] {
  const summaries = decoded.divisionBenchmarks?.clubSummaries ?? [];
  const summaryByUid = new Map<number, (typeof summaries)[number]>();
  const summaryByName = new Map<string, (typeof summaries)[number]>();
  for (const s of summaries) {
    const validUid = normalizeClubUid(s.clubUid);
    if (validUid !== null) {
      summaryByUid.set(validUid, s);
    }
    const norm = s.clubName.trim().toLowerCase();
    if (norm) summaryByName.set(norm, s);
  }

  const rows = decoded.leagueStanding?.rows ?? [];
  if (rows.length > 0) {
    return rows.map((row) => {
      const validRowUid = normalizeClubUid(row.clubUid);
      const matched =
        (validRowUid !== null ? summaryByUid.get(validRowUid) : undefined) ??
        summaryByName.get(row.clubName.trim().toLowerCase());
      return {
        clubUid: validRowUid,
        clubName: row.clubName,
        position: row.position,
        reputation: matched?.reputation ?? null,
        weeklyWageBill: matched?.weeklyWageBill ?? null,
        ...(matched?.roster?.length ? { roster: matched.roster.slice(0, 15) } : {}),
      };
    });
  }

  if (summaries.length > 0) {
    return summaries.map((s) => ({
      clubUid: normalizeClubUid(s.clubUid),
      clubName: s.clubName,
      position: null,
      reputation: s.reputation ?? null,
      weeklyWageBill: s.weeklyWageBill ?? null,
      ...(s.roster.length ? { roster: s.roster.slice(0, 15) } : {}),
    }));
  }

  return [];
}

/**
 * Everything a Journey report keeps from one save, in one place, so the cold
 * start path and the import path cannot record different fields.
 */
export function buildSaveHistoryPointDraft(
  hydrated: HydratedSaveState,
  decoded: DecodedFmSavePayload,
): SaveHistoryPointDraft {
  const standing = decoded.leagueStanding;
  const divisionClubs = buildCompactDivisionClubs(decoded);
  const divisionName =
    standing?.competitionName ||
    decoded.divisionBenchmarks?.competitionName ||
    hydrated.competitionRules?.competitionName ||
    null;
  return {
    saveName: decoded.meta.fileName || decoded.meta.saveName || 'fm27-save',
    inGameDate: hydrated.saveDateLabel,
    clubName: decoded.meta.clubName || 'Managed Club',
    players: hydrated.updatedSquad,
    matches: hydrated.updatedMatches,
    balance: hydrated.balanceLabel || undefined,
    balanceNum: hydrated.canonicalBalanceNum ?? decoded.finances?.balance ?? null,
    monthlyBurnRate: hydrated.financialRunway?.monthlyBurnRate ?? null,
    wagePayrollWeekly: decoded.finances?.wagePayrollWeekly ?? null,
    wageBudgetWeekly: decoded.finances?.wageBudgetWeekly ?? null,
    transferBudgetRemaining: decoded.finances?.transferBudgetRemaining ?? null,
    leaguePosition:
      typeof standing?.position === 'number' &&
      Number.isFinite(standing.position) &&
      standing.position > 0
        ? standing.position
        : parseLeaguePosition(hydrated.leagueStandingLabel),
    played: standing?.played ?? null,
    won: standing?.won ?? null,
    drawn: standing?.drawn ?? null,
    lost: standing?.lost ?? null,
    points: standing?.points ?? null,
    goalsFor: standing?.goalsFor ?? null,
    goalsAgainst: standing?.goalsAgainst ?? null,
    tacticName: hydrated.lastMatchTactic?.tacticName ?? null,
    tacticFormation: hydrated.lastMatchTactic?.inPossessionFormation ?? null,
    tacticMentality: hydrated.lastMatchTactic?.mentality ?? null,
    activeInjuriesCount: decoded.activeInjuries?.length ?? 0,
    activeSuspensionsCount: hydrated.activeSuspensions?.length ?? 0,
    promisesAtRiskCount: countPromisesAtRisk(hydrated.governance),
    managerExpires: hydrated.governance?.managerContract.expires ?? null,
    boardGrade: hydrated.governance?.boardConfidence.grade ?? null,
    supporterGrade: hydrated.governance?.supporterConfidence.grade ?? null,
    binaryDiffSnapshot: buildBinaryDiffSnapshot(hydrated, decoded),
    divisionName,
    ...(divisionClubs.length > 0 ? { divisionClubs } : {}),
    ...(Array.isArray(decoded.formerPlayers) && decoded.formerPlayers.length > 0
      ? { formerPlayers: decoded.formerPlayers }
      : {}),
  };
}
