/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Plan 1: IndexedDB Save Cache & Multi-Snapshot Diffing (CA Growth + Youth Intake Radar).
 * Inspired by aitester2025tgl-collab/fm27-explorer (MIT) and mavarobli/FMSuperScout (MIT).
 */
import { MatchLogEntry, PlayerRecord } from '../types/fm27';
import type { CompactBinaryDiffSnapshot } from '../utils/fm27BinaryDictionary';
import {
  CompetitionScopeBreakdown,
  deriveFootballSeasonLabel,
  summarizeMatchesByScope,
} from '../utils/matchScopeHelpers';

export {
  SAVE_CACHE_DB_NAME,
  SAVE_CACHE_DB_VERSION,
  SAVE_CACHE_STORE,
  SNAPSHOT_HISTORY_STORE,
  CHRONICLE_CHAPTERS_STORE,
  SAVE_CACHE_CACHED_AT_INDEX,
  SNAPSHOT_HISTORY_CAPTURED_AT_INDEX,
  CHRONICLE_CHAPTERS_CLUB_INDEX,
  MAX_CACHED_SAVES,
  MAX_CACHED_BRIEFINGS,
  isBriefingCacheKey,
} from './saveCacheDb';
import {
  openSaveCacheDb,
  evictOldestCachedSavesForQuota,
  isQuotaError,
  putCachedSavePayloadByKey,
  getCachedSavePayloadByKey,
  tryOpenIndexKeyCursor,
  SAVE_CACHE_STORE,
  SNAPSHOT_HISTORY_STORE,
  CHRONICLE_CHAPTERS_STORE,
  SNAPSHOT_HISTORY_CAPTURED_AT_INDEX,
  CHRONICLE_CHAPTERS_CLUB_INDEX,
  MAX_CACHED_SAVES,
} from './saveCacheDb';

import { normalizeDecoderVersionTag, WORKER_CACHE_BUSTER } from '../utils/decoderVersion';
import { requestPersistentStorageOnce } from '../utils/persistentStorage';

export const MAX_SNAPSHOT_POINTS = 60;
export const DECODED_CACHE_SCHEMA_VERSION = `r15-${normalizeDecoderVersionTag(
  WORKER_CACHE_BUSTER,
)}`;

export interface CompactPlayerSnapshot {
  uid: number;
  name: string;
  position: string;
  age: number;
  ability: number;
  potential: number;
  marketValue: number | null;
  wagePw: number;
  expires?: string;
  squadStatus?: string;
  rating?: number | null;
  goals?: number;
  assists?: number;
  minutes?: number;
  xG?: number;
  xA?: number;
  ipRole?: string;
  oopRole?: string;
  teamSlot?: number;
  onTrial?: boolean;
}

export interface SaveHistoryPoint {
  cacheKey: string;
  saveName: string;
  inGameDate: string;
  seasonLabel?: string;
  clubName: string;
  capturedAt: string;
  balance?: string;
  balanceNum?: number | null;
  monthlyBurnRate?: number | null;
  wagePayrollWeekly?: number | null;
  wageBudgetWeekly?: number | null;
  leaguePosition?: number | null;
  played?: number | null;
  won?: number | null;
  drawn?: number | null;
  lost?: number | null;
  points?: number | null;
  goalsFor?: number | null;
  goalsAgainst?: number | null;
  xgFor?: number | null;
  xgAgainst?: number | null;
  competitionBreakdown?: CompetitionScopeBreakdown | null;
  tacticName?: string | null;
  tacticFormation?: string | null;
  tacticMentality?: string | null;
  activeInjuriesCount?: number | null;
  activeSuspensionsCount?: number | null;
  promisesAtRiskCount?: number | null;
  managerExpires?: string | null;
  boardGrade?: string | null;
  supporterGrade?: string | null;
  binaryDiffSnapshot?: CompactBinaryDiffSnapshot | null;
  players: CompactPlayerSnapshot[];
}

export interface AiJourneyBriefingResult {
  headline: string;
  journeyArc: string;
  whatImproved: string[];
  whatWorsened: string[];
  thingsToNote: string[];
  tacticalEvolution: string;
  governanceAndPromisesAudit: string;
  priorityNextActions: string[];
  sourceCitations?: string[];
  accuracyWarnings?: string[];
  generatedAtIso?: string;
}

export { buildDeepJourneyReport, diffSaveHistoryPoints } from '../utils/saveJourneyReport';
export type {
  ContractChangeDelta,
  DeepJourneyReport,
  JourneyFindingItem,
  JourneyTimelinePoint,
  PlayerGrowthDelta,
  SnapshotDiffSummary,
  SnapshotKpiDeltas,
} from '../utils/saveJourneyReport';

/**
 * Deterministic cache key for a parsed .fm save + in-game date.
 */
export function buildSaveCacheKey(saveName: string, inGameDate: string): string {
  const cleanName = saveName
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '_');
  const cleanDate = inGameDate
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '_');
  return `${cleanName || 'save'}::${cleanDate || 'unknown'}`;
}

/**
 * Cache key for a decoded payload keyed by the save file's content fingerprint.
 * Scope and sync mode are part of the key because they change the decoded shape.
 */
