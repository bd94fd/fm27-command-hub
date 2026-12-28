/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Lightweight per-club persistence for custom FM27 mentoring groups and
 * "Applied in FM27" checklist state (`fm27_mentoring_plan_v1`).
 * Registered in `companionStores.ts` so plans survive reloads and v3 backups.
 */

import {
  isMemoryStorage,
  writeJsonStorage,
  type ReadonlyStorage,
  type StorageWriteResult,
  type WritableStorage,
} from '../utils/browserStorage';
import {
  notifyGovernanceStoreUpdated,
  subscribeGovernanceStoreUpdates,
  type SyncStorageIdentity,
} from '../utils/governanceStoreSync';
import { publishCrossTabUpdate } from './crossTabSync';
import { isRecord, isSafeRecordKey, readCleanString } from '../utils/storeSchemaGuards';

export type { ReadonlyStorage as ReadableStorage, WritableStorage };

export const MENTORING_PLAN_STORAGE_KEY = 'fm27_mentoring_plan_v1';
export const MENTORING_PLAN_MAX_CLUBS = 12;
export const MENTORING_PLAN_MAX_GROUPS = 16;
export const MENTORING_PLAN_MAX_MEMBERS_PER_GROUP = 12;

export interface SavedMentoringGroup {
  id: string;
  label: string;
  mentorIds: string[];
  menteeIds: string[];
  applied: boolean;
}

export interface ObservedMentoringGroupSnapshot {
  groupNumber: number;
  label: string;
  members: string[];
}

export interface ClubMentoringPlan {
  groups: SavedMentoringGroup[];
  updatedAt: string;
  lastObservedActiveGroups?: ObservedMentoringGroupSnapshot[];
}

export interface StoredMentoringPlan {
  v: 1;
  clubs: Record<string, ClubMentoringPlan>;
}

export interface MentoringPlanWriteResult extends StorageWriteResult {
  plan: ClubMentoringPlan | null;
}

const isClubKey = (value: string): boolean =>
  value.length > 0 && value.length <= 80 && isSafeRecordKey(value) && isSafeRecordKey(value.trim());

function normalizeIdList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const clean = item.trim().slice(0, 120);
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= MENTORING_PLAN_MAX_MEMBERS_PER_GROUP) break;
  }
  return out;
}

