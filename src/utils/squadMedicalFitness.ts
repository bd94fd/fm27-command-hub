/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Read-only squad medical & fitness readiness selector.
 * Reuses existing availability, suspension, durability, and squad-unit helpers
 * without exposing raw CA, raw PA, or hidden attributes.
 */

import type { PlayerRecord } from '../types/fm27';
import type { ActiveSuspensionRecord, UpcomingFixtureRecord } from '../types/fmSave';
import { computeDurabilityProfile, type PlayerDurabilityProfile } from './playerDurability';
import { formatDisplayDate, formatShortChartDate } from './dateFormat';
import { isPlaceholderValue, MISSING_VALUE, normalizePlayerName } from './displayValue';
import { parseFmDate } from './fmDate';
import type { DecodedFmSavePayload } from './fmSaveHydrator';
import { buildAvailabilityIndex } from './hydrateAvailability';
import { isFirstTeamPlayer, isLoanedOutSquadPlayer } from './squadPoolSummary';
import { isSuspensionActiveForCompetition } from './suspensionHelpers';

export type MedicalScope = 'first_team' | 'full_pool';
export type DecodedActiveInjury = DecodedFmSavePayload['activeInjuries'][number];

export const LOW_CONDITION_THRESHOLD = 90;
export const LOW_SHARPNESS_THRESHOLD = 70;

export interface MedicalReturnFixture {
  opponent: string;
  venue: 'H' | 'A' | null;
  competition: string;
  dateLabel: string;
  label: string;
}

export interface ActiveInjuryItem {
  key: string;
  player: PlayerRecord | null;
  playerName: string;
  position: string | null;
  typeName: string;
  severity: string | null;
  cause: string | null;
  expectedReturnRaw: string | null;
  expectedReturnLabel: string | null;
  expectedReturnTimestamp: number | null;
  matchesMissed: number | null;
  returnFixture: MedicalReturnFixture | null;
}

export interface ActiveSuspensionItem {
  key: string;
  player: PlayerRecord | null;
  playerName: string;
  position: string | null;
  matchesRemaining: number;
  competitionName: string;
  scope: ActiveSuspensionRecord['scope'];
  reason: string | null;
  missesNextMatch: boolean;
}

export interface InjuryProneStarterItem {
  key: string;
  player: PlayerRecord;
  durability: PlayerDurabilityProfile;
  riskTags: string[];
  riskBadge: 'Injury-Prone' | 'Load Risk';
}

export interface LowConditionItem {
  key: string;
  player: PlayerRecord;
  condition: number;
}

export interface LowSharpnessItem {
  key: string;
  player: PlayerRecord;
  sharpness: number;
}

export interface SquadMedicalFitnessInput {
  players: readonly PlayerRecord[];
  activeInjuries?: readonly DecodedActiveInjury[] | null;
  activeSuspensions?: readonly ActiveSuspensionRecord[] | null;
  upcomingFixtures?: readonly UpcomingFixtureRecord[] | null;
  scope: MedicalScope;
}

export interface SquadMedicalFitnessReport {
  scope: MedicalScope;
  scopedPlayerCount: number;
  firstTeamCount: number;
  fullPoolCount: number;
  activeInjuries: ActiveInjuryItem[];
  activeSuspensions: ActiveSuspensionItem[];
  injuryProneStarters: InjuryProneStarterItem[];
  lowCondition: LowConditionItem[];
  lowSharpness: LowSharpnessItem[];
  conditionDecodedCount: number;
  sharpnessDecodedCount: number;
}

interface DatedFixture {
  fixture: UpcomingFixtureRecord;
  timestamp: number;
  dateLabel: string;
}

function cleanOptionalText(raw?: string | null): string | null {
  if (isPlaceholderValue(raw)) return null;
  return String(raw).trim();
}

/**
 * Normalizes 1–100 percentage metrics (condition, sharpness), treating 0
 * sentinels and non-finite / out-of-range values as missing.
 */
