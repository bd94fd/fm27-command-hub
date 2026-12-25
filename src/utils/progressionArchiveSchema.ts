/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Lightweight zero-heavy-dependency schema, constants, and pure normalizer
 * for the rolling progression archive (`fm27_command_hub_progression_archive_v1`).
 * Shared between `progressionDiff.ts` and v3 campaign backups (`companionStores.ts`)
 * without pulling analysis engines or goalkeeper helpers into backup chunks.
 */

import { readValidAttribute } from './attributeValidity';
import { parseFmDate } from './fmDate';
import { isRecord } from './storeSchemaGuards';
import { readValidTransferValue } from './valuationGuards';
import type { FormerPlayerStatus } from '../types/fmSave';

export const FM27_PROGRESSION_ARCHIVE_KEY = 'fm27_command_hub_progression_archive_v1';
export const MAX_PROGRESSION_SNAPSHOTS = 120;
export const MAX_WORLDWIDE_U18_SNAPSHOT_ENTRIES = 500;

export interface PlayerProgressionSnapshot {
  uid: number;
  name: string;
  position: string;
  age: number;
  personality?: string;
  abilityStars?: number;
  potentialStars?: number;
  onTrial?: boolean;
  onLoan?: boolean;
  transferValue?: number | null;
  transferValueState?: ShortlistTargetValueState;
  attributes: Record<string, number>;
}

export interface ProgressionMentoringGroupSnapshot {
  groupNumber: number;
  label: string;
  members: string[];
}

export type ShortlistTargetValueState = 'ok' | 'capped' | 'unset' | 'zero';

/**
 * Visible-only recruitment target market snapshot stored inside a ProgressionSnapshot.
 * Strictly excludes raw CA/PA and hidden attributes.
 */
export interface ShortlistTargetSnapshot {
  uid: number;
  name: string;
  currentClub?: string;
  transferValue: number | null;
  transferValueState?: ShortlistTargetValueState;
  currentWagePw: number | null;
  contractExpiryMonths: number;
  expires?: string | null;
  isFreeAgent: boolean;
  minReleaseClause: number | null;
}

/**
 * R716: Compact visible-only snapshot for a former club player tracked across saves
 * so SquadProgressionView can diff visible attributes after exit.
 */
export interface FormerPlayerProgressionSnapshot {
  uid: number;
  name: string;
  position: string;
  age: number;
  status: FormerPlayerStatus;
  currentClub?: string | null;
  onLoan?: boolean;
  parentClub?: string | null;
  isFreeAgent?: boolean;
  abilityStars?: number;
  attributes: Record<string, number>;
}

/**
 * R768: Compact visible-only snapshot for an external U18 recruitment target
 * stored inside ProgressionSnapshot. Strictly excludes raw CA/PA and never
 * persists raw 36-attribute maps into localStorage.
 */
export interface WorldwideU18IntakeSnapshot {
  uid: number;
  name: string;
  position: string;
  age: number;
  currentClub?: string;
  nationality?: string;
  metaScore: number | null;
  clubDnaFitPct: number | null;
  bestArchetypeShortLabel: string;
  physicalEngineScore: number;
  determination: number;
  pace: number;
  transferValue: number | null;
  transferValueState?: ShortlistTargetValueState;
}

export interface ProgressionSnapshot {
  saveDate: string;
  clubName: string;
  capturedAt: string;
  players: Record<number, PlayerProgressionSnapshot>;
  formerPlayers?: Record<number, FormerPlayerProgressionSnapshot>;
  shortlistTargets?: Record<number, ShortlistTargetSnapshot>;
  /** R768: Compact visible-only index of external U18 targets for worldwide intake wave diffs. */
  worldwideU18Intake?: Record<number, WorldwideU18IntakeSnapshot>;
  /** R783: Compact list of all seen external U18 UIDs so top-500 card truncation never causes false new arrivals. */
  worldwideU18SeenUids?: number[];
  mentoringGroups?: ProgressionMentoringGroupSnapshot[];
  /** Optional visible club weekly wage budget at snapshot capture (zero raw CA/PA). */
  clubWageBudgetWeekly?: number | null;
  /** Optional visible club transfer budget at snapshot capture (zero raw CA/PA). */
  clubTransferBudget?: number | null;
}

const VALID_VALUE_STATES = new Set<ShortlistTargetValueState>(['ok', 'capped', 'unset', 'zero']);
const VALID_FORMER_STATUSES = new Set<FormerPlayerStatus>([
  'at_new_club',
  'on_loan',
  'free_agent',
  'retired_or_removed',
]);

function parseNullableFiniteNumber(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return value;
}

