/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Plan 1: IndexedDB Save Cache & Multi-Snapshot Diffing (CA Growth + Youth Intake Radar).
 * Inspired by aitester2025tgl-collab/fm27-explorer (MIT) and mavarobli/FMSuperScout (MIT).
 */
import { MatchLogEntry, PlayerRecord } from '../types/fm27';
import type { CompactDivisionClubSnapshot, FormerPlayerRecord } from '../types/fmSave';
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
  SAVE_LIBRARY_INDEX_STORE,
  SAVE_CACHE_CACHED_AT_INDEX,
  SNAPSHOT_HISTORY_CAPTURED_AT_INDEX,
  CHRONICLE_CHAPTERS_CLUB_INDEX,
  SAVE_LIBRARY_LAST_OPENED_INDEX,
  MAX_CACHED_SAVES,
  MAX_CACHED_BRIEFINGS,
  isBriefingCacheKey,
} from './saveCacheDb';
import {
  openSaveCacheDb,
  isBriefingCacheKey,
  isInvalidStateError,
  isQuotaError,
  onSaveLibraryStoreMutated,
  onSnapshotHistoryStoreMutated,
  putCachedSavePayloadByKey,
  getCachedSavePayloadByKey,
  runIndexedDbWriteWithQuotaRetry,
  runWithSaveCacheDb,
  tryOpenIndexKeyCursor,
  SAVE_CACHE_STORE,
  SNAPSHOT_HISTORY_STORE,
  CHRONICLE_CHAPTERS_STORE,
  SAVE_LIBRARY_INDEX_STORE,
  SNAPSHOT_HISTORY_CAPTURED_AT_INDEX,
  CHRONICLE_CHAPTERS_CLUB_INDEX,
} from './saveCacheDb';

import { resolveIndexedDbFactory } from '../utils/browserStorage';
import { normalizeDecoderVersionTag, WORKER_CACHE_BUSTER } from '../utils/decoderVersion';
import { requestPersistentStorageOnce } from '../utils/persistentStorage';
import { publishCrossTabUpdate, subscribeCrossTabStore } from './crossTabSync';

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
  teamType?: number | null;
  ownerTeamType?: number | null;
  teamName?: string | null;
  teamMaxAge?: number | null;
  onTrial?: boolean;
  onLoan?: boolean;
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
  transferBudgetRemaining?: number | null;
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
  /** R716: bounded visible-only post-exit lookup records for former club players. */
  formerPlayers?: FormerPlayerRecord[];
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
  DepartedFormerPlayerEntry,
  JourneyFindingItem,
  JourneyTimelinePoint,
  PlayerGrowthDelta,
  PlayerValueDelta,
  SnapshotDiffSummary,
  SnapshotKpiDeltas,
} from '../utils/saveJourneyReport';

const CLEAR_SYNC_PAYLOAD = { revision: 0, action: 'clear' } as const;

const cleanKeyPart = (value: string, fallback: string, allowColon = false): string =>
  value
    .trim()
    .toLowerCase()
    .replace(allowColon ? /[^a-z0-9._:-]+/g : /[^a-z0-9._-]+/g, '_') || fallback;

/**
 * Deterministic cache key for a parsed .fm save + in-game date.
 */
export function buildSaveCacheKey(saveName: string, inGameDate: string): string {
  return `${cleanKeyPart(saveName, 'save')}::${cleanKeyPart(inGameDate, 'unknown')}`;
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
  return `fp::${cleanKeyPart(decoderVersion, DECODED_CACHE_SCHEMA_VERSION)}::${cleanKeyPart(
    scope,
    'scope',
  )}::${fastSync ? 'fast' : 'full'}::${cleanKeyPart(fingerprint, 'unknown', true)}`;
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
  transferBudgetRemaining?: number | null;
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
  formerPlayers?: FormerPlayerRecord[];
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
      ...(typeof p.teamType === 'number' ? { teamType: p.teamType } : {}),
      ...(typeof p.ownerTeamType === 'number' ? { ownerTeamType: p.ownerTeamType } : {}),
      ...(p.teamName ? { teamName: p.teamName } : {}),
      ...(typeof p.teamMaxAge === 'number' ? { teamMaxAge: p.teamMaxAge } : {}),
      onTrial: Boolean(p.onTrial),
      ...(p.onLoan ? { onLoan: true } : {}),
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
    ...(typeof params.transferBudgetRemaining === 'number' &&
    Number.isFinite(params.transferBudgetRemaining)
      ? { transferBudgetRemaining: params.transferBudgetRemaining }
      : {}),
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
    ...(Array.isArray(params.formerPlayers) && params.formerPlayers.length > 0
      ? { formerPlayers: params.formerPlayers }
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

async function putCachedPayloadWithPersistence<T>(key: string, payload: T): Promise<boolean> {
  const saved = await putCachedSavePayloadByKey(key, payload);
  if (saved) void requestPersistentStorageOnce();
  return saved;
}

export async function putCachedSavePayload<T>(
  saveName: string,
  inGameDate: string,
  payload: T,
): Promise<boolean> {
  return putCachedPayloadWithPersistence(buildSaveCacheKey(saveName, inGameDate), payload);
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
  if (isPartialDecodedCheckpoint(payload)) return false;
  return putCachedPayloadWithPersistence(
    buildFingerprintSaveCacheKey(fingerprint, scope, fastSync),
    payload,
  );
}

export async function getCachedDecodedSavePayload<T>(
  fingerprint: string,
  scope: string,
  fastSync: boolean,
): Promise<T | null> {
  const cacheKey = buildFingerprintSaveCacheKey(fingerprint, scope, fastSync);
  const cached = await getCachedSavePayloadByKey<T>(cacheKey);
  if (!cached || isPartialDecodedCheckpoint(cached)) return null;
  void touchSaveLibraryEntryOpened(cacheKey);
  return cached;
}

async function writeSaveHistoryPointsWithQuotaRetry(
  db: IDBDatabase,
  points: ReadonlyArray<SaveHistoryPoint>,
): Promise<boolean> {
  return runIndexedDbWriteWithQuotaRetry(
    () => {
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
              .map((item) => ({
                cacheKey: item.cacheKey,
                capturedAt: typeof item.capturedAt === 'string' ? item.capturedAt : '',
              })),
          );
        };
      }

      return tx;
    },
    { saveCacheDb: db },
  );
}

