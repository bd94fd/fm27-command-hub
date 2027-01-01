/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * R781: Shared active-squad filter for decoded `agreedDeals`.
 * Ensures both `buildProjectedWageRoomSummary` and `buildPostDealBudgetLedger`
 * exclude already-arrived players identically (by positive UID first, then
 * normalized player name) while preserving `isActiveClubPlayer` so trialists
 * never suppress valid agreed incoming deals.
 */

import type { PlayerRecord } from '../types/fm27';
import type { AgreedIncomingDeal } from '../types/fmSave';
import { isActiveClubPlayer } from './loanSemantics';
import { normalizeNameKey } from './valueGuards';

export type ActiveSquadPlayerForDealMatch = Pick<
  PlayerRecord,
  'uid' | 'name' | 'onTrial' | 'onLoan' | 'loanDetails'
>;

export function normalizeAgreedDealPlayerName(name: string | null | undefined): string {
  return normalizeNameKey(name);
}

/**
 * Returns only agreed incoming deals whose player is not already present on
 * the active club squad (matched by positive UID or normalized player name).
 * Trialists (`onTrial: true`) are excluded from active-squad matching.
 */
export function filterPendingAgreedIncomingDeals(
  agreedDeals: ReadonlyArray<AgreedIncomingDeal> | null | undefined,
  players: ReadonlyArray<ActiveSquadPlayerForDealMatch> | null | undefined,
): AgreedIncomingDeal[] {
  if (!Array.isArray(agreedDeals) || agreedDeals.length === 0) return [];

  const activeUids = new Set<number>();
  const activeNames = new Set<string>();
  if (Array.isArray(players)) {
    for (const player of players) {
      if (!isActiveClubPlayer(player)) continue;
      if (typeof player.uid === 'number' && Number.isFinite(player.uid) && player.uid > 0) {
        activeUids.add(player.uid);
      }
      const nameKey = normalizeAgreedDealPlayerName(player.name);
      if (nameKey) activeNames.add(nameKey);
    }
  }

  return agreedDeals.filter((deal): deal is AgreedIncomingDeal => {
    if (!deal || !deal.playerName?.trim()) return false;
    const matchedByUid =
      typeof deal.playerUid === 'number' &&
      Number.isFinite(deal.playerUid) &&
      deal.playerUid > 0 &&
      activeUids.has(deal.playerUid);
    if (matchedByUid) return false;
    const nameKey = normalizeAgreedDealPlayerName(deal.playerName);
    if (nameKey && activeNames.has(nameKey)) return false;
    return true;
  });
}
