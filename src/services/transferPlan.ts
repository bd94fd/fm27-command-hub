import {
  isMemoryStorage,
  resolveBrowserStorage,
  writeJsonStorage,
  type StorageLike,
} from '../utils/browserStorage';
import type { PlanMove, PlanMoveKind, PlanPositionGroup } from '../utils/transferPlan';
import { reportWorkflowFailure } from '../utils/telemetry';
import { publishCrossTabUpdate } from './crossTabSync';

/**
 * A plan lives in its own key. It is never merged into the save state, so planning can never
 * rewrite, replace or clear the decoded save the app is working from.
 */
export const PLAN_STORAGE_KEY = 'fm27_command_hub_transfer_plan_v1';

export const PLAN_MAX_MOVES = 40;
export const PLAN_MAX_CLUBS = 12;
export const DEFAULT_TRANSFER_PLAN_CLUB_KEY = 'general';

export interface StoredTransferPlanV1 {
  version: 1;
  moves: PlanMove[];
}

export interface StoredTransferPlanV2 {
  version: 2;
  clubs: Record<string, PlanMove[]>;
}

export type StoredTransferPlan = StoredTransferPlanV1 | StoredTransferPlanV2;

const KINDS: PlanMoveKind[] = ['sign', 'sell', 'release', 'wage'];
const GROUPS: PlanPositionGroup[] = ['GK', 'DEF', 'MID', 'FWD'];

const isValidClubKey = (value: string): boolean => value.length > 0 && value.length <= 80;

const normalizeClubKey = (clubKey?: string | null): string => {
  const trimmed = typeof clubKey === 'string' ? clubKey.trim() : '';
  return isValidClubKey(trimmed) ? trimmed : DEFAULT_TRANSFER_PLAN_CLUB_KEY;
};

let idCounter = 0;

export const makePlanMoveId = (): string => {
  idCounter += 1;
  const random =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `plan-${Date.now().toString(36)}-${idCounter}-${random}`;
};

const readNumber = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

export type PlanMoveFallbackIdGenerator = (index: number) => string;

/** Rejects anything that is not a usable move, so a corrupt plan cannot break the panel. */
export function normalizePlanMove(
  raw: unknown,
  makeFallbackId: () => string = makePlanMoveId,
): PlanMove | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const candidate = raw as Record<string, unknown>;
  const kind = candidate.kind;
  if (typeof kind !== 'string' || !KINDS.includes(kind as PlanMoveKind)) return null;
  const playerName = typeof candidate.playerName === 'string' ? candidate.playerName.trim() : '';
  if (!playerName) return null;
  const group = candidate.position;
  const position = GROUPS.includes(group as PlanPositionGroup)
    ? (group as PlanPositionGroup)
    : 'MID';
  const playerId =
    typeof candidate.playerId === 'string' && candidate.playerId.trim()
      ? candidate.playerId.trim()
      : null;

  return {
    id:
      typeof candidate.id === 'string' && candidate.id.trim()
        ? candidate.id.trim()
        : makeFallbackId(),
    kind: kind as PlanMoveKind,
    playerId,
    playerName,
    position,
    age: readNumber(candidate.age),
    wagePw: readNumber(candidate.wagePw),
    fee: Math.abs(readNumber(candidate.fee) ?? 0),
    note:
      typeof candidate.note === 'string' && candidate.note.trim() ? candidate.note.trim() : null,
  };
}

export function normalizePlanMoves(
  raw: unknown,
  makeFallbackId: PlanMoveFallbackIdGenerator = () => makePlanMoveId(),
): PlanMove[] {
  const list = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object' && Array.isArray((raw as { moves?: unknown }).moves)
      ? (raw as { moves: unknown[] }).moves
      : [];
  const moves: PlanMove[] = [];
  for (let i = 0; i < list.length && moves.length < PLAN_MAX_MOVES; i += 1) {
    const move = normalizePlanMove(list[i], () => makeFallbackId(i));
    if (move) moves.push(move);
  }
  return moves;
}

interface ParsedTransferPlanStore {
  clubs: Record<string, PlanMove[]>;
  legacyMoves: PlanMove[] | null;
}

/**
 * Purely validates and normalizes a v2 per-club transfer plan object.
 * Drops malformed club keys, invalid moves, and clubs with zero remaining moves.
 */
