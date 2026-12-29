import type { PlayerRecord, SquadUnitLabel } from '../types/fm27';
import { hasRecordedAppearances } from './attributeValidity';

export interface SquadUnitPlayerLike {
  teamSlot?: number | null;
  teamType?: number | null;
  ownerTeamType?: number | null;
  teamName?: string | null;
  teamMaxAge?: number | null;
  squadUnit?: SquadUnitLabel | string | null;
  onLoan?: boolean;
  isLoanedOut?: boolean;
  loanDetails?: { parentClub?: string | null; parentClubUid?: number | null } | null;
}

const VALID_SQUAD_UNIT_LABELS: ReadonlySet<string> = new Set<SquadUnitLabel>([
  'First Team',
  'Reserves',
  'B-Team / II',
  'U23',
  'U21',
  'U20',
  'U19',
  'U18',
  'C-Team',
  'Amateur',
]);

const SQUAD_UNIT_ORDER: ReadonlyArray<SquadUnitLabel> = [
  'First Team',
  'B-Team / II',
  'Reserves',
  'U23',
  'U21',
  'U20',
  'U19',
  'U18',
  'C-Team',
  'Amateur',
];

/** Map upstream fmsave TeamType integer codes to canonical Command Hub squad unit labels. */
export function mapTeamTypeCodeToSquadUnit(
  teamType: number | null | undefined,
): SquadUnitLabel | null {
  if (typeof teamType !== 'number' || !Number.isFinite(teamType) || teamType < 0) {
    return null;
  }
  switch (teamType) {
    case 0:
      return 'First Team';
    case 1:
      return 'Reserves';
    case 3:
    case 15:
    case 16:
      return 'B-Team / II';
    case 9:
      return 'U23';
    case 10:
      return 'U21';
    case 11:
      return 'U19';
    case 12:
      return 'U18';
    case 13:
    case 17:
      return 'C-Team';
    case 14:
      return 'Amateur';
    case 18:
      return 'U20';
    default:
      return teamType >= 10 ? 'U18' : 'Reserves';
  }
}

export function isLoanedOutSquadPlayer(player: SquadUnitPlayerLike): boolean {
  if (player.isLoanedOut === true) return true;
  if (player.onLoan !== true) return false;
  // Loaned-in players carry a parentClub / parentClubUid in loanDetails.
  if (player.loanDetails?.parentClub || player.loanDetails?.parentClubUid != null) {
    return false;
  }
  return (
    typeof player.ownerTeamType === 'number' &&
    typeof player.teamType === 'number' &&
    player.ownerTeamType !== player.teamType
  );
}

function isValidTeamTypeCode(value: number | null | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

/**
 * Resolve a player's canonical squad unit using loan-aware decoded `teamType` /
 * `ownerTeamType` when available, falling back deterministically to `squadUnit`
 * and `teamSlot` for legacy cached snapshots.
 */
export function resolveSquadUnitFromPlayer(player: SquadUnitPlayerLike): SquadUnitLabel {
  const validTeamType = isValidTeamTypeCode(player.teamType) ? player.teamType : null;
  const validOwnerTeamType = isValidTeamTypeCode(player.ownerTeamType)
    ? player.ownerTeamType
    : null;

  let effectiveType: number | null;
  if (isLoanedOutSquadPlayer(player)) {
    effectiveType = validOwnerTeamType ?? validTeamType;
  } else if (player.onLoan === true) {
    effectiveType = validTeamType;
  } else {
    effectiveType = validTeamType ?? validOwnerTeamType;
  }

  const decoded = mapTeamTypeCodeToSquadUnit(effectiveType);
  if (decoded) return decoded;
  if (typeof player.squadUnit === 'string' && VALID_SQUAD_UNIT_LABELS.has(player.squadUnit)) {
    return player.squadUnit as SquadUnitLabel;
  }
  const slot =
    typeof player.teamSlot === 'number' && Number.isFinite(player.teamSlot) ? player.teamSlot : 0;
  if (slot <= 0) return 'First Team';
  if (slot === 1) return 'Reserves';
  if (slot === 2) return 'U21';
  return 'U18';
}

/**
 * First team = senior pool used by War Room, Squad, Recruitment, and Analyst.
 * Prioritizes decoded `ownerTeamType`/`teamType` (keeping loaned-out youth/reserves out of
 * First Team even if their loan-club `teamSlot` is 0), with deterministic `teamSlot` fallback.
 */
export function isFirstTeamPlayer(player: SquadUnitPlayerLike): boolean {
  return resolveSquadUnitFromPlayer(player) === 'First Team';
}

export interface DynamicSquadUnitOption {
  id: 'FIRST_TEAM' | 'LOANED_OUT' | 'ALL' | `UNIT:${SquadUnitLabel}`;
  label: string;
  count: number;
  unitLabel?: SquadUnitLabel;
  tone?: 'default' | 'amber';
}

/**
 * Build dynamic, club-specific squad unit filter options from the active squad's decoded units,
 * omitting empty units and appending `Loaned Out` (when present) and `All`.
 */
export function buildDynamicSquadUnitOptions(
  players: ReadonlyArray<SquadUnitPlayerLike> | null | undefined,
): DynamicSquadUnitOption[] {
  const list = players ?? [];
  const unitCounts = new Map<SquadUnitLabel, number>();
  let loanedOutCount = 0;

  for (const player of list) {
    const unit = resolveSquadUnitFromPlayer(player);
    unitCounts.set(unit, (unitCounts.get(unit) ?? 0) + 1);
    if (isLoanedOutSquadPlayer(player)) {
      loanedOutCount += 1;
    }
  }

  const options: DynamicSquadUnitOption[] = [];
  for (const unit of SQUAD_UNIT_ORDER) {
    const count = unitCounts.get(unit) ?? 0;
    if (count <= 0) continue;
    options.push({
      id: unit === 'First Team' ? 'FIRST_TEAM' : (`UNIT:${unit}` as const),
      label: `${unit} (${count})`,
      count,
      unitLabel: unit,
      tone: 'default',
    });
  }

  if (loanedOutCount > 0) {
    options.push({
      id: 'LOANED_OUT',
      label: `Loaned Out (${loanedOutCount})`,
      count: loanedOutCount,
      tone: 'amber',
    });
  }

  options.push({
    id: 'ALL',
    label: `All (${list.length})`,
    count: list.length,
    tone: 'default',
  });

  return options;
}

export interface SquadPoolCounts {
  firstTeam: number;
  youthReserves: number;
  fullPool: number;
}

export function countSquadPool(
  players: ReadonlyArray<PlayerRecord> | null | undefined,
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
  return counts.youthReserves > 0 ? `${base} (${counts.youthReserves} Youth/Reserves)` : base;
}

/**
 * The ONE "has played" predicate. The Squad table and the Analyst squad profile both use it,
 * so a player with 0 recorded minutes can never look "played" in one place and blank in the other.
 */
export function hasPlayerMatchStats(player: PlayerRecord): boolean {
  return (
    (player.minutes || 0) > 0 ||
    hasRecordedAppearances(player.apps) ||
    (player.goals || 0) > 0 ||
    (player.assists || 0) > 0 ||
    (typeof player.rating === 'number' && player.rating > 0)
  );
}
