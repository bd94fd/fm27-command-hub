/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * R524: Pure cross-snapshot Relegated Club Raids detector.
 * Compares compact division club membership lists between two save snapshots to
 * identify clubs that dropped out of the division (excluding likely promoted
 * top-finish clubs) and surfaces their visible bargain transfer targets.
 * Strictly read-only with zero raw CA/PA.
 */

import type { SaveHistoryPoint } from '../services/saveCache';
import type { CompactDivisionClubSnapshot, RivalPlayerSummary } from '../types/fmSave';
import { normalizeClubUid } from './clubKey';
import {
  DEFAULT_CURRENCY_SYMBOL,
  MISSING_VALUE,
  formatDisplayDate,
  formatWeeklyWage,
  type CurrencySymbol,
} from './formatting';

export interface RelegatedClubRaidEntry {
  clubUid: number | null;
  clubName: string;
  previousPosition: number | null;
  reputation: number | null;
  weeklyWageBill: number | null;
  targets: RivalPlayerSummary[];
}

export interface RelegatedClubRaidsReport {
  available: boolean;
  fromDivisionName: string | null;
  toDivisionName: string | null;
  sameDivision: boolean;
  relegatedClubs: RelegatedClubRaidEntry[];
  totalTargets: number;
  unavailableReason: string | null;
}

function normClubKey(name: string): string {
  return name.trim().toLowerCase();
}

function clubPresentInList(
  club: CompactDivisionClubSnapshot,
  list: readonly CompactDivisionClubSnapshot[],
): boolean {
  const clubUid = normalizeClubUid(club.clubUid);
  if (clubUid !== null) {
    if (list.some((c) => normalizeClubUid(c.clubUid) === clubUid)) return true;
  }
  const key = normClubKey(club.clubName);
  if (!key) return false;
  return list.some((c) => normClubKey(c.clubName) === key);
}

/**
 * Detects clubs that dropped out of the division between `fromSnapshot` and `toSnapshot`,
 * filtering out likely promoted clubs (top 3 finishes when division size >= 8) so managers
 * can focus on relegated fire-sale raid targets.
 */
export function detectRelegatedClubRaids(
  fromSnapshot: Pick<SaveHistoryPoint, 'divisionName' | 'divisionClubs'> | null | undefined,
  toSnapshot: Pick<SaveHistoryPoint, 'divisionName' | 'divisionClubs'> | null | undefined,
): RelegatedClubRaidsReport {
  const fromClubs = Array.isArray(fromSnapshot?.divisionClubs) ? fromSnapshot.divisionClubs : [];
  const toClubs = Array.isArray(toSnapshot?.divisionClubs) ? toSnapshot.divisionClubs : [];
  const fromDiv = fromSnapshot?.divisionName ?? null;
  const toDiv = toSnapshot?.divisionName ?? null;

  if (fromClubs.length === 0 || toClubs.length === 0) {
    return {
      available: false,
      fromDivisionName: fromDiv,
      toDivisionName: toDiv,
      sameDivision: false,
      relegatedClubs: [],
      totalTargets: 0,
      unavailableReason:
        'Division club lists were not stored in one or both snapshots. Sync saves across seasons with full division standings to unlock Relegated Club Raids.',
    };
  }

  const sameDivision = !fromDiv || !toDiv || normClubKey(fromDiv) === normClubKey(toDiv);

  if (!sameDivision) {
    return {
      available: false,
      fromDivisionName: fromDiv,
      toDivisionName: toDiv,
      sameDivision: false,
      relegatedClubs: [],
      totalTargets: 0,
      unavailableReason: `Snapshots are from different divisions (${fromDiv} vs ${toDiv}), so relegation turnover cannot be compared directly.`,
    };
  }

  const divisionSize = fromClubs.length;
  const promotionCutoff =
    divisionSize >= 12 ? Math.max(7, Math.floor(divisionSize / 2)) : divisionSize >= 8 ? 3 : 1;

  const relegatedClubs: RelegatedClubRaidEntry[] = [];
  for (const club of fromClubs) {
    if (clubPresentInList(club, toClubs)) continue;
    const prevPos =
      typeof club.position === 'number' && Number.isFinite(club.position) && club.position > 0
        ? club.position
        : null;
    // Exclude clubs with unknown/null league position or upper-half/playoff-zone finishes
    if (prevPos === null || prevPos <= promotionCutoff) {
      continue;
    }
    const targets = Array.isArray(club.roster)
      ? [...club.roster].sort(
          (a, b) =>
            (b.abilityStars ?? 0) - (a.abilityStars ?? 0) ||
            (b.wagePw ?? 0) - (a.wagePw ?? 0) ||
            a.name.localeCompare(b.name),
        )
      : [];
    relegatedClubs.push({
      clubUid: club.clubUid,
      clubName: club.clubName,
      previousPosition: prevPos,
      reputation: club.reputation ?? null,
      weeklyWageBill: club.weeklyWageBill ?? null,
      targets,
    });
  }

  relegatedClubs.sort(
    (a, b) =>
      (b.previousPosition ?? -1) - (a.previousPosition ?? -1) ||
      (b.reputation ?? 0) - (a.reputation ?? 0) ||
      a.clubName.localeCompare(b.clubName),
  );

  const totalTargets = relegatedClubs.reduce((sum, club) => sum + club.targets.length, 0);

  return {
    available: true,
    fromDivisionName: fromDiv,
    toDivisionName: toDiv,
    sameDivision: true,
    relegatedClubs,
    totalTargets,
    unavailableReason: null,
  };
}

export function buildRelegatedClubRaidAnalystPrompt(options: {
  managedClubName: string;
  club: RelegatedClubRaidEntry;
  divisionName?: string | null;
  currencySymbol?: CurrencySymbol;
}): string {
  const {
    managedClubName,
    club,
    divisionName = null,
    currencySymbol = DEFAULT_CURRENCY_SYMBOL,
  } = options;
  const divTxt = divisionName ? ` from ${divisionName}` : '';
  const posTxt = club.previousPosition ? ` (finished #${club.previousPosition})` : '';
  const targetTxt = club.targets
    .slice(0, 6)
    .map((p) => {
      const wage =
        typeof p.wagePw === 'number' && p.wagePw > 0
          ? formatWeeklyWage(p.wagePw, currencySymbol)
          : `wage ${MISSING_VALUE}`;
      const exp = p.contractEnd ? `exp ${formatDisplayDate(p.contractEnd)}` : '';
      return `${p.name} (${p.position}${p.age ? `, ${p.age}y` : ''}, ${wage}${exp ? `, ${exp}` : ''})`;
    })
    .join('; ');
  return `Evaluate bargain transfer raid targets at newly relegated ${club.clubName}${divTxt}${posTxt} for ${managedClubName}.${
    targetTxt ? ` Visible roster candidates: ${targetTxt}.` : ''
  } Prioritize realistic value signings, expiring contracts, and wage-sustainable upgrades.`;
}