export function buildFingerprintSaveCacheKey(
  fingerprint: string,
  scope: string,
  fastSync: boolean,
  decoderVersion: string = DECODED_CACHE_SCHEMA_VERSION,
): string {
  const cleanFingerprint = fingerprint
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._:-]+/g, '_');
  const cleanScope = scope
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '_');
  const cleanVersion =
    decoderVersion
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, '_') || DECODED_CACHE_SCHEMA_VERSION;
  return `fp::${cleanVersion}::${cleanScope || 'scope'}::${
    fastSync ? 'fast' : 'full'
  }::${cleanFingerprint || 'unknown'}`;
}

import {
  resolveDecodedPayloadFastSync,
  isDecodedCacheSyncModeCompatible,
  isPartialDecodedCheckpoint,
} from '../utils/saveCachePredicates';

export {
  resolveDecodedPayloadFastSync,
  isDecodedCacheSyncModeCompatible,
  isPartialDecodedCheckpoint,
};

/**
 * Extracts a compact, mobile-safe snapshot from full PlayerRecord[].
 */
export function createSaveHistoryPoint(params: {
  saveName: string;
  inGameDate: string;
  seasonLabel?: string;
  clubName: string;
  players: PlayerRecord[];
  matches?: MatchLogEntry[];
  competitionBreakdown?: CompetitionScopeBreakdown | null;
  balance?: string;
  balanceNum?: number | null;
  monthlyBurnRate?: number | null;
  wagePayrollWeekly?: number | null;
  wageBudgetWeekly?: number | null;
  leaguePosition?: number | null;
  played?: number | null;
  won?: number | null;
  drawn?: number | null;
  lost?: number | null;
  points?: number | null;
  goalsFor?: number | null;
  goalsAgainst?: number | null;
  xgFor?: number | null;
  xgAgainst?: number | null;
  tacticName?: string | null;
  tacticFormation?: string | null;
  tacticMentality?: string | null;
  activeInjuriesCount?: number | null;
  activeSuspensionsCount?: number | null;
  promisesAtRiskCount?: number | null;
  managerExpires?: string | null;
  boardGrade?: string | null;
  supporterGrade?: string | null;
  binaryDiffSnapshot?: CompactBinaryDiffSnapshot | null;
  capturedAt?: string;
}): SaveHistoryPoint {
  const resolvedSeason = params.seasonLabel || deriveFootballSeasonLabel(params.inGameDate);
  const computedBreakdown =
    params.competitionBreakdown ??
    (Array.isArray(params.matches) && params.matches.length > 0
      ? summarizeMatchesByScope(
          params.matches,
          resolvedSeason !== 'Unknown Season' ? resolvedSeason : undefined,
        )
      : null);

  // Prefer competitive (League + Cup) xG so pre-season friendlies never pollute competitive xG trajectories
  const compXgFor =
    computedBreakdown && computedBreakdown.competitive.xgMatchesCount > 0
      ? computedBreakdown.competitive.xgFor
      : (params.xgFor ?? null);
  const compXgAgainst =
    computedBreakdown && computedBreakdown.competitive.xgMatchesCount > 0
      ? computedBreakdown.competitive.xgAgainst
      : (params.xgAgainst ?? null);

  const players: CompactPlayerSnapshot[] = params.players
    .filter(
      (p): p is PlayerRecord & { uid: number } =>
        typeof p.uid === 'number' && Number.isFinite(p.uid),
    )
    .map((p) => ({
      uid: p.uid,
      name: p.name,
      position: p.position,
      age: p.age,
      ability: p.ability,
      potential: p.potential,
      marketValue: p.marketValue ?? null,
      wagePw: p.wagePw,
      expires: p.expires || '--',
      squadStatus: p.status,
      rating: p.rating ?? null,
      goals: p.goals ?? 0,
      assists: p.assists ?? 0,
      minutes: p.minutes ?? 0,
      xG: p.xG ?? 0,
      xA: p.xA ?? 0,
      ipRole: p.ipRole || undefined,
      oopRole: p.oopRole || undefined,
      teamSlot: p.teamSlot ?? 0,
      onTrial: Boolean(p.onTrial),
    }));

  return {
    cacheKey: buildSaveCacheKey(params.saveName, params.inGameDate),
    saveName: params.saveName,
    inGameDate: params.inGameDate,
    seasonLabel: resolvedSeason,
    clubName: params.clubName,
    capturedAt: params.capturedAt ?? new Date().toISOString(),
    balance: params.balance,
    balanceNum: params.balanceNum ?? null,
    monthlyBurnRate: params.monthlyBurnRate ?? null,
    wagePayrollWeekly: params.wagePayrollWeekly ?? null,
    wageBudgetWeekly: params.wageBudgetWeekly ?? null,
    leaguePosition: params.leaguePosition ?? null,
    played: params.played ?? null,
    won: params.won ?? null,
    drawn: params.drawn ?? null,
    lost: params.lost ?? null,
    points: params.points ?? null,
    goalsFor: params.goalsFor ?? null,
    goalsAgainst: params.goalsAgainst ?? null,
    xgFor: compXgFor,
    xgAgainst: compXgAgainst,
    competitionBreakdown: computedBreakdown,
    tacticName: params.tacticName ?? null,
    tacticFormation: params.tacticFormation ?? null,
    tacticMentality: params.tacticMentality ?? null,
    activeInjuriesCount: params.activeInjuriesCount ?? null,
    activeSuspensionsCount: params.activeSuspensionsCount ?? null,
    promisesAtRiskCount: params.promisesAtRiskCount ?? null,
    managerExpires: params.managerExpires ?? null,
    boardGrade: params.boardGrade ?? null,
    supporterGrade: params.supporterGrade ?? null,
    binaryDiffSnapshot: params.binaryDiffSnapshot ?? null,
    players,
  };
}