export function normalizeTransferPlanStore(
  raw: unknown,
  makeFallbackId: PlanMoveFallbackIdGenerator = () => makePlanMoveId(),
): StoredTransferPlanV2 {
  const empty: StoredTransferPlanV2 = { version: 2, clubs: {} };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return empty;
  const clubs = (raw as { clubs?: unknown }).clubs;
  if (!clubs || typeof clubs !== 'object' || Array.isArray(clubs)) return empty;

  const out: StoredTransferPlanV2 = { version: 2, clubs: {} };
  for (const [clubKey, rawMoves] of Object.entries(clubs as Record<string, unknown>)) {
    if (!isValidClubKey(clubKey)) continue;
    const moves = normalizePlanMoves(rawMoves, makeFallbackId);
    if (moves.length > 0) {
      out.clubs[clubKey] = moves;
      if (Object.keys(out.clubs).length >= PLAN_MAX_CLUBS) break;
    }
  }
  return out;
}

function parseTransferPlanStore(raw: string | null): ParsedTransferPlanStore {
  if (!raw) return { clubs: {}, legacyMoves: null };
  try {
    const parsed: unknown = JSON.parse(raw);
    if (
      parsed &&
      typeof parsed === 'object' &&
      !Array.isArray(parsed) &&
      (parsed as { version?: unknown }).version === 2 &&
      (parsed as { clubs?: unknown }).clubs &&
      typeof (parsed as { clubs?: unknown }).clubs === 'object' &&
      !Array.isArray((parsed as { clubs?: unknown }).clubs)
    ) {
      return {
        clubs: normalizeTransferPlanStore(parsed).clubs,
        legacyMoves: null,
      };
    }
    if (
      Array.isArray(parsed) ||
      (parsed && typeof parsed === 'object' && Array.isArray((parsed as { moves?: unknown }).moves))
    ) {
      return {
        clubs: {},
        legacyMoves: normalizePlanMoves(parsed),
      };
    }
    return { clubs: {}, legacyMoves: null };
  } catch {
    return { clubs: {}, legacyMoves: null };
  }
}

export function loadPlanMoves(
  clubKey: string = DEFAULT_TRANSFER_PLAN_CLUB_KEY,
  storage: StorageLike | null = resolveBrowserStorage(),
): PlanMove[] {
  if (!storage) return [];
  const targetClubKey = normalizeClubKey(clubKey);
  try {
    const raw = storage.getItem(PLAN_STORAGE_KEY);
    if (!raw) return [];
    const parsed = parseTransferPlanStore(raw);
    if (parsed.legacyMoves !== null) {
      if (parsed.legacyMoves.length > 0 && !isMemoryStorage(storage)) {
        writeJsonStorage(
          PLAN_STORAGE_KEY,
          {
            version: 2,
            clubs: { [targetClubKey]: parsed.legacyMoves },
          } satisfies StoredTransferPlanV2,
          storage,
        );
      }
      return parsed.legacyMoves;
    }
    return parsed.clubs[targetClubKey] ?? [];
  } catch {
    return [];
  }
}

const sameTabListenersByStorage = new WeakMap<StorageLike, Set<() => void>>();

function notifySameTabTransferPlanListeners(storage: StorageLike | null): void {
  if (!storage) return;
  const listeners = sameTabListenersByStorage.get(storage);
  if (!listeners || listeners.size === 0) return;
  for (const listener of [...listeners]) {
    listener();
  }
}

export function subscribeTransferPlanUpdates(
  listener: () => void,
  storage?: StorageLike | null,
): () => void {
  const resolved = storage === undefined ? resolveBrowserStorage() : storage;
  if (!resolved) {
    return () => {};
  }
  let listeners = sameTabListenersByStorage.get(resolved);
  if (!listeners) {
    listeners = new Set();
    sameTabListenersByStorage.set(resolved, listeners);
  }
  listeners.add(listener);
  const targetListeners = listeners;
  return () => {
    targetListeners.delete(listener);
    if (targetListeners.size === 0) {
      sameTabListenersByStorage.delete(resolved);
    }
  };
}

