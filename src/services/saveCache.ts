/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Plan 1: IndexedDB Save Cache & Multi-Snapshot Diffing (CA Growth + Youth Intake Radar).
 * Inspired by aitester2025tgl-collab/fm27-explorer (MIT) and mavarobli/FMSuperScout (MIT).
 */
import { MatchLogEntry, PlayerRecord } from '../types/fm27';
import type { CompactDivisionClubSnapshot } from '../types/fmSave';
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
  isInvalidStateError,
  isQuotaError,
  putCachedSavePayloadByKey,
  getCachedSavePayloadByKey,
  runWithSaveCacheDb,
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
import { publishCrossTabUpdate } from './crossTabSync';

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
  marketValueState?: 'ok' | 'capped' | 'unset' | 'zero';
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
  divisionName?: string | null;
  divisionClubs?: CompactDivisionClubSnapshot[];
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
  PlayerValueDelta,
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
  divisionName?: string | null;
  divisionClubs?: CompactDivisionClubSnapshot[];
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
      ...(p.marketValueState
        ? { marketValueState: p.marketValueState }
        : p.marketValueCapped === true
          ? { marketValueState: 'capped' as const }
          : {}),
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
    ...(params.divisionName ? { divisionName: params.divisionName } : {}),
    ...(Array.isArray(params.divisionClubs) && params.divisionClubs.length > 0
      ? { divisionClubs: params.divisionClubs }
      : {}),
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
  return new Promise((resolve, reject) => {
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
      if (isInvalidStateError(err)) {
        settled = true;
        reject(err);
        return;
      }
      finish(false, isQuotaError(err));
    }
  });
}

async function writeSaveHistoryPointsWithQuotaRetry(
  db: IDBDatabase,
  points: ReadonlyArray<SaveHistoryPoint>,
): Promise<boolean> {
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
  const ok = await runWithSaveCacheDb(
    (db) => writeSaveHistoryPointsWithQuotaRetry(db, points),
    false,
  );
  if (ok) {
    publishCrossTabUpdate('snapshotHistory');
  }
  return ok;
}

/**
 * Persists a single SaveHistoryPoint (with pruning and 1-shot QuotaExceededError
 * eviction) and immediately returns the updated timeline using the same shared
 * IndexedDB connection.
 */
export async function putSaveHistoryPointAndList(
  point: SaveHistoryPoint,
): Promise<SaveHistoryPoint[]> {
  let wrote = false;
  const items = await runWithSaveCacheDb(async (db) => {
    wrote = await writeSaveHistoryPointsWithQuotaRetry(db, [point]);
    return listSaveHistoryPointsFromDb(db);
  }, []);
  if (wrote) {
    publishCrossTabUpdate('snapshotHistory');
  }
  return items;
}

async function listSaveHistoryPointsFromDb(db: IDBDatabase): Promise<SaveHistoryPoint[]> {
  return new Promise((resolve, reject) => {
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
    } catch (err) {
      if (isInvalidStateError(err)) {
        settled = true;
        reject(err);
        return;
      }
      finish([]);
    }
  });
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
  return runWithSaveCacheDb((db) => listSaveHistoryPointsFromDb(db), []);
}

/**
 * Deletes a single cached SaveHistoryPoint snapshot by cacheKey.
 */
export async function deleteSaveHistoryPoint(cacheKey: string): Promise<boolean> {
  const ok = await runWithSaveCacheDb(
    (db) =>
      new Promise<boolean>((resolve, reject) => {
        let settled = false;
        const finish = (deleted: boolean) => {
          if (settled) return;
          settled = true;
          resolve(deleted);
        };
        try {
          const tx = db.transaction(SNAPSHOT_HISTORY_STORE, 'readwrite');
          tx.objectStore(SNAPSHOT_HISTORY_STORE).delete(cacheKey);
          tx.oncomplete = () => finish(true);
          tx.onerror = () => finish(false);
          tx.onabort = () => finish(false);
        } catch (err) {
          if (isInvalidStateError(err)) {
            settled = true;
            reject(err);
            return;
          }
          finish(false);
        }
      }),
    false,
  );
  if (ok) {
    publishCrossTabUpdate('snapshotHistory');
  }
  return ok;
}

/**
 * Clears all stored SaveHistoryPoint snapshots from IndexedDB so the user can test fresh.
 */