export const JOURNEY_BRIEFING_CACHE_PREFIX = 'journey_brief_v2::';

export async function putCachedJourneyBriefing(
  fromKey: string,
  toKey: string,
  briefing: AiJourneyBriefingResult,
): Promise<boolean> {
  return putCachedSavePayload(`${JOURNEY_BRIEFING_CACHE_PREFIX}${fromKey}`, toKey, briefing);
}

export async function getCachedJourneyBriefing(
  fromKey: string,
  toKey: string,
): Promise<AiJourneyBriefingResult | null> {
  return getCachedSavePayload<AiJourneyBriefingResult>(
    `${JOURNEY_BRIEFING_CACHE_PREFIX}${fromKey}`,
    toKey,
  );
}

export async function putCachedSavePayload<T>(
  saveName: string,
  inGameDate: string,
  payload: T,
): Promise<boolean> {
  const saved = await putCachedSavePayloadByKey(buildSaveCacheKey(saveName, inGameDate), payload);
  if (saved) {
    void requestPersistentStorageOnce();
  }
  return saved;
}

export async function getCachedSavePayload<T>(
  saveName: string,
  inGameDate: string,
): Promise<T | null> {
  return getCachedSavePayloadByKey<T>(buildSaveCacheKey(saveName, inGameDate));
}

export async function putCachedDecodedSavePayload<T>(
  fingerprint: string,
  scope: string,
  fastSync: boolean,
  payload: T,
): Promise<boolean> {
  if (isPartialDecodedCheckpoint(payload)) {
    return false;
  }
  const saved = await putCachedSavePayloadByKey(
    buildFingerprintSaveCacheKey(fingerprint, scope, fastSync),
    payload,
  );
  if (saved) {
    void requestPersistentStorageOnce();
  }
  return saved;
}

export async function getCachedDecodedSavePayload<T>(
  fingerprint: string,
  scope: string,
  fastSync: boolean,
): Promise<T | null> {
  const cached = await getCachedSavePayloadByKey<T>(
    buildFingerprintSaveCacheKey(fingerprint, scope, fastSync),
  );
  if (isPartialDecodedCheckpoint(cached)) {
    return null;
  }
  return cached;
}

function writeSaveHistoryPointsOnce(
  db: IDBDatabase,
  points: ReadonlyArray<SaveHistoryPoint>,
): Promise<{ ok: boolean; quotaExceeded: boolean }> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok: boolean, quotaExceeded = false) => {
      if (settled) return;
      settled = true;
      resolve({ ok, quotaExceeded });
    };
    try {
      const tx = db.transaction(SNAPSHOT_HISTORY_STORE, 'readwrite');
      const store = tx.objectStore(SNAPSHOT_HISTORY_STORE);
      for (const point of points) {
        store.put(point, point.cacheKey);
      }

      const pruneMeta = (meta: Array<{ cacheKey: string; capturedAt: string }>) => {
        if (meta.length <= MAX_SNAPSHOT_POINTS) return;
        meta.sort((a, b) => a.capturedAt.localeCompare(b.capturedAt));
        const excess = meta.slice(0, meta.length - MAX_SNAPSHOT_POINTS);
        for (const old of excess) {
          if (old.cacheKey) {
            store.delete(old.cacheKey);
          }
        }
      };

      // Prefer key-only index cursor so pruning never deserializes full SaveHistoryPoint payloads
      const keyCursorReq = tryOpenIndexKeyCursor(store, SNAPSHOT_HISTORY_CAPTURED_AT_INDEX);
      if (keyCursorReq) {
        const meta: Array<{ cacheKey: string; capturedAt: string }> = [];
        keyCursorReq.onsuccess = () => {
          const cursor = keyCursorReq.result;
          if (cursor) {
            const entryKey = typeof cursor.primaryKey === 'string' ? cursor.primaryKey : '';
            if (entryKey) {
              meta.push({
                cacheKey: entryKey,
                capturedAt: typeof cursor.key === 'string' ? cursor.key : '',
              });
            }
            cursor.continue();
          } else {
            pruneMeta(meta);
          }
        };
      } else if (typeof store.openCursor === 'function') {
        const meta: Array<{ cacheKey: string; capturedAt: string }> = [];
        const cursorReq = store.openCursor();
        cursorReq.onsuccess = () => {
          const cursor = cursorReq.result;
          if (cursor) {
            const val = cursor.value as { cacheKey?: string; capturedAt?: string } | undefined;
            const entryKey =
              typeof val?.cacheKey === 'string'
                ? val.cacheKey
                : typeof cursor.key === 'string'
                  ? cursor.key
                  : '';
            if (entryKey) {
              meta.push({
                cacheKey: entryKey,
                capturedAt: typeof val?.capturedAt === 'string' ? val.capturedAt : '',
              });
            }
            cursor.continue();
          } else {
            pruneMeta(meta);
          }
        };
      } else {
        const allReq = store.getAll();
        allReq.onsuccess = () => {
          const all = (allReq.result as SaveHistoryPoint[]) || [];
          pruneMeta(
            all
              .filter((item) => Boolean(item?.cacheKey))
              .map((item) => ({ cacheKey: item.cacheKey, capturedAt: item.capturedAt || '' })),
          );
        };
      }

      tx.oncomplete = () => finish(true, false);
      tx.onerror = () => finish(false, isQuotaError(tx.error));
      tx.onabort = () => finish(false, isQuotaError(tx.error));
    } catch (err) {
      finish(false, isQuotaError(err));
    }
  });
}

