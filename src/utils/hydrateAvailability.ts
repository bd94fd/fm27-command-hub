/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { normalizePlayerName } from './displayValue';
import type { ActiveSuspensionRecord } from '../types/fmSave';

export interface AvailabilityIndex {
  /** Every ban in the save, deduplicated, including the per-player copies. */
  suspensions: ActiveSuspensionRecord[];
  bansByUid: Map<number, ActiveSuspensionRecord[]>;
  injuredCount: number;
  isInjured: (uid?: number, name?: string) => boolean;
}

export interface AvailabilitySource {
  activeSuspensions?: ActiveSuspensionRecord[] | null;
  activeInjuries?: Array<{ playerUid?: number | null; playerName?: string | null }> | null;
  players: Array<{ activeSuspensions?: ActiveSuspensionRecord[] | null }>;
}

/**
 * A ban can appear both at the save root and on the player record, so the same
 * ban arrives twice. Deduplicate on the fields that describe the ban itself.
 */
export function buildAvailabilityIndex(decoded: AvailabilitySource): AvailabilityIndex {
  const suspensions: ActiveSuspensionRecord[] = [];
  const seen = new Set<string>();
  const pushBan = (ban: ActiveSuspensionRecord | null | undefined) => {
    if (!ban || typeof ban.matchesRemaining !== 'number' || ban.matchesRemaining <= 0) return;
    const key = `${ban.playerUid}|${ban.competitionName}|${ban.matchesRemaining}`;
    if (seen.has(key)) return;
    seen.add(key);
    suspensions.push(ban);
  };

  for (const ban of decoded.activeSuspensions || []) pushBan(ban);
  for (const player of decoded.players || []) {
    for (const ban of player.activeSuspensions || []) pushBan(ban);
  }

  const bansByUid = new Map<number, ActiveSuspensionRecord[]>();
  for (const ban of suspensions) {
    const existing = bansByUid.get(ban.playerUid) || [];
    existing.push(ban);
    bansByUid.set(ban.playerUid, existing);
  }

  const injuredUids = new Set<number>();
  const injuredNamesWithoutUid = new Set<string>();
  const allInjuredNames = new Set<string>();
  const injuredIdentities = new Set<string>();
  for (const injury of decoded.activeInjuries || []) {
    if (!injury) continue;
    const hasUid =
      typeof injury.playerUid === 'number' &&
      Number.isFinite(injury.playerUid) &&
      injury.playerUid > 0;
    const normalizedName =
      typeof injury.playerName === 'string' && injury.playerName.trim()
        ? normalizePlayerName(injury.playerName)
        : '';
    if (hasUid) {
      injuredUids.add(injury.playerUid as number);
      injuredIdentities.add(`uid:${injury.playerUid}`);
    } else if (normalizedName) {
      injuredNamesWithoutUid.add(normalizedName);
      injuredIdentities.add(`name:${normalizedName}`);
    }
    if (normalizedName) {
      allInjuredNames.add(normalizedName);
    }
  }

  return {
    suspensions,
    bansByUid,
    injuredCount: injuredIdentities.size,
    isInjured: (uid, name) => {
      const normalizedName =
        typeof name === 'string' && name.trim() ? normalizePlayerName(name) : '';
      const hasValidUid = typeof uid === 'number' && Number.isFinite(uid) && uid > 0;
      if (hasValidUid) {
        if (injuredUids.has(uid)) return true;
        if (normalizedName && injuredNamesWithoutUid.has(normalizedName)) return true;
        return false;
      }
      if (normalizedName && allInjuredNames.has(normalizedName)) return true;
      return false;
    },
  };
}
