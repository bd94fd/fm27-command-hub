/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { parseContractDate, resolvePlayerContractMonthsLeft } from './contractExpiryHelper';
import { formatNation } from './displayValue';
import { normalizePlayerNameKey, normalizePlayerUid } from './playerIdentity';
import type { PlayerRecord } from '../types/fm27';
import type { RecruitmentTarget } from '../types/fmSave';

/**
 * The scout target a squad player maps onto. A player already in the decoded
 * scout pool keeps that pool entry, so tracking a squad player and tracking the
 * same name from the Transfers tab agree on one row.
 */
export function buildScoutTargetFromPlayer(
  player: PlayerRecord,
  scoutPool: readonly RecruitmentTarget[],
  saveDate?: string | null,
): RecruitmentTarget {
  const playerUid = normalizePlayerUid(player.uid);
  const playerNameKey = normalizePlayerNameKey(player.name);
  const matched = scoutPool.find((target) => {
    const targetUid = normalizePlayerUid(target.uid);
    if (playerUid !== null && targetUid !== null && targetUid === playerUid) {
      return true;
    }
    return playerNameKey.length > 0 && normalizePlayerNameKey(target.name) === playerNameKey;
  });
  if (matched) return matched;

  const normalizedExpires = (player.expires || '').trim().toLowerCase();
  const isFreeAgent =
    normalizedExpires.includes('free') || normalizedExpires.includes('unattached');
  let contractExpiryMonths = -1;
  if (
    typeof player.contractExpiryMonths === 'number' &&
    Number.isFinite(player.contractExpiryMonths) &&
    player.contractExpiryMonths >= 0
  ) {
    contractExpiryMonths = player.contractExpiryMonths;
  } else if (parseContractDate(saveDate) !== null && parseContractDate(player.expires) !== null) {
    const derivedMonths = resolvePlayerContractMonthsLeft(player, saveDate);
    if (typeof derivedMonths === 'number' && Number.isFinite(derivedMonths) && derivedMonths >= 0) {
      contractExpiryMonths = derivedMonths;
    }
  }

  return {
    uid: playerUid ?? 0,
    name: player.name,
    age: player.age,
    nationality: formatNation(player.nation),
    primaryPosition: player.position,
    isFreeAgent,
    contractExpiryMonths,
    expires: player.expires,
    demandedWageEur: player.wagePw || 0,
    scoutBadges: player.scoutBadges,
    traits: player.traits,
    attributes: player.attributes,
  };
}