/**
 * Persists a batch of SaveHistoryPoint snapshots in a single IndexedDB connection
 * and readwrite transaction (running one prune pass to enforce MAX_SNAPSHOT_POINTS,
 * with automatic 1-shot QuotaExceededError eviction of cached full saves).
 */
export async function putSaveHistoryPointsBatch(
  points: ReadonlyArray<SaveHistoryPoint>,
): Promise<boolean> {
  if (points.length === 0) return true;
  const db = await openSaveCacheDb();
  if (!db) return false;
  try {
    const first = await writeSaveHistoryPointsOnce(db, points);
    if (first.ok) return true;
    if (first.quotaExceeded) {
      const evicted = await evictOldestCachedSavesForQuota(db, undefined, MAX_CACHED_SAVES);
      if (evicted > 0) {
        const retry = await writeSaveHistoryPointsOnce(db, points);
        return retry.ok;
      }
    }
    return false;
  } finally {
    try {
      db.close();
    } catch {
      // ignore close errors
    }
  }
}

/**
 * Atomically clears SNAPSHOT_HISTORY_STORE and writes incoming points in a
 * single readwrite transaction. Runs even when `points` is empty so prior
 * campaign timelines never survive a backup restore.
 */
async function replaceSaveHistoryPointsOnce(
  db: IDBDatabase,
  points: ReadonlyArray<SaveHistoryPoint>,
): Promise<{ ok: boolean; quotaExceeded: boolean }> {
  const capped =
    points.length > MAX_SNAPSHOT_POINTS
      ? [...points]
          .sort((a, b) => (b.capturedAt || '').localeCompare(a.capturedAt || ''))
          .slice(0, MAX_SNAPSHOT_POINTS)
      : points;

  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok: boolean, quotaExceeded: boolean) => {
      if (settled) return;
      settled = true;
      resolve({ ok, quotaExceeded });
    };
    try {
      const tx = db.transaction(SNAPSHOT_HISTORY_STORE, 'readwrite');
      const store = tx.objectStore(SNAPSHOT_HISTORY_STORE);
      store.clear();
      for (const point of capped) {
        store.put(point, point.cacheKey);
      }
      tx.oncomplete = () => finish(true, false);
      tx.onerror = () => finish(false, isQuotaError(tx.error));
      tx.onabort = () => finish(false, isQuotaError(tx.error));
    } catch (err) {
      finish(false, isQuotaError(err));
    }
  });
}

async function listSaveHistoryPointsFromDb(db: IDBDatabase): Promise<SaveHistoryPoint[]> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (items: SaveHistoryPoint[]) => {
      if (settled) return;
      settled = true;
      resolve(items);
    };
    try {
      const tx = db.transaction(SNAPSHOT_HISTORY_STORE, 'readonly');
      const req = tx.objectStore(SNAPSHOT_HISTORY_STORE).getAll();
      req.onsuccess = () => {
        const items = ((req.result as SaveHistoryPoint[]) || []).filter(
          (item) => item && typeof item.cacheKey === 'string' && Array.isArray(item.players),
        );
        items.sort((a, b) => b.capturedAt.localeCompare(a.capturedAt));
        finish(items);
      };
      req.onerror = () => finish([]);
      tx.onabort = () => finish([]);
    } catch {
      finish([]);
    }
  });
}

/**
 * Replaces all stored SaveHistoryPoint snapshots inside a single IndexedDB
 * readwrite transaction (clearing existing entries first, even when `points`
 * is empty, with automatic 1-shot QuotaExceededError eviction of cached saves).
 */
export async function replaceSaveHistoryPoints(
  points: ReadonlyArray<SaveHistoryPoint>,
): Promise<boolean> {
  const db = await openSaveCacheDb();
  if (!db) return false;
  try {
    const priorPoints = await listSaveHistoryPointsFromDb(db);
    const first = await replaceSaveHistoryPointsOnce(db, points);
    if (first.ok) return true;
    if (first.quotaExceeded) {
      const evicted = await evictOldestCachedSavesForQuota(db, undefined, MAX_CACHED_SAVES);
      if (evicted > 0) {
        const retry = await replaceSaveHistoryPointsOnce(db, points);
        if (retry.ok) return true;
      }
    }
    if (priorPoints.length > 0) {
      const remaining = await listSaveHistoryPointsFromDb(db);
      if (remaining.length === 0) {
        await replaceSaveHistoryPointsOnce(db, priorPoints);
      }
    }
    return false;
  } finally {
    try {
      db.close();
    } catch {
      // ignore close errors
    }
  }
}