export async function clearSaveHistoryPoints(): Promise<boolean> {
  const ok = await runWithSaveCacheDb(
    (db) =>
      new Promise<boolean>((resolve, reject) => {
        let settled = false;
        const finish = (cleared: boolean) => {
          if (settled) return;
          settled = true;
          resolve(cleared);
        };
        try {
          const tx = db.transaction(SNAPSHOT_HISTORY_STORE, 'readwrite');
          tx.objectStore(SNAPSHOT_HISTORY_STORE).clear();
          tx.oncomplete = () => finish(true);
          tx.onerror = () => finish(false);
          tx.onabort = () => finish(false);
        } catch (err) {
          if (isInvalidStateError(err)) {
            settled = true;
            reject(err);
            return;
          }
          finish(false);
        }
      }),
    false,
  );
  if (ok) {
    publishCrossTabUpdate('snapshotHistory', { revision: 0, action: 'clear' });
  }
  return ok;
}

/**
 * Clears cached decoded save payloads (including cached AI Journey Briefings),
 * all stored SaveHistoryPoint snapshots, and all Save Chronicle chapters from
 * IndexedDB in a single readwrite transaction.
 */
export async function clearAllSaveCache(): Promise<boolean> {
  let clearedChronicle = false;
  const ok = await runWithSaveCacheDb(
    (db) =>
      new Promise<boolean>((resolve, reject) => {
        let settled = false;
        const finish = (cleared: boolean) => {
          if (settled) return;
          settled = true;
          resolve(cleared);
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
          tx.oncomplete = () => {
            clearedChronicle = includeChronicle;
            finish(true);
          };
          tx.onerror = () => finish(false);
          tx.onabort = () => finish(false);
        } catch (err) {
          if (isInvalidStateError(err)) {
            settled = true;
            reject(err);
            return;
          }
          finish(false);
        }
      }),
    false,
  );
  if (ok) {
    publishCrossTabUpdate('snapshotHistory', { revision: 0, action: 'clear' });
    if (clearedChronicle) {
      publishCrossTabUpdate('chronicleChapters', { revision: 0, action: 'clear' });
    }
  }
  return ok;
}

export interface SaveCacheStats {
  cachedSavesCount: number;
  cachedBriefingsCount: number;
  snapshotPointsCount: number;
  indexedDbAvailable: boolean;
}

export interface SaveCacheRecordCounts {
  saveHistoryCount: number;
  chronicleChaptersCount: number;
}

/**
 * Count-only IndexedDB census for backup restore previews so staging never
 * deserializes full SaveHistoryPoint or ChronicleChapter payloads.
 */
