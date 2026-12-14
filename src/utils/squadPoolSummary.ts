import type { PlayerRecord } from '../types/fm27';

/** First team = the senior pool the War Room and pitch builder use (`teamSlot` 0/undefined). */
export function isFirstTeamPlayer(player: PlayerRecord): boolean {
  return player.teamSlot === undefined || player.teamSlot === 0;
}

export interface SquadPoolCounts {
  firstTeam: number;
  youthReserves: number;
  fullPool: number;
}

export function countSquadPool(
  players: ReadonlyArray<PlayerRecord> | null | undefined
): SquadPoolCounts {
  const list = players ?? [];
  const firstTeam = list.filter(isFirstTeamPlayer).length;
  return {
    firstTeam,
    youthReserves: list.length - firstTeam,
    fullPool: list.length,
  };
}

/**
 * One label for Hub header, Squad header and the Analyst prompt: First Team vs Full Pool.
 * Example: `24 First Team · 31 Full Pool (7 Youth/Reserves)`.
 */
export function describeSquadPool(counts: SquadPoolCounts): string {
  const base = `${counts.firstTeam} First Team · ${counts.fullPool} Full Pool`;
  return counts.youthReserves > 0
    ? `${base} (${counts.youthReserves} Youth/Reserves)`
    : base;
}