/**
 * Persists a compact SaveHistoryPoint in IndexedDB (pruning oldest beyond MAX_SNAPSHOT_POINTS,
 * with automatic 1-shot QuotaExceededError eviction of cached full saves).
 */
export async function putSaveHistoryPoint(point: SaveHistoryPoint): Promise<boolean> {
  return putSaveHistoryPointsBatch([point]);
}

/**
 * Lists all cached SaveHistoryPoint snapshots sorted newest-first.
 */
export async function listSaveHistoryPoints(): Promise<SaveHistoryPoint[]> {
  const db = await openSaveCacheDb();
  if (!db) return [];
  return new Promise((resolve) => {
    let settled = false;
    const finish = (items: SaveHistoryPoint[]) => {
      if (settled) return;
      settled = true;
      try {
        db.close();
      } catch {
        // ignore close errors
      }
      resolve(items);
    };
    try {
      const tx = db.transaction(SNAPSHOT_HISTORY_STORE, 'readonly');
      const req = tx.objectStore(SNAPSHOT_HISTORY_STORE).getAll();
      req.onsuccess = () => {
        const items = ((req.result as SaveHistoryPoint[]) || []).filter(
          (item) => item && typeof item.cacheKey === 'string' && Array.isArray(item.players),
        );
        items.sort((a, b) => b.capturedAt.localeCompare(a.capturedAt));
        finish(items);
      };
      req.onerror = () => finish([]);
      tx.onabort = () => finish([]);
    } catch {
      finish([]);
    }
  });
}

/**
 * Deletes a single cached SaveHistoryPoint snapshot by cacheKey.
 */
export async function deleteSaveHistoryPoint(cacheKey: string): Promise<boolean> {
  const db = await openSaveCacheDb();
  if (!db) return false;
  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      try {
        db.close();
      } catch {
        // ignore close errors
      }
      resolve(ok);
    };
    try {
      const tx = db.transaction(SNAPSHOT_HISTORY_STORE, 'readwrite');
      tx.objectStore(SNAPSHOT_HISTORY_STORE).delete(cacheKey);
      tx.oncomplete = () => finish(true);
      tx.onerror = () => finish(false);
      tx.onabort = () => finish(false);
    } catch {
      finish(false);
    }
  });
}

/**
 * Clears all stored SaveHistoryPoint snapshots from IndexedDB so the user can test fresh.
 */
export async function clearSaveHistoryPoints(): Promise<boolean> {
  const db = await openSaveCacheDb();
  if (!db) return false;
  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      try {
        db.close();
      } catch {
        // ignore close errors
      }
      resolve(ok);
    };
    try {
      const tx = db.transaction(SNAPSHOT_HISTORY_STORE, 'readwrite');
      tx.objectStore(SNAPSHOT_HISTORY_STORE).clear();
      tx.oncomplete = () => finish(true);
      tx.onerror = () => finish(false);
      tx.onabort = () => finish(false);
    } catch {
      finish(false);
    }
  });
}

/**
 * Clears cached decoded save payloads (including cached AI Journey Briefings),
 * all stored SaveHistoryPoint snapshots, and all Save Chronicle chapters from
 * IndexedDB in a single readwrite transaction.
 */
export async function clearAllSaveCache(): Promise<boolean> {
  const db = await openSaveCacheDb();
  if (!db) return false;
  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      try {
        db.close();
      } catch {
        // ignore close errors
      }
      resolve(ok);
    };
    try {
      const includeChronicle = hasChronicleStore(db);
      const storeNames = includeChronicle
        ? [SAVE_CACHE_STORE, SNAPSHOT_HISTORY_STORE, CHRONICLE_CHAPTERS_STORE]
        : [SAVE_CACHE_STORE, SNAPSHOT_HISTORY_STORE];
      const tx = db.transaction(storeNames, 'readwrite');
      tx.objectStore(SAVE_CACHE_STORE).clear();
      tx.objectStore(SNAPSHOT_HISTORY_STORE).clear();
      if (includeChronicle) {
        tx.objectStore(CHRONICLE_CHAPTERS_STORE).clear();
      }
      tx.oncomplete = () => finish(true);
      tx.onerror = () => finish(false);
      tx.onabort = () => finish(false);
    } catch {
      finish(false);
    }
  });
}

export interface SaveCacheStats {
  cachedSavesCount: number;
  cachedBriefingsCount: number;
  snapshotPointsCount: number;
  indexedDbAvailable: boolean;
}

/**
 * Lightweight IndexedDB cache census using key-only / count-only queries
 * so mobile browsers never pull full decoded save payloads into RAM.
 */