export async function getSaveCacheRecordCounts(): Promise<SaveCacheRecordCounts> {
  const empty: SaveCacheRecordCounts = {
    saveHistoryCount: 0,
    chronicleChaptersCount: 0,
  };
  return runWithSaveCacheDb(
    (db) =>
      new Promise<SaveCacheRecordCounts>((resolve, reject) => {
        let settled = false;
        const finish = (counts: SaveCacheRecordCounts) => {
          if (settled) return;
          settled = true;
          resolve(counts);
        };
        try {
          const includeChronicle = hasChronicleStore(db);
          const storeNames = includeChronicle
            ? [SNAPSHOT_HISTORY_STORE, CHRONICLE_CHAPTERS_STORE]
            : [SNAPSHOT_HISTORY_STORE];
          const tx = db.transaction(storeNames, 'readonly');
          const historyCountReq = tx.objectStore(SNAPSHOT_HISTORY_STORE).count();
          const chronicleCountReq = includeChronicle
            ? tx.objectStore(CHRONICLE_CHAPTERS_STORE).count()
            : null;
          let saveHistoryCount = 0;
          let chronicleChaptersCount = 0;

          historyCountReq.onsuccess = () => {
            saveHistoryCount =
              typeof historyCountReq.result === 'number' ? historyCountReq.result : 0;
          };
          if (chronicleCountReq) {
            chronicleCountReq.onsuccess = () => {
              chronicleChaptersCount =
                typeof chronicleCountReq.result === 'number' ? chronicleCountReq.result : 0;
            };
          }

          tx.oncomplete = () => finish({ saveHistoryCount, chronicleChaptersCount });
          tx.onerror = () => finish(empty);
          tx.onabort = () => finish(empty);
        } catch (err) {
          if (isInvalidStateError(err)) {
            settled = true;
            reject(err);
            return;
          }
          finish(empty);
        }
      }),
    empty,
  );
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
  return runWithSaveCacheDb(
    (db) =>
      new Promise<SaveCacheStats>((resolve, reject) => {
        let settled = false;
        const finish = (stats: SaveCacheStats) => {
          if (settled) return;
          settled = true;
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
              if (
                key.startsWith('journey_brief::') ||
                key.startsWith(JOURNEY_BRIEFING_CACHE_PREFIX)
              ) {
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
        } catch (err) {
          if (isInvalidStateError(err)) {
            settled = true;
            reject(err);
            return;
          }
          finish(empty);
        }
      }),
    empty,
  );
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

function canUseChronicleClubIndex(store: IDBObjectStore): boolean {
  return Boolean(
    store.indexNames &&
    typeof store.indexNames.contains === 'function' &&
    store.indexNames.contains(CHRONICLE_CHAPTERS_CLUB_INDEX) &&
    typeof store.index === 'function',
  );
}

export async function listChronicleChapters(clubName: string): Promise<ChronicleChapter[]> {
  const scope = normalizeChronicleClubScope(clubName);
  return runWithSaveCacheDb((db) => {
    if (!hasChronicleStore(db)) return Promise.resolve([]);
    return new Promise<ChronicleChapter[]>((resolve, reject) => {
      let settled = false;
      const finish = (items: ChronicleChapter[]) => {
        if (settled) return;
        settled = true;
        resolve(sortChronicleChapters(items));
      };
      try {
        const tx = db.transaction(CHRONICLE_CHAPTERS_STORE, 'readonly');
        const store = tx.objectStore(CHRONICLE_CHAPTERS_STORE);
        if (canUseChronicleClubIndex(store)) {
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
      } catch (err) {
        if (isInvalidStateError(err)) {
          settled = true;
          reject(err);
          return;
        }
        finish([]);
      }
    });
  }, []);
}

export async function putChronicleChapter(chapter: ChronicleChapter): Promise<boolean> {
  const normalized: ChronicleChapter = {
    ...chapter,
    clubScope: normalizeChronicleClubScope(chapter.clubScope),
    updatedAt: chapter.updatedAt || new Date().toISOString(),
  };
  const ok = await runWithSaveCacheDb((db) => {
    if (!hasChronicleStore(db)) return Promise.resolve(false);
    return new Promise<boolean>((resolve, reject) => {
      let settled = false;
      const finish = (saved: boolean) => {
        if (settled) return;
        settled = true;
        resolve(saved);
      };
      try {
        const tx = db.transaction(CHRONICLE_CHAPTERS_STORE, 'readwrite');
        tx.objectStore(CHRONICLE_CHAPTERS_STORE).put(normalized, normalized.id);
        tx.oncomplete = () => finish(true);
        tx.onerror = () => finish(false);
        tx.onabort = () => finish(false);
      } catch (err) {
        if (isInvalidStateError(err)) {
          settled = true;
          reject(err);
          return;
        }
        finish(false);
      }
    });
  }, false);
  if (ok) {
    publishCrossTabUpdate('chronicleChapters');
  }
  return ok;
}

export async function saveChronicleChaptersOrder(
  clubName: string,
  orderedIds: ReadonlyArray<string>,
): Promise<boolean> {
  const scope = normalizeChronicleClubScope(clubName);
  const orderMap = new Map<string, number>();
  orderedIds.forEach((id, index) => orderMap.set(id, index));

  let committed = false;
  const ok = await runWithSaveCacheDb((db) => {
    if (!hasChronicleStore(db)) return Promise.resolve(true);
    return new Promise<boolean>((resolve, reject) => {
      let settled = false;
      const finish = (saved: boolean) => {
        if (settled) return;
        settled = true;
        resolve(saved);
      };
      try {
        const tx = db.transaction(CHRONICLE_CHAPTERS_STORE, 'readwrite');
        const store = tx.objectStore(CHRONICLE_CHAPTERS_STORE);

        const applyOrder = (rows: ChronicleChapter[]) => {
          const existing = sortChronicleChapters(
            rows.filter((row) => row && row.clubScope === scope),
          );
          if (existing.length === 0) return;
          const nowIso = new Date().toISOString();
          existing.forEach((chapter, index) => {
            const updatedChapter: ChronicleChapter = {
              ...chapter,
              sortOrder: orderMap.has(chapter.id)
                ? (orderMap.get(chapter.id) as number)
                : existing.length + index,
              updatedAt: nowIso,
            };
            store.put(updatedChapter, updatedChapter.id);
          });
        };

        const readReq = (() => {
          if (canUseChronicleClubIndex(store)) {
            const idx = store.index(CHRONICLE_CHAPTERS_CLUB_INDEX);
            if (typeof idx.getAll === 'function') {
              return idx.getAll(scope);
            }
          }
          return store.getAll();
        })();

        readReq.onsuccess = () => {
          const rows = Array.isArray(readReq.result) ? (readReq.result as ChronicleChapter[]) : [];
          applyOrder(rows);
        };
        readReq.onerror = () => finish(false);
        tx.oncomplete = () => {
          committed = true;
          finish(true);
        };
        tx.onerror = () => finish(false);
        tx.onabort = () => finish(false);
      } catch (err) {
        if (isInvalidStateError(err)) {
          settled = true;
          reject(err);
          return;
        }
        finish(false);
      }
    });
  }, true);
  if (ok && committed) {
    publishCrossTabUpdate('chronicleChapters');
  }
  return ok;
}

export async function deleteChronicleChapter(id: string): Promise<boolean> {
  const ok = await runWithSaveCacheDb((db) => {
    if (!hasChronicleStore(db)) return Promise.resolve(false);
    return new Promise<boolean>((resolve, reject) => {
      let settled = false;
      const finish = (deleted: boolean) => {
        if (settled) return;
        settled = true;
        resolve(deleted);
      };
      try {
        const tx = db.transaction(CHRONICLE_CHAPTERS_STORE, 'readwrite');
        tx.objectStore(CHRONICLE_CHAPTERS_STORE).delete(id);
        tx.oncomplete = () => finish(true);
        tx.onerror = () => finish(false);
        tx.onabort = () => finish(false);
      } catch (err) {
        if (isInvalidStateError(err)) {
          settled = true;
          reject(err);
          return;
        }
        finish(false);
      }
    });
  }, false);
  if (ok) {
    publishCrossTabUpdate('chronicleChapters');
  }
  return ok;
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
  return new Promise((resolve, reject) => {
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
    } catch (err) {
      if (isInvalidStateError(err)) {
        settled = true;
        reject(err);
        return;
      }
      finish([]);
    }
  });
}

async function replaceSaveHistoryAndChronicleOnce(
  db: IDBDatabase,
  points: ReadonlyArray<SaveHistoryPoint>,
  chapters: ReadonlyArray<ChronicleChapter>,
  includeChronicle: boolean,
): Promise<{ ok: boolean; quotaExceeded: boolean }> {
  const capped =
    points.length > MAX_SNAPSHOT_POINTS
      ? [...points]
          .sort((a, b) => (b.capturedAt || '').localeCompare(a.capturedAt || ''))
          .slice(0, MAX_SNAPSHOT_POINTS)
      : points;

  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (ok: boolean, quotaExceeded: boolean) => {
      if (settled) return;
      settled = true;
      resolve({ ok, quotaExceeded });
    };
    try {
      const storeNames = includeChronicle
        ? [SNAPSHOT_HISTORY_STORE, CHRONICLE_CHAPTERS_STORE]
        : [SNAPSHOT_HISTORY_STORE];
      const tx = db.transaction(storeNames, 'readwrite');
      const historyStore = tx.objectStore(SNAPSHOT_HISTORY_STORE);
      historyStore.clear();
      for (const point of capped) {
        historyStore.put(point, point.cacheKey);
      }
      if (includeChronicle) {
        const chronicleStore = tx.objectStore(CHRONICLE_CHAPTERS_STORE);
        chronicleStore.clear();
        for (const chapter of chapters) {
          const normalized: ChronicleChapter = {
            ...chapter,
            clubScope: normalizeChronicleClubScope(chapter.clubScope),
            updatedAt: chapter.updatedAt || new Date().toISOString(),
          };
          chronicleStore.put(normalized, normalized.id);
        }
      }
      tx.oncomplete = () => finish(true, false);
      tx.onerror = () => finish(false, isQuotaError(tx.error));
      tx.onabort = () => finish(false, isQuotaError(tx.error));
    } catch (err) {
      if (isInvalidStateError(err)) {
        settled = true;
        reject(err);
        return;
      }
      finish(false, isQuotaError(err));
    }
  });
}