export function normalizeFitnessPercent(raw?: number | null): number | null {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return null;
  const rounded = Math.round(raw);
  return rounded > 0 && rounded <= 100 ? rounded : null;
}

function toUtcDayTimestamp(raw?: string | null): number | null {
  const cleaned = cleanOptionalText(raw);
  if (!cleaned) return null;
  const parsed = parseFmDate(cleaned, { allowBareYear: false });
  if (!parsed) return null;
  return Date.UTC(parsed.getUTCFullYear(), parsed.getUTCMonth(), parsed.getUTCDate());
}

function buildDatedFixtures(
  upcomingFixtures: readonly UpcomingFixtureRecord[] | null | undefined,
): DatedFixture[] {
  const list: DatedFixture[] = [];
  for (const fixture of upcomingFixtures ?? []) {
    if (!fixture) continue;
    const rawDate = cleanOptionalText(fixture.dateIso) ?? cleanOptionalText(fixture.dateDmy);
    const timestamp = toUtcDayTimestamp(rawDate);
    if (timestamp === null || !rawDate) continue;
    list.push({
      fixture,
      timestamp,
      dateLabel: formatShortChartDate(rawDate),
    });
  }
  list.sort((a, b) => a.timestamp - b.timestamp);
  return list;
}

function resolveFixtureVenue(fixture: UpcomingFixtureRecord): 'H' | 'A' | null {
  if (fixture.venue === 'H' || fixture.venue === 'A') return fixture.venue;
  const legacyIsHome = (fixture as { isHome?: unknown }).isHome;
  if (typeof legacyIsHome === 'boolean') return legacyIsHome ? 'H' : 'A';
  return null;
}

function resolveReturnFixture(
  expectedReturnTimestamp: number | null,
  datedFixtures: readonly DatedFixture[],
): { matchesMissed: number | null; returnFixture: MedicalReturnFixture | null } {
  if (expectedReturnTimestamp === null || datedFixtures.length === 0) {
    return { matchesMissed: null, returnFixture: null };
  }
  let matchesMissed = 0;
  let matched: DatedFixture | null = null;
  for (const entry of datedFixtures) {
    if (entry.timestamp < expectedReturnTimestamp) {
      matchesMissed += 1;
    } else if (!matched) {
      matched = entry;
    }
  }
  if (!matched) {
    return { matchesMissed, returnFixture: null };
  }
  const venue = resolveFixtureVenue(matched.fixture);
  return {
    matchesMissed,
    returnFixture: {
      opponent: matched.fixture.opponent,
      venue,
      competition: matched.fixture.competition,
      dateLabel: matched.dateLabel,
      label: venue ? `vs ${matched.fixture.opponent} (${venue})` : `vs ${matched.fixture.opponent}`,
    },
  };
}

function buildPlayerLookup(players: readonly PlayerRecord[]): {
  byUid: Map<number, PlayerRecord>;
  byName: Map<string, PlayerRecord>;
} {
  const byUid = new Map<number, PlayerRecord>();
  const byName = new Map<string, PlayerRecord>();
  for (const player of players) {
    if (typeof player.uid === 'number' && Number.isFinite(player.uid) && player.uid > 0) {
      byUid.set(player.uid, player);
    }
    const norm =
      typeof player.name === 'string' && player.name ? normalizePlayerName(player.name) : '';
    if (norm && !byName.has(norm)) {
      byName.set(norm, player);
    }
  }
  return { byUid, byName };
}

function matchPlayer(
  lookup: { byUid: Map<number, PlayerRecord>; byName: Map<string, PlayerRecord> },
  uid?: number | null,
  name?: string | null,
): PlayerRecord | null {
  if (typeof uid === 'number' && Number.isFinite(uid) && uid > 0) {
    return lookup.byUid.get(uid) ?? null;
  }
  const cleanedName = cleanOptionalText(name);
  if (cleanedName) {
    const byName = lookup.byName.get(normalizePlayerName(cleanedName));
    if (byName) return byName;
  }
  return null;
}