function normalizeShortlistTargetsMap(
  raw: unknown,
): Record<number, ShortlistTargetSnapshot> | undefined {
  if (!isRecord(raw)) return undefined;
  const result: Record<number, ShortlistTargetSnapshot> = {};
  let count = 0;

  for (const entry of Object.values(raw)) {
    if (!isRecord(entry)) continue;
    const uid = entry.uid;
    const name = entry.name;
    if (typeof uid !== 'number' || !Number.isFinite(uid) || uid <= 0) continue;
    if (typeof name !== 'string' || !name.trim()) continue;

    const cleanUid = Math.round(uid);
    const currentClub =
      typeof entry.currentClub === 'string' && entry.currentClub.trim()
        ? entry.currentClub.trim()
        : undefined;
    const rawState = entry.transferValueState;
    const transferValueState =
      typeof rawState === 'string' && VALID_VALUE_STATES.has(rawState as ShortlistTargetValueState)
        ? (rawState as ShortlistTargetValueState)
        : undefined;
    const contractExpiryMonths =
      typeof entry.contractExpiryMonths === 'number' && Number.isFinite(entry.contractExpiryMonths)
        ? Math.max(0, Math.round(entry.contractExpiryMonths))
        : 0;
    const expires =
      typeof entry.expires === 'string' && entry.expires.trim() ? entry.expires.trim() : undefined;

    result[cleanUid] = {
      uid: cleanUid,
      name: name.trim(),
      ...(currentClub ? { currentClub } : {}),
      transferValue: parseNullableFiniteNumber(entry.transferValue),
      ...(transferValueState ? { transferValueState } : {}),
      currentWagePw: parseNullableFiniteNumber(entry.currentWagePw),
      contractExpiryMonths,
      ...(expires ? { expires } : {}),
      isFreeAgent: Boolean(entry.isFreeAgent),
      minReleaseClause: parseNullableFiniteNumber(entry.minReleaseClause),
    };
    count += 1;
  }

  return count > 0 ? result : undefined;
}

function normalizeMentoringGroups(raw: unknown): ProgressionMentoringGroupSnapshot[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const groups: ProgressionMentoringGroupSnapshot[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const entry = raw[i];
    if (!isRecord(entry) || !Array.isArray(entry.members)) continue;
    const members = entry.members
      .filter((m): m is string => typeof m === 'string' && m.trim().length > 0)
      .map((m) => m.trim().slice(0, 120));
    if (members.length === 0) continue;
    const groupNumber =
      typeof entry.groupNumber === 'number' &&
      Number.isFinite(entry.groupNumber) &&
      entry.groupNumber > 0
        ? Math.round(entry.groupNumber)
        : groups.length + 1;
    const label =
      typeof entry.label === 'string' && entry.label.trim()
        ? entry.label.trim().slice(0, 80)
        : `Group ${groupNumber}`;
    groups.push({ groupNumber, label, members });
    if (groups.length >= 16) break;
  }
  return groups.length > 0 ? groups : undefined;
}

export function compareProgressionSnapshots(
  a: Pick<ProgressionSnapshot, 'saveDate' | 'capturedAt'>,
  b: Pick<ProgressionSnapshot, 'saveDate' | 'capturedAt'>,
): number {
  const da = parseFmDate(a.saveDate, { allowBareYear: false })?.getTime() ?? 0;
  const db = parseFmDate(b.saveDate, { allowBareYear: false })?.getTime() ?? 0;
  if (da !== db) return da - db;
  return (a.capturedAt || '').localeCompare(b.capturedAt || '');
}

/**
 * Returns a new progression archive array sorted chronologically (oldest -> newest)
 * by `saveDate` then `capturedAt` without mutating the caller's array.
 */
export function sortProgressionArchiveChronologically(
  archive: readonly ProgressionSnapshot[],
): ProgressionSnapshot[] {
  if (archive.length <= 1) return [...archive];
  return [...archive].sort(compareProgressionSnapshots);
}

function sanitizePlayerAttributes(raw: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (!isRecord(raw)) return out;
  for (const [key, val] of Object.entries(raw)) {
    const valid = readValidAttribute(val);
    if (valid !== null) {
      out[key] = valid;
    }
  }
  return out;
}