/**
 * Lists all stored Save Chronicle chapters across all club scopes, sorted
 * deterministically by clubScope, sortOrder, and createdAt.
 */
export async function listAllChronicleChapters(): Promise<ChronicleChapter[]> {
  return runWithSaveCacheDb((db) => listAllChronicleChaptersFromDb(db), []);
}

/**
 * Atomically replaces both `snapshot_history` and `chronicle_chapters` inside a
 * single multi-store readwrite transaction so IndexedDB handles cross-store
 * rollback atomically on error or abort, preserving 1-shot QuotaExceededError
 * eviction of cached full saves.
 */
export async function replaceSaveHistoryAndChronicleChapters(
  points: ReadonlyArray<SaveHistoryPoint>,
  chapters: ReadonlyArray<ChronicleChapter>,
  options?: { silentCrossTab?: boolean },
): Promise<boolean> {
  const initialDb = await openSaveCacheDb();
  if (!initialDb) {
    return points.length === 0 && chapters.length === 0;
  }
  let chronicleStoreReplaced = false;
  const ok = await runWithSaveCacheDb(async (db) => {
    const chronicleStoreAvailable = hasChronicleStore(db);
    if (chapters.length > 0 && !chronicleStoreAvailable) {
      return false;
    }
    const first = await replaceSaveHistoryAndChronicleOnce(
      db,
      points,
      chapters,
      chronicleStoreAvailable,
    );
    if (first.ok) {
      chronicleStoreReplaced = chronicleStoreAvailable;
      return true;
    }
    if (first.quotaExceeded) {
      // Evict only rebuildable parsed_saves entries so a failed retry never
      // wipes prior snapshot_history rows.
      const evicted = await evictOldestCachedSavesForQuota(db, undefined, MAX_CACHED_SAVES, {
        preserveHistory: true,
      });
      if (evicted > 0) {
        const retry = await replaceSaveHistoryAndChronicleOnce(
          db,
          points,
          chapters,
          chronicleStoreAvailable,
        );
        if (retry.ok) {
          chronicleStoreReplaced = chronicleStoreAvailable;
          return true;
        }
      }
    }
    return false;
  }, false);
  if (ok && !options?.silentCrossTab) {
    publishCrossTabUpdate(
      'snapshotHistory',
      points.length === 0 ? { revision: 0, action: 'clear' } : undefined,
    );
    if (chronicleStoreReplaced) {
      publishCrossTabUpdate(
        'chronicleChapters',
        chapters.length === 0 ? { revision: 0, action: 'clear' } : undefined,
      );
    }
  }
  return ok;
}