function isStarterOrRotation(player: PlayerRecord): boolean {
  return player.status === 'Starter' || player.status === 'Rotation';
}

function buildRiskTags(durability: PlayerDurabilityProfile): string[] {
  const tags: string[] = [];
  if (durability.isInjuryProne) {
    tags.push('Injury-Prone');
  }
  if (durability.stamina !== null && durability.stamina <= 10) {
    tags.push(`Stamina ${durability.stamina}`);
  }
  if (durability.naturalFitness !== null && durability.naturalFitness <= 9) {
    tags.push(`Natural Fitness ${durability.naturalFitness}`);
  }
  if (tags.length === 0) {
    tags.push('Low Durability');
  }
  return tags;
}

export function buildSquadMedicalFitnessReport(
  input: SquadMedicalFitnessInput,
): SquadMedicalFitnessReport {
  const allPlayers = input.players ?? [];
  const fullPoolPlayers = allPlayers.filter((player) => !isLoanedOutSquadPlayer(player));
  const loanedOutPlayers = allPlayers.filter((player) => isLoanedOutSquadPlayer(player));
  const firstTeamPlayers = fullPoolPlayers.filter((player) => isFirstTeamPlayer(player));
  const scopedPlayers = input.scope === 'first_team' ? firstTeamPlayers : fullPoolPlayers;
  const scopedPlayerIds = new Set(scopedPlayers.map((player) => player.id));
  const playerLookup = buildPlayerLookup([...fullPoolPlayers, ...loanedOutPlayers]);

  const decodedInjuries = input.activeInjuries ? [...input.activeInjuries] : [];
  const decodedSuspensions = input.activeSuspensions ? [...input.activeSuspensions] : [];
  const datedFixtures = buildDatedFixtures(input.upcomingFixtures);
  const nextCompetitionName = datedFixtures[0]?.fixture.competition ?? null;

  const availabilityIndex = buildAvailabilityIndex({
    activeInjuries: decodedInjuries,
    activeSuspensions: decodedSuspensions,
    players: [...fullPoolPlayers],
  });

  // 1. Active Injuries
  const activeInjuries: ActiveInjuryItem[] = [];
  const seenInjuryKeys = new Set<string>();
  const representedPlayerIds = new Set<string>();

  for (const injury of decodedInjuries) {
    if (!injury) continue;
    const matched = matchPlayer(playerLookup, injury.playerUid, injury.playerName);
    if (matched) {
      if (!scopedPlayerIds.has(matched.id)) continue;
      representedPlayerIds.add(matched.id);
    } else if (input.scope === 'first_team') {
      continue;
    }

    const playerName = matched?.name ?? cleanOptionalText(injury.playerName) ?? 'Unknown Player';
    const typeName = cleanOptionalText(injury.typeName) ?? 'Injury';
    const dedupeIdentity = matched
      ? `id:${matched.id}`
      : injury.playerUid && injury.playerUid > 0
        ? `uid:${injury.playerUid}`
        : `name:${normalizePlayerName(playerName)}`;
    const dedupeKey = `${dedupeIdentity}|${typeName.toLowerCase()}`;
    if (seenInjuryKeys.has(dedupeKey)) continue;
    seenInjuryKeys.add(dedupeKey);

    const expectedReturnRaw = cleanOptionalText(injury.expectedReturn);
    const expectedReturnTimestamp = toUtcDayTimestamp(expectedReturnRaw);
    const expectedReturnLabel =
      expectedReturnTimestamp !== null && expectedReturnRaw
        ? formatDisplayDate(expectedReturnRaw)
        : expectedReturnRaw;
    const { matchesMissed, returnFixture } = resolveReturnFixture(
      expectedReturnTimestamp,
      datedFixtures,
    );

    activeInjuries.push({
      key: dedupeKey,
      player: matched,
      playerName,
      position: matched?.position ?? null,
      typeName,
      severity: cleanOptionalText(injury.severity),
      cause: cleanOptionalText(injury.cause),
      expectedReturnRaw,
      expectedReturnLabel,
      expectedReturnTimestamp,
      matchesMissed,
      returnFixture,
    });
  }

  // Fallback for scoped players marked status === 'Injured' without a decoded activeInjuries row.
  for (const player of scopedPlayers) {
    if (player.status !== 'Injured' || representedPlayerIds.has(player.id)) continue;
    activeInjuries.push({
      key: `id:${player.id}|status-injured`,
      player,
      playerName: player.name,
      position: player.position,
      typeName: 'Injured',
      severity: null,
      cause: null,
      expectedReturnRaw: null,
      expectedReturnLabel: null,
      expectedReturnTimestamp: null,
      matchesMissed: null,
      returnFixture: null,
    });
  }

  activeInjuries.sort((a, b) => {
    const tsA = a.expectedReturnTimestamp ?? Number.POSITIVE_INFINITY;
    const tsB = b.expectedReturnTimestamp ?? Number.POSITIVE_INFINITY;
    if (tsA !== tsB) return tsA - tsB;
    return a.playerName.localeCompare(b.playerName);
  });

  // 2. Active Suspensions (deduplicated via buildAvailabilityIndex)
  const activeSuspensions: ActiveSuspensionItem[] = [];
  for (const ban of availabilityIndex.suspensions) {
    const matched = matchPlayer(playerLookup, ban.playerUid, ban.playerName);
    if (matched) {
      if (!scopedPlayerIds.has(matched.id)) continue;
    } else if (input.scope === 'first_team') {
      continue;
    }
    const playerName = matched?.name ?? cleanOptionalText(ban.playerName) ?? 'Unknown Player';
    const competitionName = cleanOptionalText(ban.competitionName) ?? MISSING_VALUE;
    const missesNextMatch = isSuspensionActiveForCompetition(ban, nextCompetitionName);
    activeSuspensions.push({
      key: `${ban.playerUid}|${competitionName}|${ban.matchesRemaining}|${ban.scope}`,
      player: matched,
      playerName,
      position: matched?.position ?? null,
      matchesRemaining: ban.matchesRemaining,
      competitionName,
      scope: ban.scope,
      reason: cleanOptionalText(ban.reason),
      missesNextMatch,
    });
  }

  activeSuspensions.sort((a, b) => {
    if (b.matchesRemaining !== a.matchesRemaining) return b.matchesRemaining - a.matchesRemaining;
    return a.playerName.localeCompare(b.playerName);
  });

  // 3. Injury-Prone Starters, 4. Low Condition (< 90%), 5. Low Match Sharpness (< 70%)
  const injuryProneStarters: InjuryProneStarterItem[] = [];
  const lowCondition: LowConditionItem[] = [];
  const lowSharpness: LowSharpnessItem[] = [];
  let conditionDecodedCount = 0;
  let sharpnessDecodedCount = 0;

  for (const player of scopedPlayers) {
    const isInjured =
      player.status === 'Injured' || availabilityIndex.isInjured(player.uid, player.name);

    if (isStarterOrRotation(player) && !isInjured) {
      const normalizedSharpness = normalizeFitnessPercent(player.sharpness);
      const durabilityInput =
        normalizedSharpness === null && player.sharpness !== null && player.sharpness !== undefined
          ? { ...player, sharpness: null }
          : player;
      const durability = computeDurabilityProfile(durabilityInput);
      const hasDecodedDurabilityAttrs =
        durability.stamina !== null || durability.naturalFitness !== null;
      const hasLowPhysicalDurability =
        (durability.stamina !== null && durability.stamina <= 10) ||
        (durability.naturalFitness !== null && durability.naturalFitness <= 9);
      const isSharpnessOnlyFlag = durability.label === 'Low Sharpness' && !hasLowPhysicalDurability;
      const isLowDurability =
        hasDecodedDurabilityAttrs &&
        !isSharpnessOnlyFlag &&
        (hasLowPhysicalDurability ||
          durability.label === 'Manage Load' ||
          (durability.label !== 'Unrated' && durability.score < 60));
      if (durability.isInjuryProne || isLowDurability) {
        injuryProneStarters.push({
          key: `risk:${player.id}`,
          player,
          durability,
          riskTags: buildRiskTags(durability),
          riskBadge: durability.isInjuryProne ? 'Injury-Prone' : 'Load Risk',
        });
      }
    }

    if (!isInjured) {
      const condition = normalizeFitnessPercent(player.condition);
      if (condition !== null) {
        conditionDecodedCount += 1;
        if (condition < LOW_CONDITION_THRESHOLD) {
          lowCondition.push({
            key: `cond:${player.id}`,
            player,
            condition,
          });
        }
      }

      const sharpness = normalizeFitnessPercent(player.sharpness);
      if (sharpness !== null) {
        sharpnessDecodedCount += 1;
        if (sharpness < LOW_SHARPNESS_THRESHOLD) {
          lowSharpness.push({
            key: `sharp:${player.id}`,
            player,
            sharpness,
          });
        }
      }
    }
  }

  injuryProneStarters.sort((a, b) => {
    if (a.durability.isInjuryProne !== b.durability.isInjuryProne) {
      return a.durability.isInjuryProne ? -1 : 1;
    }
    if (a.durability.score !== b.durability.score) {
      return a.durability.score - b.durability.score;
    }
    return a.player.name.localeCompare(b.player.name);
  });

  lowCondition.sort((a, b) => {
    if (a.condition !== b.condition) return a.condition - b.condition;
    return a.player.name.localeCompare(b.player.name);
  });

  lowSharpness.sort((a, b) => {
    if (a.sharpness !== b.sharpness) return a.sharpness - b.sharpness;
    return a.player.name.localeCompare(b.player.name);
  });

  return {
    scope: input.scope,
    scopedPlayerCount: scopedPlayers.length,
    firstTeamCount: firstTeamPlayers.length,
    fullPoolCount: fullPoolPlayers.length,
    activeInjuries,
    activeSuspensions,
    injuryProneStarters,
    lowCondition,
    lowSharpness,
    conditionDecodedCount,
    sharpnessDecodedCount,
  };
}