export async function getSaveCacheStats(): Promise<SaveCacheStats> {
  const empty: SaveCacheStats = {
    cachedSavesCount: 0,
    cachedBriefingsCount: 0,
    snapshotPointsCount: 0,
    indexedDbAvailable: false,
  };
  const db = await openSaveCacheDb();
  if (!db) return empty;
  return new Promise((resolve) => {
    let settled = false;
    const finish = (stats: SaveCacheStats) => {
      if (settled) return;
      settled = true;
      try {
        db.close();
      } catch {
        // ignore close errors
      }
      resolve(stats);
    };
    try {
      const tx = db.transaction([SAVE_CACHE_STORE, SNAPSHOT_HISTORY_STORE], 'readonly');
      const keysReq = tx.objectStore(SAVE_CACHE_STORE).getAllKeys();
      const snapCountReq = tx.objectStore(SNAPSHOT_HISTORY_STORE).count();
      let cachedSavesCount = 0;
      let cachedBriefingsCount = 0;
      let snapshotPointsCount = 0;

      keysReq.onsuccess = () => {
        const keys = Array.isArray(keysReq.result) ? keysReq.result : [];
        for (const rawKey of keys) {
          const key = String(rawKey || '');
          if (key.startsWith('journey_brief::') || key.startsWith(JOURNEY_BRIEFING_CACHE_PREFIX)) {
            cachedBriefingsCount += 1;
          } else if (key.length > 0) {
            cachedSavesCount += 1;
          }
        }
      };

      snapCountReq.onsuccess = () => {
        snapshotPointsCount = typeof snapCountReq.result === 'number' ? snapCountReq.result : 0;
      };

      tx.oncomplete = () =>
        finish({
          cachedSavesCount,
          cachedBriefingsCount,
          snapshotPointsCount,
          indexedDbAvailable: true,
        });
      tx.onerror = () => finish({ ...empty, indexedDbAvailable: true });
      tx.onabort = () => finish({ ...empty, indexedDbAvailable: true });
    } catch {
      finish(empty);
    }
  });
}

export interface ChronicleChapter {
  id: string;
  clubScope: string;
  title: string;
  kicker: string;
  pullQuote: string;
  body: string;
  startDate: string;
  endDate: string;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export function normalizeChronicleClubScope(clubName: string): string {
  const cleaned = clubName
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned || 'default_club';
}

function sortChronicleChapters(chapters: ChronicleChapter[]): ChronicleChapter[] {
  return [...chapters].sort((a, b) => {
    if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
    return a.createdAt.localeCompare(b.createdAt);
  });
}

function hasChronicleStore(db: IDBDatabase): boolean {
  try {
    return db.objectStoreNames.contains(CHRONICLE_CHAPTERS_STORE);
  } catch {
    return false;
  }
}

export async function listChronicleChapters(clubName: string): Promise<ChronicleChapter[]> {
  const db = await openSaveCacheDb();
  if (!db || !hasChronicleStore(db)) {
    try {
      db?.close();
    } catch {
      // ignore close errors
    }
    return [];
  }
  const scope = normalizeChronicleClubScope(clubName);
  return new Promise((resolve) => {
    let settled = false;
    const finish = (items: ChronicleChapter[]) => {
      if (settled) return;
      settled = true;
      try {
        db.close();
      } catch {
        // ignore close errors
      }
      resolve(sortChronicleChapters(items));
    };
    try {
      const tx = db.transaction(CHRONICLE_CHAPTERS_STORE, 'readonly');
      const store = tx.objectStore(CHRONICLE_CHAPTERS_STORE);
      const canUseIndex =
        store.indexNames &&
        typeof store.indexNames.contains === 'function' &&
        store.indexNames.contains(CHRONICLE_CHAPTERS_CLUB_INDEX) &&
        typeof store.index === 'function';
      if (canUseIndex) {
        const idx = store.index(CHRONICLE_CHAPTERS_CLUB_INDEX);
        if (typeof idx.getAll === 'function') {
          const req = idx.getAll(scope);
          req.onsuccess = () => {
            const rows = Array.isArray(req.result) ? (req.result as ChronicleChapter[]) : [];
            finish(rows.filter((row) => row && row.clubScope === scope));
          };
          req.onerror = () => finish([]);
          tx.onabort = () => finish([]);
          return;
        }
      }
      const req = store.getAll();
      req.onsuccess = () => {
        const rows = Array.isArray(req.result) ? (req.result as ChronicleChapter[]) : [];
        finish(rows.filter((row) => row && row.clubScope === scope));
      };
      req.onerror = () => finish([]);
      tx.onabort = () => finish([]);
    } catch {
      finish([]);
    }
  });
}

export async function putChronicleChapter(chapter: ChronicleChapter): Promise<boolean> {
  const db = await openSaveCacheDb();
  if (!db || !hasChronicleStore(db)) {
    try {
      db?.close();
    } catch {
      // ignore close errors
    }
    return false;
  }
  const normalized: ChronicleChapter = {
    ...chapter,
    clubScope: normalizeChronicleClubScope(chapter.clubScope),
    updatedAt: chapter.updatedAt || new Date().toISOString(),
  };
  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      try {
        db.close();
      } catch {
        // ignore close errors
      }
      resolve(ok);
    };
    try {
      const tx = db.transaction(CHRONICLE_CHAPTERS_STORE, 'readwrite');
      tx.objectStore(CHRONICLE_CHAPTERS_STORE).put(normalized, normalized.id);
      tx.oncomplete = () => finish(true);
      tx.onerror = () => finish(false);
      tx.onabort = () => finish(false);
    } catch {
      finish(false);
    }
  });
}