export async function clearChronicleChapters(clubName?: string): Promise<boolean> {
  const scope = clubName ? normalizeChronicleClubScope(clubName) : null;
  const ok = await runWithSaveCacheDb((db) => {
    if (!hasChronicleStore(db)) return Promise.resolve(false);
    return new Promise<boolean>((resolve, reject) => {
      let settled = false;
      const finish = (cleared: boolean) => {
        if (settled) return;
        settled = true;
        resolve(cleared);
      };
      try {
        const tx = db.transaction(CHRONICLE_CHAPTERS_STORE, 'readwrite');
        const store = tx.objectStore(CHRONICLE_CHAPTERS_STORE);
        if (!scope) {
          store.clear();
        } else {
          let usedKeyCursor = false;
          if (canUseChronicleClubIndex(store)) {
            const idx = store.index(CHRONICLE_CHAPTERS_CLUB_INDEX);
            if (typeof idx.openKeyCursor === 'function') {
              const query =
                typeof IDBKeyRange !== 'undefined' && typeof IDBKeyRange.only === 'function'
                  ? IDBKeyRange.only(scope)
                  : (scope as unknown as IDBValidKey);
              const cursorReq = idx.openKeyCursor(query);
              usedKeyCursor = true;
              cursorReq.onsuccess = () => {
                const cursor = cursorReq.result;
                if (cursor) {
                  if (typeof cursor.primaryKey === 'string' && cursor.primaryKey) {
                    store.delete(cursor.primaryKey);
                  }
                  cursor.continue();
                }
              };
              cursorReq.onerror = () => finish(false);
            }
          }
          if (!usedKeyCursor) {
            const allReq = store.getAll();
            allReq.onsuccess = () => {
              const rows = Array.isArray(allReq.result)
                ? (allReq.result as ChronicleChapter[])
                : [];
              for (const row of rows) {
                if (row?.id && row.clubScope === scope) {
                  store.delete(row.id);
                }
              }
            };
          }
        }
        tx.oncomplete = () => finish(true);
        tx.onerror = () => finish(false);
        tx.onabort = () => finish(false);
      } catch (err) {
        if (isInvalidStateError(err)) {
          settled = true;
          reject(err);
          return;
        }
        finish(false);
      }
    });
  }, false);
  if (ok) {
    publishCrossTabUpdate(
      'chronicleChapters',
      scope ? undefined : { revision: 0, action: 'clear' },
    );
  }
  return ok;
}