function normalizePlayersMap(
  raw: Record<string, unknown>,
): Record<number, PlayerProgressionSnapshot> {
  const result: Record<number, PlayerProgressionSnapshot> = {};

  for (const [key, entry] of Object.entries(raw)) {
    if (!isRecord(entry)) continue;
    const rawUid =
      typeof entry.uid === 'number' && Number.isFinite(entry.uid) ? entry.uid : Number(key);
    if (!Number.isFinite(rawUid) || rawUid <= 0) continue;

    const cleanUid = Math.round(rawUid);
    const hasTransferValue = 'transferValue' in entry && entry.transferValue !== undefined;
    const transferValue = hasTransferValue
      ? parseNullableFiniteNumber(entry.transferValue)
      : undefined;
    const rawState = entry.transferValueState;
    const transferValueState =
      typeof rawState === 'string' && VALID_VALUE_STATES.has(rawState as ShortlistTargetValueState)
        ? (rawState as ShortlistTargetValueState)
        : undefined;

    const onLoan = typeof entry.onLoan === 'boolean' ? entry.onLoan : undefined;

    const base = { ...(entry as unknown as PlayerProgressionSnapshot) };
    delete base.transferValue;
    delete base.transferValueState;
    delete base.onLoan;

    result[cleanUid] = {
      ...base,
      uid: cleanUid,
      attributes: sanitizePlayerAttributes(entry.attributes),
      ...(onLoan !== undefined ? { onLoan } : {}),
      ...(hasTransferValue ? { transferValue } : {}),
      ...(transferValueState ? { transferValueState } : {}),
    };
  }

  return result;
}

function normalizeFormerPlayersMap(
  raw: unknown,
): Record<number, FormerPlayerProgressionSnapshot> | undefined {
  if (!isRecord(raw)) return undefined;
  const result: Record<number, FormerPlayerProgressionSnapshot> = {};
  let count = 0;

  for (const [key, entry] of Object.entries(raw)) {
    if (!isRecord(entry)) continue;
    const rawUid =
      typeof entry.uid === 'number' && Number.isFinite(entry.uid) ? entry.uid : Number(key);
    if (!Number.isFinite(rawUid) || rawUid <= 0) continue;
    const cleanUid = Math.round(rawUid);
    const rawStatus = entry.status;
    const status: FormerPlayerStatus =
      typeof rawStatus === 'string' && VALID_FORMER_STATUSES.has(rawStatus as FormerPlayerStatus)
        ? (rawStatus as FormerPlayerStatus)
        : 'retired_or_removed';
    const name = typeof entry.name === 'string' && entry.name.trim() ? entry.name.trim() : '';
    const position =
      typeof entry.position === 'string' && entry.position.trim() ? entry.position.trim() : '';
    const age =
      typeof entry.age === 'number' && Number.isFinite(entry.age) ? Math.round(entry.age) : 0;
    const currentClub =
      typeof entry.currentClub === 'string' && entry.currentClub.trim()
        ? entry.currentClub.trim()
        : null;
    const parentClub =
      typeof entry.parentClub === 'string' && entry.parentClub.trim()
        ? entry.parentClub.trim()
        : null;
    const abilityStars =
      typeof entry.abilityStars === 'number' &&
      Number.isFinite(entry.abilityStars) &&
      entry.abilityStars > 0
        ? Math.min(5, entry.abilityStars)
        : undefined;

    result[cleanUid] = {
      uid: cleanUid,
      name,
      position,
      age,
      status,
      ...(currentClub ? { currentClub } : {}),
      ...(entry.onLoan === true ? { onLoan: true } : {}),
      ...(parentClub ? { parentClub } : {}),
      ...(entry.isFreeAgent === true ? { isFreeAgent: true } : {}),
      ...(abilityStars !== undefined ? { abilityStars } : {}),
      attributes: sanitizePlayerAttributes(entry.attributes),
    };
    count += 1;
    if (count >= 150) break;
  }

  return count > 0 ? result : undefined;
}