export async function saveChronicleChaptersOrder(
  clubName: string,
  orderedIds: ReadonlyArray<string>,
): Promise<boolean> {
  const existing = await listChronicleChapters(clubName);
  if (existing.length === 0) return true;
  const orderMap = new Map<string, number>();
  orderedIds.forEach((id, index) => orderMap.set(id, index));
  const nowIso = new Date().toISOString();
  const updated = existing.map((chapter, index) => ({
    ...chapter,
    sortOrder: orderMap.has(chapter.id)
      ? (orderMap.get(chapter.id) as number)
      : existing.length + index,
    updatedAt: nowIso,
  }));

  const db = await openSaveCacheDb();
  if (!db || !hasChronicleStore(db)) {
    try {
      db?.close();
    } catch {
      // ignore close errors
    }
    return false;
  }
  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      try {
        db.close();
      } catch {
        // ignore close errors
      }
      resolve(ok);
    };
    try {
      const tx = db.transaction(CHRONICLE_CHAPTERS_STORE, 'readwrite');
      const store = tx.objectStore(CHRONICLE_CHAPTERS_STORE);
      for (const chapter of updated) {
        store.put(chapter, chapter.id);
      }
      tx.oncomplete = () => finish(true);
      tx.onerror = () => finish(false);
      tx.onabort = () => finish(false);
    } catch {
      finish(false);
    }
  });
}

export async function deleteChronicleChapter(id: string): Promise<boolean> {
  const db = await openSaveCacheDb();
  if (!db || !hasChronicleStore(db)) {
    try {
      db?.close();
    } catch {
      // ignore close errors
    }
    return false;
  }
  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      try {
        db.close();
      } catch {
        // ignore close errors
      }
      resolve(ok);
    };
    try {
      const tx = db.transaction(CHRONICLE_CHAPTERS_STORE, 'readwrite');
      tx.objectStore(CHRONICLE_CHAPTERS_STORE).delete(id);
      tx.oncomplete = () => finish(true);
      tx.onerror = () => finish(false);
      tx.onabort = () => finish(false);
    } catch {
      finish(false);
    }
  });
}

function sortAllChronicleChapters(chapters: ChronicleChapter[]): ChronicleChapter[] {
  return [...chapters].sort((a, b) => {
    const scopeCmp = a.clubScope.localeCompare(b.clubScope);
    if (scopeCmp !== 0) return scopeCmp;
    if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
    return a.createdAt.localeCompare(b.createdAt);
  });
}

async function listAllChronicleChaptersFromDb(db: IDBDatabase): Promise<ChronicleChapter[]> {
  if (!hasChronicleStore(db)) return [];
  return new Promise((resolve) => {
    let settled = false;
    const finish = (items: ChronicleChapter[]) => {
      if (settled) return;
      settled = true;
      resolve(sortAllChronicleChapters(items));
    };
    try {
      const tx = db.transaction(CHRONICLE_CHAPTERS_STORE, 'readonly');
      const req = tx.objectStore(CHRONICLE_CHAPTERS_STORE).getAll();
      req.onsuccess = () => {
        const rows = Array.isArray(req.result) ? (req.result as ChronicleChapter[]) : [];
        finish(rows.filter((row) => row && typeof row.id === 'string' && row.id.trim().length > 0));
      };
      req.onerror = () => finish([]);
      tx.onabort = () => finish([]);
    } catch {
      finish([]);
    }
  });
}

async function replaceChronicleChaptersOnce(
  db: IDBDatabase,
  chapters: ReadonlyArray<ChronicleChapter>,
): Promise<{ ok: boolean; quotaExceeded: boolean }> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok: boolean, quotaExceeded: boolean) => {
      if (settled) return;
      settled = true;
      resolve({ ok, quotaExceeded });
    };
    try {
      const tx = db.transaction(CHRONICLE_CHAPTERS_STORE, 'readwrite');
      const store = tx.objectStore(CHRONICLE_CHAPTERS_STORE);
      store.clear();
      for (const chapter of chapters) {
        const normalized: ChronicleChapter = {
          ...chapter,
          clubScope: normalizeChronicleClubScope(chapter.clubScope),
          updatedAt: chapter.updatedAt || new Date().toISOString(),
        };
        store.put(normalized, normalized.id);
      }
      tx.oncomplete = () => finish(true, false);
      tx.onerror = () => finish(false, isQuotaError(tx.error));
      tx.onabort = () => finish(false, isQuotaError(tx.error));
    } catch (err) {
      finish(false, isQuotaError(err));
    }
  });
}