function fmtMedicalList<T>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => string,
  sep = ', ',
): string {
  return items.slice(0, limit).map(fn).join(sep);
}

const fmtPlayerPct = (name: string, pos: string, pct: number) => `${name} (${pos}, ${pct}%)`;
const fmtRiskItem = (r: InjuryProneStarterItem) =>
  `${r.player.name} (${r.player.position}, ${r.riskBadge}: ${r.riskTags.join(', ')})`;

export function formatMedicalInjurySummary(
  item: ActiveInjuryItem,
  includeReturnFixture = false,
): string {
  const parts = [item.typeName];
  if (item.severity) parts.push(item.severity);
  if (item.expectedReturnLabel) parts.push(`ret ${item.expectedReturnLabel}`);
  if (item.matchesMissed !== null && item.matchesMissed > 0) {
    parts.push(`misses ${item.matchesMissed}m`);
  }
  if (includeReturnFixture && item.returnFixture) parts.push(`back ${item.returnFixture.label}`);
  const name = !item.player && item.playerName === 'Unknown Player' ? 'Player' : item.playerName;
  return `${name} (${parts.join(', ')})`;
}

export function formatMedicalReadinessForAnalyst(
  report: SquadMedicalFitnessReport,
): { fullText: string; compactText: string } | null {
  const lines: string[] = [];
  const compact: string[] = [];
  if (report.activeInjuries.length > 0) {
    lines.push(
      `Active Injuries (${report.activeInjuries.length}): ${fmtMedicalList(report.activeInjuries, 6, (i) => formatMedicalInjurySummary(i, true), ' | ')}`,
    );
    compact.push(`${report.activeInjuries.length} injured`);
  }
  if (report.lowCondition.length > 0) {
    lines.push(
      `Low Condition (<90%, ${report.lowCondition.length}): ${fmtMedicalList(report.lowCondition, 6, (c) => fmtPlayerPct(c.player.name, c.player.position, c.condition))}`,
    );
    compact.push(`${report.lowCondition.length} low-cond`);
  }
  if (report.lowSharpness.length > 0) {
    lines.push(
      `Low Sharpness (<70%, ${report.lowSharpness.length}): ${fmtMedicalList(report.lowSharpness, 6, (s) => fmtPlayerPct(s.player.name, s.player.position, s.sharpness))}`,
    );
    compact.push(`${report.lowSharpness.length} low-sharp`);
  }
  if (report.injuryProneStarters.length > 0) {
    lines.push(
      `Injury-Prone / Load-Risk Starters (${report.injuryProneStarters.length}): ${fmtMedicalList(report.injuryProneStarters, 6, fmtRiskItem, ' | ')}`,
    );
    compact.push(`${report.injuryProneStarters.length} load-risk`);
  }
  return lines.length > 0
    ? {
        fullText: `=== SQUAD MEDICAL & FITNESS READINESS ===\n${lines.join('\n')}`,
        compactText: `Medical Readiness: ${compact.join(' · ')}`,
      }
    : null;
}