export function normalizeMentoringClubKey(clubName?: string | null): string {
  const cleaned = (clubName || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return cleaned ? `club:${cleaned}` : 'club:default';
}

function normalizeObservedGroups(raw: unknown): ObservedMentoringGroupSnapshot[] {
  if (!Array.isArray(raw)) return [];
  const out: ObservedMentoringGroupSnapshot[] = [];
  const seenGroupNumbers = new Set<number>();
  for (let i = 0; i < raw.length; i += 1) {
    const entry = raw[i];
    if (!isRecord(entry)) continue;
    const rawNum =
      typeof entry.groupNumber === 'number' &&
      Number.isInteger(entry.groupNumber) &&
      entry.groupNumber > 0
        ? entry.groupNumber
        : i + 1;
    const groupNumber = seenGroupNumbers.has(rawNum) ? i + 1 : rawNum;
    seenGroupNumbers.add(groupNumber);
    const label = readCleanString(entry.label, `Group ${groupNumber}`, 80);
    const members = normalizeIdList(entry.members);
    if (members.length === 0) continue;
    out.push({ groupNumber, label, members });
    if (out.length >= MENTORING_PLAN_MAX_GROUPS) break;
  }
  return out;
}

export function normalizeMentoringPlanStore(raw: unknown): StoredMentoringPlan {
  const empty: StoredMentoringPlan = { v: 1, clubs: {} };
  if (!isRecord(raw) || !isRecord(raw.clubs)) return empty;

  const out: StoredMentoringPlan = { v: 1, clubs: {} };
  for (const [clubKey, rawClubPlan] of Object.entries(raw.clubs)) {
    if (!isClubKey(clubKey) || !isRecord(rawClubPlan)) {
      continue;
    }

    const rawGroups = Array.isArray(rawClubPlan.groups) ? rawClubPlan.groups : [];
    const groups: SavedMentoringGroup[] = [];
    const seenGroupIds = new Set<string>();
    for (let i = 0; i < rawGroups.length; i += 1) {
      const entry = rawGroups[i];
      if (!isRecord(entry)) continue;
      const id = readCleanString(entry.id, `group-${i + 1}`, 64);
      if (seenGroupIds.has(id)) continue;
      seenGroupIds.add(id);
      const label = readCleanString(entry.label, `Group ${groups.length + 1}`, 80);
      const mentorIds = normalizeIdList(entry.mentorIds);
      const mentorSet = new Set(mentorIds);
      const menteeIds = normalizeIdList(entry.menteeIds).filter((idVal) => !mentorSet.has(idVal));
      groups.push({
        id,
        label,
        mentorIds,
        menteeIds,
        applied: Boolean(entry.applied),
      });
      if (groups.length >= MENTORING_PLAN_MAX_GROUPS) break;
    }

    const lastObservedActiveGroups = normalizeObservedGroups(rawClubPlan.lastObservedActiveGroups);

    if (groups.length > 0 || lastObservedActiveGroups.length > 0) {
      out.clubs[clubKey] = {
        groups,
        updatedAt: readCleanString(rawClubPlan.updatedAt, new Date(0).toISOString(), 40),
        lastObservedActiveGroups,
      };
      if (Object.keys(out.clubs).length >= MENTORING_PLAN_MAX_CLUBS) break;
    }
  }

  return out;
}

export function parseMentoringPlanStore(raw: string | null): StoredMentoringPlan {
  if (!raw) return { v: 1, clubs: {} };
  try {
    return normalizeMentoringPlanStore(JSON.parse(raw));
  } catch {
    return { v: 1, clubs: {} };
  }
}

export function notifyMentoringPlanUpdated(storage?: SyncStorageIdentity | null): void {
  notifyGovernanceStoreUpdated('mentoringPlan', storage);
}

export function subscribeMentoringPlanUpdates(
  listener: () => void,
  storage?: ReadonlyStorage | null,
): () => void {
  return subscribeGovernanceStoreUpdates(['mentoringPlan'], listener, storage);
}

export function readClubMentoringPlan(
  storage: ReadonlyStorage | null,
  clubKey: string,
): ClubMentoringPlan | null {
  if (!storage || !isClubKey(clubKey)) return null;
  try {
    return (
      parseMentoringPlanStore(storage.getItem(MENTORING_PLAN_STORAGE_KEY)).clubs[clubKey] ?? null
    );
  } catch {
    return null;
  }
}

export function readClubObservedMentoringGroups(
  storage: ReadonlyStorage | null,
  clubKey: string,
): ObservedMentoringGroupSnapshot[] {
  return readClubMentoringPlan(storage, clubKey)?.lastObservedActiveGroups ?? [];
}

function readStoredMentoringPlan(storage: ReadonlyStorage): StoredMentoringPlan {
  try {
    return parseMentoringPlanStore(storage.getItem(MENTORING_PLAN_STORAGE_KEY));
  } catch {
    return { v: 1, clubs: {} };
  }
}

function persistMentoringPlanStore(
  storage: WritableStorage,
  clubs: Record<string, ClubMentoringPlan>,
): StorageWriteResult {
  const write = writeJsonStorage(MENTORING_PLAN_STORAGE_KEY, { v: 1, clubs }, storage);
  if (write.ok) {
    notifyMentoringPlanUpdated(storage);
    if (!isMemoryStorage(storage)) publishCrossTabUpdate('mentoringPlan');
  }
  return write;
}

export function writeClubMentoringPlan(
  storage: WritableStorage | null,
  clubKey: string,
  plan: ClubMentoringPlan,
): MentoringPlanWriteResult {
  if (!storage || !isClubKey(clubKey)) {
    return { plan: null, ok: false, quotaExceeded: false, unavailable: !storage };
  }
  const stored = readStoredMentoringPlan(storage);

  const existingObserved = stored.clubs[clubKey]?.lastObservedActiveGroups ?? [];
  const candidateInput: ClubMentoringPlan = {
    ...plan,
    lastObservedActiveGroups:
      plan.lastObservedActiveGroups !== undefined
        ? plan.lastObservedActiveGroups
        : existingObserved,
  };

  const normalizedCandidate = normalizeMentoringPlanStore({
    v: 1,
    clubs: { [clubKey]: candidateInput },
  }).clubs[clubKey];

  if (!normalizedCandidate) {
    return clearClubMentoringPlan(storage, clubKey);
  }

  const nextClubs: Record<string, ClubMentoringPlan> = {
    ...stored.clubs,
    [clubKey]: normalizedCandidate,
  };
  const clubKeys = Object.keys(nextClubs);
  if (clubKeys.length > MENTORING_PLAN_MAX_CLUBS) {
    for (const staleKey of clubKeys.slice(0, clubKeys.length - MENTORING_PLAN_MAX_CLUBS)) {
      if (staleKey !== clubKey) {
        delete nextClubs[staleKey];
      }
    }
  }

  return {
    plan: normalizedCandidate,
    ...persistMentoringPlanStore(storage, nextClubs),
  };
}

export function writeClubObservedMentoringGroups(
  storage: WritableStorage | null,
  clubKey: string,
  observedGroups: readonly ObservedMentoringGroupSnapshot[],
): MentoringPlanWriteResult {
  if (!storage || !isClubKey(clubKey)) {
    return { plan: null, ok: false, quotaExceeded: false, unavailable: !storage };
  }
  const existing = readClubMentoringPlan(storage, clubKey);
  return writeClubMentoringPlan(storage, clubKey, {
    groups: existing?.groups ?? [],
    updatedAt: existing?.updatedAt ?? new Date().toISOString(),
    lastObservedActiveGroups: [...observedGroups],
  });
}

export function clearClubMentoringPlan(
  storage: WritableStorage | null,
  clubKey: string,
): MentoringPlanWriteResult {
  if (!storage || !isClubKey(clubKey)) {
    return { plan: null, ok: false, quotaExceeded: false, unavailable: !storage };
  }
  const nextClubs = { ...readStoredMentoringPlan(storage).clubs };
  delete nextClubs[clubKey];
  return {
    plan: null,
    ...persistMentoringPlanStore(storage, nextClubs),
  };
}
