import {
  isMemoryStorage,
  writeJsonStorage,
  type ReadonlyStorage,
  type StorageWriteResult,
  type WritableStorage,
} from '../utils/browserStorage';
import type { ContractDecision } from '../utils/contractExpiryCentre';
import { isSafeRecordKey } from '../utils/storeSchemaGuards';
import { publishCrossTabUpdate } from './crossTabSync';

export type { ReadonlyStorage as ReadableStorage, WritableStorage };

export interface ContractPlanWriteResult extends StorageWriteResult {
  plan: ContractPlanDecisions;
}

export const CONTRACT_PLAN_STORAGE_KEY = 'fm27_contract_plan_v1';
export const CONTRACT_PLAN_MAX_CLUBS = 12;
export const CONTRACT_PLAN_MAX_ROWS = 250;

export type ContractPlanDecisions = Record<string, ContractDecision>;

export interface StoredContractPlan {
  v: 1;
  clubs: Record<string, ContractPlanDecisions>;
}

type StoredPlan = StoredContractPlan;

const DECISIONS: ContractDecision[] = ['renew', 'sell', 'release'];

const isDecision = (value: unknown): value is ContractDecision =>
  typeof value === 'string' && (DECISIONS as string[]).includes(value);

const isRowKey = (value: string): boolean => /^(player|staff):[A-Za-z0-9_.:-]{1,120}$/.test(value);

const isDecisionAllowedForRowKey = (rowKey: string, decision: ContractDecision): boolean =>
  !(rowKey.startsWith('staff:') && decision === 'sell');

const isClubKey = (value: string): boolean =>
  value.length > 0 && value.length <= 80 && isSafeRecordKey(value) && isSafeRecordKey(value.trim());

/**
 * Purely validates and normalizes a parsed contract plan object.
 * Drops malformed keys, invalid decisions, disallowed staff sell decisions,
 * and clubs with zero remaining valid decisions.
 */
export function normalizeContractPlan(raw: unknown): StoredContractPlan {
  const empty: StoredContractPlan = { v: 1, clubs: {} };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return empty;
  const clubs = (raw as { clubs?: unknown }).clubs;
  if (!clubs || typeof clubs !== 'object' || Array.isArray(clubs)) return empty;

  const out: StoredContractPlan = { v: 1, clubs: {} };
  for (const [clubKey, decisions] of Object.entries(clubs as Record<string, unknown>)) {
    if (!isClubKey(clubKey)) continue;
    if (!decisions || typeof decisions !== 'object' || Array.isArray(decisions)) continue;
    const clean: ContractPlanDecisions = {};
    for (const [rowKey, decision] of Object.entries(decisions as Record<string, unknown>)) {
      if (
        !isRowKey(rowKey) ||
        !isDecision(decision) ||
        !isDecisionAllowedForRowKey(rowKey, decision)
      ) {
        continue;
      }
      clean[rowKey] = decision;
      if (Object.keys(clean).length >= CONTRACT_PLAN_MAX_ROWS) break;
    }
    if (Object.keys(clean).length > 0) {
      out.clubs[clubKey] = clean;
      if (Object.keys(out.clubs).length >= CONTRACT_PLAN_MAX_CLUBS) break;
    }
  }
  return out;
}

/**
 * Plans are user decisions, not save data, so they live in localStorage and are scoped to a
 * club. Anything malformed is dropped rather than repaired into a guess.
 */
export function parseContractPlan(raw: string | null): StoredPlan {
  if (!raw) return { v: 1, clubs: {} };
  try {
    return normalizeContractPlan(JSON.parse(raw));
  } catch {
    return { v: 1, clubs: {} };
  }
}

export function readContractPlan(
  storage: ReadonlyStorage | null,
  clubKey: string,
): ContractPlanDecisions {
  if (!storage || !isClubKey(clubKey)) return {};
  try {
    return parseContractPlan(storage.getItem(CONTRACT_PLAN_STORAGE_KEY)).clubs[clubKey] ?? {};
  } catch {
    return {};
  }
}

/**
 * Writes one decision and returns the club's updated plan alongside storage
 * write status. Passing `null` clears the row, so the same control both sets
 * and unsets a plan.
 */
export function writeContractDecision(
  storage: WritableStorage | null,
  clubKey: string,
  rowKey: string,
  decision: ContractDecision | null,
): ContractPlanWriteResult {
  if (!storage || !isClubKey(clubKey)) {
    return { plan: {}, ok: false, quotaExceeded: false, unavailable: !storage };
  }
  if (
    !isRowKey(rowKey) ||
    (decision !== null && (!isDecision(decision) || !isDecisionAllowedForRowKey(rowKey, decision)))
  ) {
    return {
      plan: readContractPlan(storage, clubKey),
      ok: false,
      quotaExceeded: false,
      unavailable: false,
    };
  }
  let storedPlan: StoredPlan;
  try {
    storedPlan = parseContractPlan(storage.getItem(CONTRACT_PLAN_STORAGE_KEY));
  } catch {
    storedPlan = { v: 1, clubs: {} };
  }
  const current = { ...(storedPlan.clubs[clubKey] ?? {}) };
  if (decision === null) {
    delete current[rowKey];
  } else {
    current[rowKey] = decision;
  }
  const nextClubs: Record<string, ContractPlanDecisions> = { ...storedPlan.clubs };
  delete nextClubs[clubKey];
  if (Object.keys(current).length > 0) {
    nextClubs[clubKey] = current;
  }
  const boundedClubs: Record<string, ContractPlanDecisions> = {};
  for (const [key, decisions] of Object.entries(nextClubs).slice(-CONTRACT_PLAN_MAX_CLUBS)) {
    boundedClubs[key] = decisions;
  }
  const next: StoredPlan = {
    v: 1,
    clubs: boundedClubs,
  };
  const write = writeJsonStorage(CONTRACT_PLAN_STORAGE_KEY, next, storage);
  if (write.ok && !isMemoryStorage(storage)) {
    publishCrossTabUpdate('contractPlan');
  }
  return {
    plan: current,
    ...write,
  };
}

/**
 * Clears all contract decisions for a single club in one storage write.
 */
export function clearContractPlan(
  storage: WritableStorage | null,
  clubKey: string,
): ContractPlanWriteResult {
  if (!storage || !isClubKey(clubKey)) {
    return { plan: {}, ok: false, quotaExceeded: false, unavailable: !storage };
  }
  let storedPlan: StoredPlan;
  try {
    storedPlan = parseContractPlan(storage.getItem(CONTRACT_PLAN_STORAGE_KEY));
  } catch {
    storedPlan = { v: 1, clubs: {} };
  }
  const nextClubs = { ...storedPlan.clubs };
  delete nextClubs[clubKey];
  const next: StoredPlan = {
    v: 1,
    clubs: nextClubs,
  };
  const write = writeJsonStorage(CONTRACT_PLAN_STORAGE_KEY, next, storage);
  if (write.ok && !isMemoryStorage(storage)) {
    publishCrossTabUpdate('contractPlan');
  }
  return {
    plan: {},
    ...write,
  };
}