let snapshotHistoryCache: SaveHistoryPoint[] | null = null;
let snapshotHistoryCacheFactory: IDBFactory | null = null;
let snapshotHistoryInFlight: Promise<SaveHistoryPoint[]> | null = null;
let snapshotHistoryGeneration = 0;

/**
 * Invalidates the in-memory `snapshot_history` read cache and any in-flight
 * read promise so the next call re-reads from IndexedDB.
 */
export function invalidateSaveHistoryPointsCache(): void {
  snapshotHistoryCache = null;
  snapshotHistoryInFlight = null;
  snapshotHistoryGeneration += 1;
}

onSnapshotHistoryStoreMutated(invalidateSaveHistoryPointsCache);
onSaveLibraryStoreMutated(() => {
  publishCrossTabUpdate('saveLibrary');
});

function ensureSnapshotHistoryCrossTabInvalidation(): void {
  if (typeof window === 'undefined') return;
  subscribeCrossTabStore('snapshotHistory', invalidateSaveHistoryPointsCache, {
    phase: 'pre-dispatch',
  });
}

function syncSnapshotHistoryCacheFactory(): IDBFactory | null {
  const factory = resolveIndexedDbFactory();
  if (factory !== snapshotHistoryCacheFactory) {
    snapshotHistoryCacheFactory = factory;
    invalidateSaveHistoryPointsCache();
  }
  return factory;
}

const asString = (value: unknown): string => (typeof value === 'string' ? value : '');

function isValidSaveHistoryPoint(item: unknown): item is SaveHistoryPoint {
  return Boolean(
    item &&
    typeof item === 'object' &&
    typeof (item as SaveHistoryPoint).cacheKey === 'string' &&
    typeof (item as SaveHistoryPoint).capturedAt === 'string' &&
    Array.isArray((item as SaveHistoryPoint).players),
  );
}

function matchesClubNameFilter(point: SaveHistoryPoint, clubFilter: string): boolean {
  if (!clubFilter) return true;
  return asString(point.clubName).trim().toLowerCase() === clubFilter;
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
  invalidateSaveHistoryPointsCache();
  const ok = await runWithSaveCacheDb(
    (db) => writeSaveHistoryPointsWithQuotaRetry(db, points),
    false,
  );
  if (ok) {
    invalidateSaveHistoryPointsCache();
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
  ensureSnapshotHistoryCrossTabInvalidation();
  const factory = syncSnapshotHistoryCacheFactory();
  invalidateSaveHistoryPointsCache();
  const generation = snapshotHistoryGeneration;
  let wrote = false;
  let readSucceeded = false;
  const items = await runWithSaveCacheDb(async (db) => {
    wrote = await writeSaveHistoryPointsWithQuotaRetry(db, [point]);
    const listed = await listSaveHistoryPointsFromDb(db);
    readSucceeded = listed !== null;
    return listed ?? [];
  }, []);
  if (wrote) {
    if (
      readSucceeded &&
      generation === snapshotHistoryGeneration &&
      resolveIndexedDbFactory() === factory &&
      factory !== null
    ) {
      snapshotHistoryCache = [...items];
      snapshotHistoryCacheFactory = factory;
    } else {
      invalidateSaveHistoryPointsCache();
    }
    publishCrossTabUpdate('snapshotHistory');
  }
  return [...items];
}

type SaveCacheTxGuard = <Args extends unknown[]>(
  fn: (...args: Args) => void,
) => (...args: Args) => void;

function runSaveCacheTx<T>(
  fallback: T,
  executor: (resolve: (value: T) => void, guard: SaveCacheTxGuard) => void,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const settleResolve = (value: T) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    const handleError = (err: unknown) => {
      if (settled) return;
      settled = true;
      if (isInvalidStateError(err)) {
        reject(err);
        return;
      }
      resolve(fallback);
    };
    const guard: SaveCacheTxGuard =
      (fn) =>
      (...args) => {
        try {
          fn(...args);
        } catch (err) {
          handleError(err);
        }
      };
    try {
      executor(settleResolve, guard);
    } catch (err) {
      handleError(err);
    }
  });
}