async function replaceChronicleChaptersInDb(
  db: IDBDatabase,
  chapters: ReadonlyArray<ChronicleChapter>,
  priorChapters: ReadonlyArray<ChronicleChapter>,
): Promise<boolean> {
  const first = await replaceChronicleChaptersOnce(db, chapters);
  if (first.ok) return true;
  if (first.quotaExceeded) {
    const evicted = await evictOldestCachedSavesForQuota(db, undefined, MAX_CACHED_SAVES);
    if (evicted > 0) {
      const retry = await replaceChronicleChaptersOnce(db, chapters);
      if (retry.ok) return true;
    }
  }
  if (priorChapters.length > 0) {
    const remaining = await listAllChronicleChaptersFromDb(db);
    if (remaining.length === 0) {
      await replaceChronicleChaptersOnce(db, priorChapters);
    }
  }
  return false;
}

/**
 * Lists all stored Save Chronicle chapters across all club scopes, sorted
 * deterministically by clubScope, sortOrder, and createdAt.
 */
export async function listAllChronicleChapters(): Promise<ChronicleChapter[]> {
  const db = await openSaveCacheDb();
  if (!db) return [];
  try {
    return await listAllChronicleChaptersFromDb(db);
  } finally {
    try {
      db.close();
    } catch {
      // ignore close errors
    }
  }
}

/**
 * Replaces all stored Save Chronicle chapters inside a single IndexedDB
 * readwrite transaction (clearing existing entries first, even when `chapters`
 * is empty, with automatic 1-shot QuotaExceededError eviction of cached saves
 * and prior-state rollback on failure).
 */
export async function replaceChronicleChapters(
  chapters: ReadonlyArray<ChronicleChapter>,
): Promise<boolean> {
  const db = await openSaveCacheDb();
  if (!db) return false;
  try {
    if (!hasChronicleStore(db)) return false;
    const priorChapters = await listAllChronicleChaptersFromDb(db);
    return await replaceChronicleChaptersInDb(db, chapters, priorChapters);
  } finally {
    try {
      db.close();
    } catch {
      // ignore close errors
    }
  }
}

/**
 * Atomically replaces both `snapshot_history` and `chronicle_chapters` inside a
 * single `openSaveCacheDb()` lifecycle, rolling back both stores if either
 * write fails. Used by `commitFmStateBackup` to preserve single-DB-open backup
 * restores with cross-store rollback safety.
 */
export async function replaceSaveHistoryAndChronicleChapters(
  points: ReadonlyArray<SaveHistoryPoint>,
  chapters: ReadonlyArray<ChronicleChapter>,
): Promise<boolean> {
  const db = await openSaveCacheDb();
  if (!db) {
    return points.length === 0 && chapters.length === 0;
  }
  try {
    const priorPoints = await listSaveHistoryPointsFromDb(db);
    const chronicleStoreAvailable = hasChronicleStore(db);
    const priorChapters = chronicleStoreAvailable ? await listAllChronicleChaptersFromDb(db) : [];

    const historyWriteRequired = points.length > 0 || priorPoints.length > 0;
    const chronicleWriteRequired = chapters.length > 0 || priorChapters.length > 0;

    if (chronicleWriteRequired && !chronicleStoreAvailable) {
      return chapters.length === 0;
    }

    if (historyWriteRequired) {
      const firstHistory = await replaceSaveHistoryPointsOnce(db, points);
      let historyOk = firstHistory.ok;
      if (!historyOk && firstHistory.quotaExceeded) {
        const evicted = await evictOldestCachedSavesForQuota(db, undefined, MAX_CACHED_SAVES);
        if (evicted > 0) {
          const retry = await replaceSaveHistoryPointsOnce(db, points);
          historyOk = retry.ok;
        }
      }
      if (!historyOk) {
        if (priorPoints.length > 0) {
          const remaining = await listSaveHistoryPointsFromDb(db);
          if (remaining.length === 0) {
            await replaceSaveHistoryPointsOnce(db, priorPoints);
          }
        }
        return false;
      }
    }

    if (chronicleWriteRequired) {
      const chronicleOk = await replaceChronicleChaptersInDb(db, chapters, priorChapters);
      if (!chronicleOk) {
        if (historyWriteRequired) {
          await replaceSaveHistoryPointsOnce(db, priorPoints);
        }
        return false;
      }
    }

    return true;
  } finally {
    try {
      db.close();
    } catch {
      // ignore close errors
    }
  }
}

export async function clearChronicleChapters(clubName?: string): Promise<boolean> {
  const db = await openSaveCacheDb();
  if (!db || !hasChronicleStore(db)) {
    try {
      db?.close();
    } catch {
      // ignore close errors
    }
    return false;
  }
  const scope = clubName ? normalizeChronicleClubScope(clubName) : null;
  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      try {
        db.close();
      } catch {
        // ignore close errors
      }
      resolve(ok);
    };
    try {
      const tx = db.transaction(CHRONICLE_CHAPTERS_STORE, 'readwrite');
      const store = tx.objectStore(CHRONICLE_CHAPTERS_STORE);
      if (!scope) {
        store.clear();
      } else {
        const allReq = store.getAll();
        allReq.onsuccess = () => {
          const rows = Array.isArray(allReq.result) ? (allReq.result as ChronicleChapter[]) : [];
          for (const row of rows) {
            if (row?.id && row.clubScope === scope) {
              store.delete(row.id);
            }
          }
        };
      }
      tx.oncomplete = () => finish(true);
      tx.onerror = () => finish(false);
      tx.onabort = () => finish(false);
    } catch {
      finish(false);
    }
  });
}