export function savePlanMoves(
  moves: PlanMove[],
  clubKey?: string,
  storage?: StorageLike | null,
): boolean;
export function savePlanMoves(
  moves: PlanMove[],
  storage: Pick<StorageLike, 'setItem'> | null,
): boolean;
export function savePlanMoves(
  moves: PlanMove[],
  clubKeyOrStorage?:
    string | (Pick<StorageLike, 'setItem'> & Partial<Pick<StorageLike, 'getItem'>>) | null,
  explicitStorage?: StorageLike | null,
): boolean {
  const hasExplicitClubKey = typeof clubKeyOrStorage === 'string';
  const targetClubKey = hasExplicitClubKey
    ? normalizeClubKey(clubKeyOrStorage)
    : DEFAULT_TRANSFER_PLAN_CLUB_KEY;
  const storage = hasExplicitClubKey
    ? explicitStorage === undefined
      ? resolveBrowserStorage()
      : explicitStorage
    : clubKeyOrStorage === undefined
      ? resolveBrowserStorage()
      : (clubKeyOrStorage as
          (Pick<StorageLike, 'setItem'> & Partial<Pick<StorageLike, 'getItem'>>) | null);

  if (!storage) return false;

  let existingClubs: Record<string, PlanMove[]> = {};
  if (typeof storage.getItem === 'function') {
    try {
      existingClubs = parseTransferPlanStore(storage.getItem(PLAN_STORAGE_KEY)).clubs;
    } catch {
      existingClubs = {};
    }
  }

  const nextClubs: Record<string, PlanMove[]> = { ...existingClubs };
  const clampedMoves = moves.slice(0, PLAN_MAX_MOVES);
  if (clampedMoves.length > 0) {
    nextClubs[targetClubKey] = clampedMoves;
  } else {
    delete nextClubs[targetClubKey];
  }

  const boundedClubs: Record<string, PlanMove[]> = {};
  for (const [key, list] of Object.entries(nextClubs).slice(-PLAN_MAX_CLUBS)) {
    boundedClubs[key] = list;
  }

  const result = writeJsonStorage(
    PLAN_STORAGE_KEY,
    { version: 2, clubs: boundedClubs } satisfies StoredTransferPlanV2,
    storage,
  );
  if (result.ok) {
    notifySameTabTransferPlanListeners(storage as StorageLike);
    if (!isMemoryStorage(storage)) {
      publishCrossTabUpdate('transferPlan');
    }
  } else {
    reportWorkflowFailure({
      scope: 'transfer_plan.storage',
      stage: 'save_plan_moves',
      message: 'Transfer plan save_plan_moves failed in browser storage',
      event: {
        name: 'storage_write_failed',
        properties: { store: 'transfer_plan', operation: 'put' },
      },
    });
  }
  return result.ok;
}

export function clearPlanMoves(
  clubKey?: string,
  storage: StorageLike | null = resolveBrowserStorage(),
): void {
  if (!storage) return;
  try {
    let cleared = true;
    if (typeof clubKey === 'string') {
      const targetClubKey = normalizeClubKey(clubKey);
      const parsed = parseTransferPlanStore(storage.getItem(PLAN_STORAGE_KEY));
      const nextClubs = { ...parsed.clubs };
      delete nextClubs[targetClubKey];
      if (Object.keys(nextClubs).length === 0) {
        storage.removeItem(PLAN_STORAGE_KEY);
      } else {
        const writeResult = writeJsonStorage(
          PLAN_STORAGE_KEY,
          { version: 2, clubs: nextClubs } satisfies StoredTransferPlanV2,
          storage,
        );
        cleared = writeResult.ok;
      }
    } else {
      storage.removeItem(PLAN_STORAGE_KEY);
    }
    if (!cleared) {
      reportWorkflowFailure({
        scope: 'transfer_plan.storage',
        stage: 'clear_plan_moves',
        message: 'Transfer plan clear_plan_moves failed in browser storage',
        event: {
          name: 'storage_write_failed',
          properties: { store: 'transfer_plan', operation: 'clear' },
        },
      });
      return;
    }
    notifySameTabTransferPlanListeners(storage);
    if (!isMemoryStorage(storage)) {
      publishCrossTabUpdate('transferPlan');
    }
  } catch (error) {
    reportWorkflowFailure({
      scope: 'transfer_plan.storage',
      stage: 'clear_plan_moves',
      error,
      message: 'Transfer plan clear_plan_moves failed in browser storage',
      event: {
        name: 'storage_write_failed',
        properties: { store: 'transfer_plan', operation: 'clear' },
      },
    });
  }
}