export function formatOfflineMedicalLines(report: SquadMedicalFitnessReport): {
  injuries: string[];
  availability: string[];
  trainingSharpness: string;
  recovery: string | null;
} {
  const injuries = report.activeInjuries
    .slice(0, 5)
    .map((item) => formatMedicalInjurySummary(item, true));
  const availability: string[] = [];
  const notes: string[] = [];
  if (report.lowCondition.length > 0) {
    availability.push(
      `- **Low Condition (< 90%):** ${fmtMedicalList(report.lowCondition, 5, (c) => fmtPlayerPct(c.player.name, c.player.position, c.condition))}`,
    );
    notes.push(
      `Low Condition (< 90%): ${fmtMedicalList(report.lowCondition, 4, (c) => `${c.player.name} (${c.condition}%)`)}`,
    );
  }
  if (report.lowSharpness.length > 0) {
    availability.push(
      `- **Low Sharpness Watch (< 70%):** ${fmtMedicalList(report.lowSharpness, 5, (s) => fmtPlayerPct(s.player.name, s.player.position, s.sharpness))}`,
    );
  }
  if (report.injuryProneStarters.length > 0) {
    availability.push(
      `- **Load-Risk & Injury-Prone Starters:** ${fmtMedicalList(report.injuryProneStarters, 5, fmtRiskItem)}`,
    );
    notes.push(
      `Load-Risk Starters: ${fmtMedicalList(report.injuryProneStarters, 4, (r) => `${r.player.name} (${r.riskBadge})`)}`,
    );
  }
  return {
    injuries,
    availability,
    trainingSharpness: fmtMedicalList(
      report.lowSharpness,
      4,
      (s) => `${s.player.name} (${s.sharpness}%)`,
    ),
    recovery: notes.length > 0 ? `- **Load-Risk & Recovery Watch:** ${notes.join(' | ')}` : null,
  };
}

export function buildOfflineMedicalSummary(
  input: Omit<SquadMedicalFitnessInput, 'scope'> & { scope?: SquadMedicalFitnessInput['scope'] },
) {
  const report = buildSquadMedicalFitnessReport({
    ...input,
    scope: input.scope ?? 'full_pool',
  });
  return {
    injuredCount: report.activeInjuries.length,
    ...formatOfflineMedicalLines(report),
  };
}
