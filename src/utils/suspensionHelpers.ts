/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { PlayerRecord } from '../types/fm27';
import type { ActiveSuspensionRecord } from '../types/fmSave';

export function classifyCompetitionKind(
  competitionName?: string | null,
): 'cup' | 'continental' | 'league' | 'unknown' {
  const txt = (competitionName || '').trim().toLowerCase();
  if (!txt || txt === '--' || txt === 'league / cup') return 'unknown';
  if (/(champions|europa|conference|continental|uefa)/.test(txt)) {
    return 'continental';
  }
  if (/(cup|beker|trophy|shield|\bfa\b|pokal|coupe|copa|coppa)/.test(txt)) {
    return 'cup';
  }
  return 'league';
}

/**
 * Returns true when a suspension record still has matches remaining to serve.
 * Rejects non-finite and <= 0 values while preserving undefined match counts.
 */
export function hasActiveMatchesRemaining(ban: { matchesRemaining?: number }): boolean {
  if (ban.matchesRemaining === undefined) return true;
  return Number.isFinite(ban.matchesRemaining) && ban.matchesRemaining > 0;
}

/**
 * Returns true if a disciplinary ban applies to the given next fixture competition.
 * When nextCompetitionName is omitted/unknown, preserves conservative exclusion for tests.
 */
export function isSuspensionActiveForCompetition(
  ban: ActiveSuspensionRecord,
  nextCompetitionName?: string | null,
): boolean {
  if (!hasActiveMatchesRemaining(ban)) {
    return false;
  }
  const scope = (ban.scope || 'league').toLowerCase();
  if (scope === 'all') return true;
  if (!nextCompetitionName) return true;

  const nextNorm = nextCompetitionName.trim().toLowerCase();
  const banCompNorm = (ban.competitionName || '').trim().toLowerCase();
  if (banCompNorm && nextNorm && banCompNorm === nextNorm) {
    return true;
  }

  const nextKind = classifyCompetitionKind(nextCompetitionName);
  if (nextKind === 'unknown') return true;
  if (scope === 'cup') return nextKind === 'cup';
  if (scope === 'continental') return nextKind === 'continental';
  if (scope === 'league') return nextKind === 'league';
  return true;
}

export function formatSuspensionRemaining(
  matchesRemaining?: number | null,
  fallback = 'Active ban',
): string {
  if (
    typeof matchesRemaining === 'number' &&
    Number.isFinite(matchesRemaining) &&
    matchesRemaining > 0
  ) {
    return `${matchesRemaining}m`;
  }
  return fallback;
}

export interface SuspensionLookup {
  byUid: Map<number, ActiveSuspensionRecord>;
  byNameLower: Map<string, ActiveSuspensionRecord>;
  nextCompetitionName?: string | null;
}

export function buildSuspensionLookup(
  players: PlayerRecord[],
  activeSuspensions: ActiveSuspensionRecord[] = [],
  nextCompetitionName?: string | null,
): SuspensionLookup {
  const byUid = new Map<number, ActiveSuspensionRecord>();
  const byNameLower = new Map<string, ActiveSuspensionRecord>();

  const combined = [...activeSuspensions, ...players.flatMap((p) => p.activeSuspensions || [])];

  for (const ban of combined) {
    if (!isSuspensionActiveForCompetition(ban, nextCompetitionName)) continue;
    if (typeof ban.playerUid === 'number' && Number.isFinite(ban.playerUid) && ban.playerUid > 0) {
      byUid.set(ban.playerUid, ban);
    } else if (ban.playerName) {
      byNameLower.set(ban.playerName.trim().toLowerCase(), ban);
    }
  }

  return { byUid, byNameLower, nextCompetitionName };
}

export function getPlayerSuspension(
  player: PlayerRecord,
  lookup: SuspensionLookup,
): ActiveSuspensionRecord | undefined {
  const hasPositivePlayerUid =
    typeof player.uid === 'number' && Number.isFinite(player.uid) && player.uid > 0;
  if (hasPositivePlayerUid && lookup.byUid.has(player.uid!)) {
    return lookup.byUid.get(player.uid!);
  }
  const nameLower = player.name.trim().toLowerCase();
  const byName = lookup.byNameLower.get(nameLower);
  if (byName) {
    const hasPositiveBanUid =
      typeof byName.playerUid === 'number' &&
      Number.isFinite(byName.playerUid) &&
      byName.playerUid > 0;
    if (!hasPositivePlayerUid || !hasPositiveBanUid || byName.playerUid === player.uid) {
      return byName;
    }
  }
  if (!hasPositivePlayerUid && nameLower) {
    for (const ban of lookup.byUid.values()) {
      if (ban.playerName && ban.playerName.trim().toLowerCase() === nameLower) {
        return ban;
      }
    }
  }
  return player.activeSuspensions?.find((b) =>
    isSuspensionActiveForCompetition(b, lookup.nextCompetitionName),
  );
}