async function listSaveHistoryPointsFromDb(db: IDBDatabase): Promise<SaveHistoryPoint[] | null> {
  return runSaveCacheTx<SaveHistoryPoint[] | null>(null, (resolve, guard) => {
    const tx = db.transaction(SNAPSHOT_HISTORY_STORE, 'readonly');
    const req = tx.objectStore(SNAPSHOT_HISTORY_STORE).getAll();
    req.onsuccess = guard(() => {
      const items = ((req.result as SaveHistoryPoint[]) || []).filter(isValidSaveHistoryPoint);
      items.sort((a, b) => asString(b.capturedAt).localeCompare(asString(a.capturedAt)));
      resolve(items);
    });
    req.onerror = tx.onabort = () => resolve(null);
  });
}

async function listLatestSaveHistoryPointsFromDb(
  db: IDBDatabase,
  limit: number,
  clubFilter: string,
): Promise<SaveHistoryPoint[] | null> {
  return runSaveCacheTx<SaveHistoryPoint[] | null>(null, (resolve, guard) => {
    const tx = db.transaction(SNAPSHOT_HISTORY_STORE, 'readonly');
    const store = tx.objectStore(SNAPSHOT_HISTORY_STORE);
    let idx: IDBIndex | null = null;
    try {
      if (
        typeof store.index === 'function' &&
        (!store.indexNames || store.indexNames.contains(SNAPSHOT_HISTORY_CAPTURED_AT_INDEX))
      ) {
        idx = store.index(SNAPSHOT_HISTORY_CAPTURED_AT_INDEX);
      }
    } catch {
      idx = null;
    }
    if (!idx || typeof idx.openCursor !== 'function') {
      resolve(null);
      return;
    }
    const collected: SaveHistoryPoint[] = [];
    const req = idx.openCursor(null, 'prev');
    req.onsuccess = guard(() => {
      const cursor = req.result;
      if (!cursor) {
        resolve(collected);
        return;
      }
      const value = cursor.value;
      if (isValidSaveHistoryPoint(value) && matchesClubNameFilter(value, clubFilter)) {
        collected.push(value);
        if (collected.length >= limit) {
          resolve(collected);
          return;
        }
      }
      cursor.continue();
    });
    req.onerror = tx.onabort = () => resolve(null);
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
 * Shares an in-memory cache and coalesces concurrent IndexedDB reads.
 */
export async function listSaveHistoryPoints(): Promise<SaveHistoryPoint[]> {
  ensureSnapshotHistoryCrossTabInvalidation();
  const factory = syncSnapshotHistoryCacheFactory();
  if (snapshotHistoryCache !== null) {
    return [...snapshotHistoryCache];
  }
  if (snapshotHistoryInFlight !== null) {
    return snapshotHistoryInFlight.then((items) => [...items]);
  }
  let generation = snapshotHistoryGeneration;
  const inFlight = runWithSaveCacheDb(
    (db) => {
      generation = snapshotHistoryGeneration;
      return listSaveHistoryPointsFromDb(db);
    },
    null as SaveHistoryPoint[] | null,
  ).then((listed) => {
    if (snapshotHistoryInFlight === inFlight) {
      snapshotHistoryInFlight = null;
    }
    const items = listed ?? [];
    if (
      listed !== null &&
      generation === snapshotHistoryGeneration &&
      resolveIndexedDbFactory() === factory &&
      factory !== null
    ) {
      snapshotHistoryCache = [...items];
      snapshotHistoryCacheFactory = factory;
    }
    return items;
  });
  snapshotHistoryInFlight = inFlight;
  const items = await inFlight;
  return [...items];
}

/**
 * Lists up to `limit` newest cached SaveHistoryPoint snapshots (optionally
 * filtered to `clubName`), reading from the warm in-memory cache when populated
 * or walking the `by_captured_at` index in reverse without a full-store `getAll()`.
 */
export async function listLatestSaveHistoryPoints(
  limit: number,
  clubName?: string,
): Promise<SaveHistoryPoint[]> {
  const normalizedLimit = Math.max(0, Math.floor(limit));
  if (normalizedLimit === 0) return [];
  const clubFilter = typeof clubName === 'string' ? clubName.trim().toLowerCase() : '';
  ensureSnapshotHistoryCrossTabInvalidation();
  syncSnapshotHistoryCacheFactory();
  if (snapshotHistoryCache !== null) {
    const matched = clubFilter
      ? snapshotHistoryCache.filter((item) => matchesClubNameFilter(item, clubFilter))
      : snapshotHistoryCache;
    return matched.slice(0, normalizedLimit);
  }
  const cursorResult = await runWithSaveCacheDb(
    (db) => listLatestSaveHistoryPointsFromDb(db, normalizedLimit, clubFilter),
    null as SaveHistoryPoint[] | null,
  );
  if (cursorResult !== null) {
    return [...cursorResult];
  }
  const all = await listSaveHistoryPoints();
  const matched = clubFilter ? all.filter((item) => matchesClubNameFilter(item, clubFilter)) : all;
  return matched.slice(0, normalizedLimit);
}

/**
 * R716: Collects unique positive player UIDs seen across cached SaveHistoryPoint
 * snapshots (optionally filtered to `clubName`), bounded to `limit` (default 150)
 * so the decoder can perform a bounded post-exit lookup for departed players.
 */
export async function collectHistoricalClubPlayerUids(
  clubName?: string,
  limit = 150,
): Promise<number[]> {
  const maxUids = Math.max(0, Math.floor(limit));
  if (maxUids === 0) return [];
  const clubFilter = typeof clubName === 'string' ? clubName.trim().toLowerCase() : '';
  const snapshots = await listSaveHistoryPoints();
  const seen = new Set<number>();
  const ordered: number[] = [];
  for (const snap of snapshots) {
    if (clubFilter && !matchesClubNameFilter(snap, clubFilter)) {
      continue;
    }
    for (const player of snap.players || []) {
      if (player.onTrial) continue;
      if (typeof player.uid !== 'number' || !Number.isFinite(player.uid) || player.uid <= 0) {
        continue;
      }
      const cleanUid = Math.round(player.uid);
      if (seen.has(cleanUid)) continue;
      seen.add(cleanUid);
      ordered.push(cleanUid);
      if (ordered.length >= maxUids) {
        return ordered;
      }
    }
  }
  return ordered;
}

function runBoolWriteTx(
  db: IDBDatabase,
  storeNames: string | string[],
  write: (tx: IDBTransaction, resolve: (value: boolean) => void, guard: SaveCacheTxGuard) => void,
): Promise<boolean> {
  return runSaveCacheTx(false, (resolve, guard) => {
    const tx = db.transaction(storeNames, 'readwrite');
    write(tx, resolve, guard);
    tx.oncomplete = () => resolve(true);
    tx.onerror = tx.onabort = () => resolve(false);
  });
}

const asCount = (value: unknown): number => (typeof value === 'number' ? value : 0);

/**
 * Deletes a single cached SaveHistoryPoint snapshot by cacheKey.
 */
export async function deleteSaveHistoryPoint(cacheKey: string): Promise<boolean> {
  invalidateSaveHistoryPointsCache();
  const ok = await runWithSaveCacheDb(
    (db) =>
      runBoolWriteTx(db, SNAPSHOT_HISTORY_STORE, (tx) => {
        tx.objectStore(SNAPSHOT_HISTORY_STORE).delete(cacheKey);
      }),
    false,
  );
  if (ok) {
    invalidateSaveHistoryPointsCache();
    publishCrossTabUpdate('snapshotHistory');
  }
  return ok;
}

/**
 * Clears all stored SaveHistoryPoint snapshots from IndexedDB so the user can test fresh.
 */
export async function clearSaveHistoryPoints(): Promise<boolean> {
  invalidateSaveHistoryPointsCache();
  const ok = await runWithSaveCacheDb(
    (db) =>
      runBoolWriteTx(db, SNAPSHOT_HISTORY_STORE, (tx) => {
        tx.objectStore(SNAPSHOT_HISTORY_STORE).clear();
      }),
    false,
  );
  if (ok) {
    invalidateSaveHistoryPointsCache();
    publishCrossTabUpdate('snapshotHistory', CLEAR_SYNC_PAYLOAD);
  }
  return ok;
}

/**
 * Clears cached decoded save payloads (including cached AI Journey Briefings),
 * all stored SaveHistoryPoint snapshots, and all Save Chronicle chapters from
 * IndexedDB in a single readwrite transaction.
 */
export async function clearAllSaveCache(): Promise<boolean> {
  invalidateSaveHistoryPointsCache();
  if (!resolveIndexedDbFactory()) return true;
  let clearedChronicle = false;
  let clearedLibrary = false;
  const ok = await runWithSaveCacheDb((db) => {
    const includeChronicle = hasChronicleStore(db);
    const includeLibrary = hasSaveLibraryStore(db);
    const storeNames: string[] = [SAVE_CACHE_STORE, SNAPSHOT_HISTORY_STORE];
    if (includeChronicle) storeNames.push(CHRONICLE_CHAPTERS_STORE);
    if (includeLibrary) storeNames.push(SAVE_LIBRARY_INDEX_STORE);
    clearedChronicle = includeChronicle;
    clearedLibrary = includeLibrary;
    return runBoolWriteTx(db, storeNames, (tx) => {
      for (const name of storeNames) tx.objectStore(name).clear();
    });
  }, false);
  if (ok) {
    invalidateSaveHistoryPointsCache();
    publishCrossTabUpdate('snapshotHistory', CLEAR_SYNC_PAYLOAD);
    if (clearedChronicle) publishCrossTabUpdate('chronicleChapters', CLEAR_SYNC_PAYLOAD);
    if (clearedLibrary) publishCrossTabUpdate('saveLibrary', CLEAR_SYNC_PAYLOAD);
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
      runSaveCacheTx(empty, (resolve, guard) => {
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

        historyCountReq.onsuccess = guard(() => {
          saveHistoryCount = asCount(historyCountReq.result);
        });
        if (chronicleCountReq) {
          chronicleCountReq.onsuccess = guard(() => {
            chronicleChaptersCount = asCount(chronicleCountReq.result);
          });
        }

        tx.oncomplete = () => resolve({ saveHistoryCount, chronicleChaptersCount });
        tx.onerror = tx.onabort = () => resolve(empty);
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
      runSaveCacheTx(empty, (resolve, guard) => {
        const tx = db.transaction([SAVE_CACHE_STORE, SNAPSHOT_HISTORY_STORE], 'readonly');
        const keysReq = tx.objectStore(SAVE_CACHE_STORE).getAllKeys();
        const snapCountReq = tx.objectStore(SNAPSHOT_HISTORY_STORE).count();
        let cachedSavesCount = 0;
        let cachedBriefingsCount = 0;
        let snapshotPointsCount = 0;

        keysReq.onsuccess = guard(() => {
          const keys = Array.isArray(keysReq.result) ? keysReq.result : [];
          for (const rawKey of keys) {
            const key = String(rawKey || '');
            if (
              isBriefingCacheKey(key) ||
              key.startsWith('journey_brief::') ||
              key.startsWith('journey_brief_')
            ) {
              cachedBriefingsCount += 1;
            } else if (key.length > 0) {
              cachedSavesCount += 1;
            }
          }
        });

        snapCountReq.onsuccess = guard(() => {
          snapshotPointsCount = asCount(snapCountReq.result);
        });

        tx.oncomplete = () =>
          resolve({
            cachedSavesCount,
            cachedBriefingsCount,
            snapshotPointsCount,
            indexedDbAvailable: true,
          });
        tx.onerror = tx.onabort = () => resolve({ ...empty, indexedDbAvailable: true });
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

function isValidChronicleChapter(value: unknown): value is ChronicleChapter {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const row = value as Partial<ChronicleChapter>;
  return (
    typeof row.id === 'string' &&
    row.id.trim().length > 0 &&
    typeof row.clubScope === 'string' &&
    row.clubScope.trim().length > 0
  );
}

const asSortOrder = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : 0;

function sortChronicleChapters(chapters: ChronicleChapter[]): ChronicleChapter[] {
  return [...chapters].sort(
    (a, b) =>
      asSortOrder(a.sortOrder) - asSortOrder(b.sortOrder) ||
      asString(a.createdAt).localeCompare(asString(b.createdAt)),
  );
}

function normalizeChronicleChapter(chapter: ChronicleChapter): ChronicleChapter {
  return {
    ...chapter,
    clubScope: normalizeChronicleClubScope(chapter.clubScope),
    updatedAt: chapter.updatedAt || new Date().toISOString(),
  };
}

function hasChronicleStore(db: IDBDatabase): boolean {
  try {
    return db.objectStoreNames.contains(CHRONICLE_CHAPTERS_STORE);
  } catch {
    return false;
  }
}

function getChronicleClubIndex(store: IDBObjectStore): IDBIndex | null {
  return store.indexNames &&
    typeof store.indexNames.contains === 'function' &&
    store.indexNames.contains(CHRONICLE_CHAPTERS_CLUB_INDEX) &&
    typeof store.index === 'function'
    ? store.index(CHRONICLE_CHAPTERS_CLUB_INDEX)
    : null;
}

function openChronicleReadReq(store: IDBObjectStore, scope: string): IDBRequest {
  const idx = getChronicleClubIndex(store);
  return idx && typeof idx.getAll === 'function' ? idx.getAll(scope) : store.getAll();
}

export async function listChronicleChapters(clubName: string): Promise<ChronicleChapter[]> {
  const scope = normalizeChronicleClubScope(clubName);
  return runWithSaveCacheDb((db) => {
    if (!hasChronicleStore(db)) return Promise.resolve([]);
    return runSaveCacheTx<ChronicleChapter[]>([], (resolve, guard) => {
      const tx = db.transaction(CHRONICLE_CHAPTERS_STORE, 'readonly');
      const req = openChronicleReadReq(tx.objectStore(CHRONICLE_CHAPTERS_STORE), scope);
      req.onsuccess = guard(() => {
        const rows = Array.isArray(req.result) ? req.result : [];
        resolve(
          sortChronicleChapters(
            rows.filter(
              (row): row is ChronicleChapter =>
                isValidChronicleChapter(row) && row.clubScope === scope,
            ),
          ),
        );
      });
      req.onerror = tx.onabort = () => resolve([]);
    });
  }, []);
}

export async function putChronicleChapter(chapter: ChronicleChapter): Promise<boolean> {
  const normalized = normalizeChronicleChapter(chapter);
  const ok = await runWithSaveCacheDb(async (db) => {
    if (!hasChronicleStore(db)) return false;
    return runIndexedDbWriteWithQuotaRetry(
      () => {
        const tx = db.transaction(CHRONICLE_CHAPTERS_STORE, 'readwrite');
        tx.objectStore(CHRONICLE_CHAPTERS_STORE).put(normalized, normalized.id);
        return tx;
      },
      { saveCacheDb: db },
    );
  }, false);
  if (ok) publishCrossTabUpdate('chronicleChapters');
  return ok;
}

export async function saveChronicleChaptersOrder(
  clubName: string,
  orderedIds: ReadonlyArray<string>,
): Promise<boolean> {
  const scope = normalizeChronicleClubScope(clubName);
  const orderMap = new Map(orderedIds.map((id, index) => [id, index] as const));

  let committed = false;
  const ok = await runWithSaveCacheDb(async (db) => {
    if (!hasChronicleStore(db)) return false;
    const saved = await runIndexedDbWriteWithQuotaRetry(
      (finish) => {
        const tx = db.transaction(CHRONICLE_CHAPTERS_STORE, 'readwrite');
        const store = tx.objectStore(CHRONICLE_CHAPTERS_STORE);
        const readReq = openChronicleReadReq(store, scope);

        readReq.onsuccess = () => {
          try {
            const rows = Array.isArray(readReq.result) ? readReq.result : [];
            const existing = sortChronicleChapters(
              rows.filter(
                (row): row is ChronicleChapter =>
                  isValidChronicleChapter(row) && row.clubScope === scope,
              ),
            );
            if (existing.length === 0) return;
            const nowIso = new Date().toISOString();
            existing.forEach((chapter, index) => {
              store.put(
                {
                  ...chapter,
                  sortOrder: orderMap.get(chapter.id) ?? existing.length + index,
                  updatedAt: nowIso,
                },
                chapter.id,
              );
            });
          } catch (err) {
            finish(false, isQuotaError(err));
          }
        };
        readReq.onerror = () => finish(false, isQuotaError(readReq.error ?? tx.error));
        return tx;
      },
      { saveCacheDb: db },
    );
    if (saved) committed = true;
    return saved;
  }, false);
  if (ok && committed) publishCrossTabUpdate('chronicleChapters');
  return ok;
}

export async function deleteChronicleChapter(id: string): Promise<boolean> {
  const ok = await runWithSaveCacheDb((db) => {
    if (!hasChronicleStore(db)) return Promise.resolve(false);
    return runBoolWriteTx(db, CHRONICLE_CHAPTERS_STORE, (tx) => {
      tx.objectStore(CHRONICLE_CHAPTERS_STORE).delete(id);
    });
  }, false);
  if (ok) publishCrossTabUpdate('chronicleChapters');
  return ok;
}

function sortAllChronicleChapters(chapters: ChronicleChapter[]): ChronicleChapter[] {
  return [...chapters].sort(
    (a, b) =>
      asString(a.clubScope).localeCompare(asString(b.clubScope)) ||
      asSortOrder(a.sortOrder) - asSortOrder(b.sortOrder) ||
      asString(a.createdAt).localeCompare(asString(b.createdAt)),
  );
}

async function listAllChronicleChaptersFromDb(db: IDBDatabase): Promise<ChronicleChapter[]> {
  if (!hasChronicleStore(db)) return [];
  return runSaveCacheTx<ChronicleChapter[]>([], (resolve, guard) => {
    const tx = db.transaction(CHRONICLE_CHAPTERS_STORE, 'readonly');
    const req = tx.objectStore(CHRONICLE_CHAPTERS_STORE).getAll();
    req.onsuccess = guard(() => {
      const rows = Array.isArray(req.result) ? req.result : [];
      resolve(sortAllChronicleChapters(rows.filter(isValidChronicleChapter)));
    });
    req.onerror = tx.onabort = () => resolve([]);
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
  invalidateSaveHistoryPointsCache();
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
    const capped =
      points.length > MAX_SNAPSHOT_POINTS
        ? [...points]
            .sort((a, b) => (b.capturedAt || '').localeCompare(a.capturedAt || ''))
            .slice(0, MAX_SNAPSHOT_POINTS)
        : points;
    const saved = await runIndexedDbWriteWithQuotaRetry(
      () => {
        const storeNames = chronicleStoreAvailable
          ? [SNAPSHOT_HISTORY_STORE, CHRONICLE_CHAPTERS_STORE]
          : [SNAPSHOT_HISTORY_STORE];
        const tx = db.transaction(storeNames, 'readwrite');
        const historyStore = tx.objectStore(SNAPSHOT_HISTORY_STORE);
        historyStore.clear();
        for (const point of capped) {
          historyStore.put(point, point.cacheKey);
        }
        if (chronicleStoreAvailable) {
          const chronicleStore = tx.objectStore(CHRONICLE_CHAPTERS_STORE);
          chronicleStore.clear();
          for (const chapter of chapters) {
            const normalized = normalizeChronicleChapter(chapter);
            chronicleStore.put(normalized, normalized.id);
          }
        }
        return tx;
      },
      { saveCacheDb: db },
    );
    if (saved) {
      chronicleStoreReplaced = chronicleStoreAvailable;
    }
    return saved;
  }, false);
  if (ok) {
    invalidateSaveHistoryPointsCache();
  }
  if (ok && !options?.silentCrossTab) {
    publishCrossTabUpdate('snapshotHistory', points.length === 0 ? CLEAR_SYNC_PAYLOAD : undefined);
    if (chronicleStoreReplaced) {
      publishCrossTabUpdate(
        'chronicleChapters',
        chapters.length === 0 ? CLEAR_SYNC_PAYLOAD : undefined,
      );
    }
  }
  return ok;
}

export async function clearChronicleChapters(clubName?: string): Promise<boolean> {
  const scope = clubName ? normalizeChronicleClubScope(clubName) : null;
  const ok = await runWithSaveCacheDb((db) => {
    if (!hasChronicleStore(db)) return Promise.resolve(false);
    return runBoolWriteTx(db, CHRONICLE_CHAPTERS_STORE, (tx, resolve) => {
      const store = tx.objectStore(CHRONICLE_CHAPTERS_STORE);
      if (!scope) {
        store.clear();
        return;
      }
      const idx = getChronicleClubIndex(store);
      if (idx && typeof idx.openKeyCursor === 'function') {
        const query =
          typeof IDBKeyRange !== 'undefined' && typeof IDBKeyRange.only === 'function'
            ? IDBKeyRange.only(scope)
            : (scope as unknown as IDBValidKey);
        const cursorReq = idx.openKeyCursor(query);
        cursorReq.onsuccess = () => {
          const cursor = cursorReq.result;
          if (cursor) {
            if (typeof cursor.primaryKey === 'string' && cursor.primaryKey) {
              store.delete(cursor.primaryKey);
            }
            cursor.continue();
          }
        };
        cursorReq.onerror = () => resolve(false);
      } else {
        const allReq = store.getAll();
        allReq.onsuccess = () => {
          const rows = Array.isArray(allReq.result) ? (allReq.result as ChronicleChapter[]) : [];
          for (const row of rows) {
            if (row?.id && row.clubScope === scope) store.delete(row.id);
          }
        };
      }
    });
  }, false);
  if (ok) publishCrossTabUpdate('chronicleChapters', scope ? undefined : CLEAR_SYNC_PAYLOAD);
  return ok;
}

/**
 * Lightweight metadata index record for the Save Library drawer (R604).
 * Stored separately from heavy decoded save payloads in `parsed_saves` so
 * listing saved careers stays mobile-safe and carries zero raw CA/PA values.
 */
export interface SaveLibraryEntry {
  id: string;
  cacheKey: string;
  clubName: string;
  divisionName: string | null;
  inGameDate: string;
  saveFileName: string;
  fileSizeBytes: number;
  syncMode: 'fast' | 'full';
  lastOpenedAt: string;
  cachedAt: string;
}

function hasSaveLibraryStore(db: IDBDatabase): boolean {
  try {
    return db.objectStoreNames.contains(SAVE_LIBRARY_INDEX_STORE);
  } catch {
    return false;
  }
}

function normalizeSaveLibraryEntry(entry: SaveLibraryEntry): SaveLibraryEntry {
  const nowIso = new Date().toISOString();
  const cacheKey = typeof entry.cacheKey === 'string' ? entry.cacheKey.trim() : '';
  const rawId = typeof entry.id === 'string' ? entry.id.trim() : '';
  const rawClubName = typeof entry.clubName === 'string' ? entry.clubName.trim() : '';
  const rawSaveFileName = typeof entry.saveFileName === 'string' ? entry.saveFileName.trim() : '';
  const rawLastOpenedAt = typeof entry.lastOpenedAt === 'string' ? entry.lastOpenedAt.trim() : '';
  const rawCachedAt = typeof entry.cachedAt === 'string' ? entry.cachedAt.trim() : '';
  const normalizedDivision =
    typeof entry.divisionName === 'string' && entry.divisionName.trim().length > 0
      ? entry.divisionName.trim()
      : null;
  return {
    id: rawId || cacheKey,
    cacheKey,
    clubName: rawClubName || 'Managed Club',
    divisionName: normalizedDivision,
    inGameDate: typeof entry.inGameDate === 'string' ? entry.inGameDate.trim() : '',
    saveFileName: rawSaveFileName || 'save.fm',
    fileSizeBytes:
      typeof entry.fileSizeBytes === 'number' &&
      Number.isFinite(entry.fileSizeBytes) &&
      entry.fileSizeBytes >= 0
        ? Math.round(entry.fileSizeBytes)
        : 0,
    syncMode: entry.syncMode === 'fast' ? 'fast' : 'full',
    lastOpenedAt: rawLastOpenedAt || nowIso,
    cachedAt: rawCachedAt || nowIso,
  };
}

function isValidSaveLibraryEntry(value: unknown): value is SaveLibraryEntry {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const row = value as Partial<SaveLibraryEntry>;
  return (
    typeof row.cacheKey === 'string' &&
    row.cacheKey.trim().length > 0 &&
    typeof row.clubName === 'string' &&
    row.clubName.trim().length > 0
  );
}

function sortSaveLibraryEntries(entries: SaveLibraryEntry[]): SaveLibraryEntry[] {
  return [...entries].sort(
    (a, b) =>
      asString(b.lastOpenedAt).localeCompare(asString(a.lastOpenedAt)) ||
      asString(b.cachedAt).localeCompare(asString(a.cachedAt)) ||
      asString(a.clubName).localeCompare(asString(b.clubName)),
  );
}

/**
 * Records or updates a lightweight Save Library metadata entry in
 * `save_library_index` keyed by `entry.cacheKey`.
 */
export async function putSaveLibraryEntry(entry: SaveLibraryEntry): Promise<boolean> {
  const normalized = normalizeSaveLibraryEntry(entry);
  if (!normalized.cacheKey) return false;
  const ok = await runWithSaveCacheDb(async (db) => {
    if (!hasSaveLibraryStore(db)) return false;
    return runIndexedDbWriteWithQuotaRetry(
      () => {
        const tx = db.transaction(SAVE_LIBRARY_INDEX_STORE, 'readwrite');
        tx.objectStore(SAVE_LIBRARY_INDEX_STORE).put(normalized, normalized.cacheKey);
        return tx;
      },
      { saveCacheDb: db, excludeKey: normalized.cacheKey },
    );
  }, false);
  if (ok) {
    publishCrossTabUpdate('saveLibrary');
  }
  return ok;
}

/**
 * Updates `lastOpenedAt` on an existing Save Library index entry without
 * reading or deserializing full decoded save payloads.
 */
export async function touchSaveLibraryEntryOpened(
  cacheKey: string,
  lastOpenedAt: string = new Date().toISOString(),
): Promise<boolean> {
  const normalizedKey = cacheKey.trim();
  if (!normalizedKey) return false;
  let updated = false;
  const ok = await runWithSaveCacheDb((db) => {
    updated = false;
    if (!hasSaveLibraryStore(db)) return Promise.resolve(false);
    return runBoolWriteTx(db, SAVE_LIBRARY_INDEX_STORE, (tx, _resolve, guard) => {
      const store = tx.objectStore(SAVE_LIBRARY_INDEX_STORE);
      const getReq = store.get(normalizedKey);
      getReq.onsuccess = guard(() => {
        if (isValidSaveLibraryEntry(getReq.result)) {
          store.put(
            {
              ...normalizeSaveLibraryEntry(getReq.result),
              lastOpenedAt,
            },
            normalizedKey,
          );
          updated = true;
        }
      });
    });
  }, false);
  if (ok && updated) {
    publishCrossTabUpdate('saveLibrary');
  }
  return ok;
}

/**
 * Lists all saved career metadata entries from `save_library_index` sorted
 * most-recently-opened first. Never reads full payloads from `parsed_saves`.
 */
export async function listSaveLibraryEntries(): Promise<SaveLibraryEntry[]> {
  return runWithSaveCacheDb((db) => {
    if (!hasSaveLibraryStore(db)) return Promise.resolve([]);
    return runSaveCacheTx<SaveLibraryEntry[]>([], (resolve, guard) => {
      const tx = db.transaction(SAVE_LIBRARY_INDEX_STORE, 'readonly');
      const req = tx.objectStore(SAVE_LIBRARY_INDEX_STORE).getAll();
      req.onsuccess = guard(() => {
        const rawRows = Array.isArray(req.result) ? req.result : [];
        const valid = rawRows
          .filter(isValidSaveLibraryEntry)
          .map((row) => normalizeSaveLibraryEntry(row));
        resolve(sortSaveLibraryEntries(valid));
      });
      req.onerror = tx.onabort = () => resolve([]);
    });
  }, []);
}

/**
 * Loads a cached decoded save payload by its exact `cacheKey` from
 * `parsed_saves` and updates `lastOpenedAt` in `save_library_index`.
 */
export async function loadCachedSaveByKey<T>(cacheKey: string): Promise<T | null> {
  const normalizedKey = cacheKey.trim();
  if (!normalizedKey) return null;
  const payload = await getCachedSavePayloadByKey<T>(normalizedKey);
  if (!payload || isPartialDecodedCheckpoint(payload)) {
    return null;
  }
  void touchSaveLibraryEntryOpened(normalizedKey);
  return payload;
}

/**
 * Deletes a single saved career from both `save_library_index` and
 * `parsed_saves` in one atomic transaction without affecting any other
 * cached careers or triggering `clearAllSaveCache`.
 */
export async function deleteSaveLibraryEntry(cacheKey: string): Promise<boolean> {
  const normalizedKey = cacheKey.trim();
  if (!normalizedKey) return false;
  const ok = await runWithSaveCacheDb((db) => {
    const storeNames = hasSaveLibraryStore(db)
      ? [SAVE_CACHE_STORE, SAVE_LIBRARY_INDEX_STORE]
      : [SAVE_CACHE_STORE];
    return runBoolWriteTx(db, storeNames, (tx) => {
      tx.objectStore(SAVE_CACHE_STORE).delete(normalizedKey);
      if (storeNames.includes(SAVE_LIBRARY_INDEX_STORE)) {
        tx.objectStore(SAVE_LIBRARY_INDEX_STORE).delete(normalizedKey);
      }
    });
  }, false);
  if (ok) {
    publishCrossTabUpdate('saveLibrary');
  }
  return ok;
}