function normalizeWorldwideU18IntakeMap(
  raw: unknown,
): Record<number, WorldwideU18IntakeSnapshot> | undefined {
  if (!isRecord(raw)) return undefined;
  const result: Record<number, WorldwideU18IntakeSnapshot> = {};
  let count = 0;

  for (const [key, entry] of Object.entries(raw)) {
    if (!isRecord(entry)) continue;
    const rawUid =
      typeof entry.uid === 'number' && Number.isFinite(entry.uid) ? entry.uid : Number(key);
    if (!Number.isFinite(rawUid) || rawUid <= 0) continue;
    const name = typeof entry.name === 'string' && entry.name.trim() ? entry.name.trim() : '';
    if (!name) continue;
    const age =
      typeof entry.age === 'number' && Number.isFinite(entry.age) ? Math.round(entry.age) : 0;
    if (age <= 0 || age > 18) continue;

    const cleanUid = Math.round(rawUid);
    const position =
      typeof entry.position === 'string' && entry.position.trim()
        ? entry.position.trim().slice(0, 48)
        : 'MID';
    const currentClub =
      typeof entry.currentClub === 'string' && entry.currentClub.trim()
        ? entry.currentClub.trim().slice(0, 96)
        : undefined;
    const nationality =
      typeof entry.nationality === 'string' && entry.nationality.trim()
        ? entry.nationality.trim().slice(0, 64)
        : undefined;
    const metaScore =
      typeof entry.metaScore === 'number' &&
      Number.isFinite(entry.metaScore) &&
      entry.metaScore >= 1 &&
      entry.metaScore <= 20
        ? Number(entry.metaScore.toFixed(2))
        : null;
    const clubDnaFitPct =
      typeof entry.clubDnaFitPct === 'number' &&
      Number.isFinite(entry.clubDnaFitPct) &&
      entry.clubDnaFitPct >= 0 &&
      entry.clubDnaFitPct <= 100
        ? Math.round(entry.clubDnaFitPct)
        : null;
    const bestArchetypeShortLabel =
      typeof entry.bestArchetypeShortLabel === 'string' && entry.bestArchetypeShortLabel.trim()
        ? entry.bestArchetypeShortLabel.trim().slice(0, 64)
        : 'General';
    const physicalEngineScore =
      typeof entry.physicalEngineScore === 'number' && Number.isFinite(entry.physicalEngineScore)
        ? Math.min(100, Math.max(0, Math.round(entry.physicalEngineScore)))
        : 0;
    const determination = readValidAttribute(entry.determination) ?? 0;
    const pace = readValidAttribute(entry.pace) ?? 0;
    const rawState = entry.transferValueState;
    const transferValueState =
      typeof rawState === 'string' && VALID_VALUE_STATES.has(rawState as ShortlistTargetValueState)
        ? (rawState as ShortlistTargetValueState)
        : undefined;
    const rawTransferValue = parseNullableFiniteNumber(entry.transferValue);
    const validTransferValue = readValidTransferValue({
      transferValue: rawTransferValue,
      transferValueState,
    });

    result[cleanUid] = {
      uid: cleanUid,
      name: name.slice(0, 120),
      position,
      age,
      ...(currentClub ? { currentClub } : {}),
      ...(nationality ? { nationality } : {}),
      metaScore,
      clubDnaFitPct,
      bestArchetypeShortLabel,
      physicalEngineScore,
      determination,
      pace,
      transferValue: validTransferValue !== null ? Math.round(validTransferValue) : null,
      ...(transferValueState ? { transferValueState } : {}),
    };
    count += 1;
    if (count >= MAX_WORLDWIDE_U18_SNAPSHOT_ENTRIES) break;
  }

  return result;
}

function normalizeWorldwideU18SeenUids(raw: unknown): number[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const seen = new Set<number>();
  for (const item of raw) {
    if (typeof item !== 'number' || !Number.isFinite(item) || item <= 0) continue;
    seen.add(Math.round(item));
  }
  return Array.from(seen);
}

export function normalizeProgressionArchive(raw: unknown): ProgressionSnapshot[] {
  if (!Array.isArray(raw)) return [];
  const normalized: ProgressionSnapshot[] = [];
  for (const item of raw) {
    if (!isRecord(item) || typeof item.saveDate !== 'string' || !isRecord(item.players)) {
      continue;
    }
    const formerPlayers = normalizeFormerPlayersMap(item.formerPlayers);
    const shortlistTargets = normalizeShortlistTargetsMap(item.shortlistTargets);
    const worldwideU18Intake = normalizeWorldwideU18IntakeMap(item.worldwideU18Intake);
    const worldwideU18SeenUids = normalizeWorldwideU18SeenUids(item.worldwideU18SeenUids);
    const mentoringGroups = normalizeMentoringGroups(item.mentoringGroups);
    const clubWageBudgetWeekly =
      typeof item.clubWageBudgetWeekly === 'number' &&
      Number.isFinite(item.clubWageBudgetWeekly) &&
      item.clubWageBudgetWeekly >= 0
        ? Math.round(item.clubWageBudgetWeekly)
        : undefined;
    const clubTransferBudget =
      typeof item.clubTransferBudget === 'number' &&
      Number.isFinite(item.clubTransferBudget) &&
      item.clubTransferBudget >= 0
        ? Math.round(item.clubTransferBudget)
        : undefined;
    normalized.push({
      saveDate: item.saveDate,
      clubName: typeof item.clubName === 'string' ? item.clubName : 'Managed Club',
      capturedAt: typeof item.capturedAt === 'string' ? item.capturedAt : '',
      players: normalizePlayersMap(item.players),
      ...(formerPlayers ? { formerPlayers } : {}),
      ...(shortlistTargets ? { shortlistTargets } : {}),
      ...(worldwideU18Intake !== undefined ? { worldwideU18Intake } : {}),
      ...(worldwideU18SeenUids !== undefined ? { worldwideU18SeenUids } : {}),
      ...(mentoringGroups ? { mentoringGroups } : {}),
      ...(clubWageBudgetWeekly !== undefined ? { clubWageBudgetWeekly } : {}),
      ...(clubTransferBudget !== undefined ? { clubTransferBudget } : {}),
    });
  }
  normalized.sort(compareProgressionSnapshots);
  return normalized.slice(-MAX_PROGRESSION_SNAPSHOTS);
}
