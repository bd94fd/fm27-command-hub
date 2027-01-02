/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  CustomSetPieceRoutinesByCategory,
  MatchLogEntry,
  PlayerRecord,
  RecruitmentCase,
  SetPieceAssignment,
  SetPieceCategoryKey,
  SetPieceFrequencyWeight,
  SetPieceRoutine,
  SetPieceThrowInStyle,
  SetPieceThrowInThirdStyles,
  ShortlistRecord,
  StaffRecord,
} from '../types/fm27';
import { RecruitmentTarget } from '../types/fmSave';
import type {
  DecodedFmSaveMatch,
  DecodedFmSavePlayer,
  HydratedSaveState,
} from '../utils/fmSaveHydrator';

import type { FormationPresetKey } from '../utils/formationPresetKeys';
import type { WeeklyTrainingDay, WeeklyTrainingSlot } from '../utils/trainingPlanner';
import {
  isDemoSessionStorageActive,
  isMemoryStorage,
  isQuotaExceededError,
  resolveBrowserStorage,
  resolveIndexedDbFactory,
  resolvePersistentBrowserStorage,
  writeJsonStorage,
  type ReadonlyStorage,
  type StorageLike,
  type StorageWriteResult,
} from '../utils/browserStorage';
import {
  createIndexedDbConnectionManager,
  getIdbTransactionError,
  isInvalidStateError,
} from './indexedDbConnection';
import {
  COMPANION_STORE_KEYS,
  CORE_RESET_STORAGE_KEYS,
  CROSS_TAB_IDB_BEACON_KEYS,
  CROSS_TAB_IDB_BEACON_STORAGE_KEYS,
  FM27_HYDRATED_SAVE_KEY,
  FM27_IMPORTED_SCOUTING_TARGETS_KEY,
  FM27_STORAGE_KEY,
  FM27_STORAGE_META_KEY,
  FM27_TRACKED_TARGETS_KEY,
  SAVE_CACHE_DB_NAME,
  type CompanionStoreKeyId,
} from './storageKeyRegistry';

function notifyCrossTab(
  storeId: 'campaign' | 'trackedTargets' | CompanionStoreKeyId,
  options?: { revision?: number; syncedAt?: string; action?: 'update' | 'clear' },
): Promise<void> {
  return import('./crossTabSync')
    .then(({ publishCrossTabUpdate }) => {
      publishCrossTabUpdate(storeId, options);
    })
    .catch(() => {
      // Non-fatal if cross-tab coordinator chunk fails to load
    });
}

export {
  CORE_RESET_STORAGE_KEYS,
  CROSS_TAB_IDB_BEACON_STORAGE_KEYS,
  FM27_HYDRATED_SAVE_KEY,
  FM27_IMPORTED_SCOUTING_TARGETS_KEY,
  FM27_STORAGE_KEY,
  FM27_STORAGE_META_KEY,
  FM27_TRACKED_TARGETS_KEY,
  SAVE_CACHE_DB_NAME,
};

export interface ClearCoreLocalStorageFallbackOptions {
  isDemoMode?: boolean;
}

export interface ClearSaveCacheDatabaseFallbackOptions extends ClearCoreLocalStorageFallbackOptions {
  timeoutMs?: number;
}

const OFFLINE_SAVE_CACHE_DELETE_TIMEOUT_MS = 1_500;

/** Zero-import synchronous fallback sweep for offline reset / error-boundary recovery. */
export function clearCoreLocalStorageFallback(
  keysOrOptions?: readonly string[] | ClearCoreLocalStorageFallbackOptions,
  options?: ClearCoreLocalStorageFallbackOptions,
): boolean {
  const isList = Array.isArray(keysOrOptions);
  const resolvedOptions = isList
    ? options
    : (keysOrOptions as ClearCoreLocalStorageFallbackOptions | undefined);
  if (resolvedOptions?.isDemoMode || isDemoSessionStorageActive()) {
    return true;
  }
  const storage = resolvePersistentBrowserStorage();
  if (!storage) return true;
  let allCleared = true;
  for (const key of isList ? (keysOrOptions as readonly string[]) : CORE_RESET_STORAGE_KEYS) {
    try {
      storage.removeItem(key);
    } catch {
      allCleared = false;
    }
  }
  return allCleared;
}

/**
 * Minimal static offline fallback that deletes the save-cache IndexedDB
 * database (`fm27_command_hub_save_cache_v1`) with a bounded blocked/error
 * timeout without statically importing `saveCache.ts` or `saveCacheDb.ts`.
 */
export async function clearSaveCacheDatabaseFallback(
  options?: ClearSaveCacheDatabaseFallbackOptions,
): Promise<boolean> {
  if (options?.isDemoMode || isDemoSessionStorageActive()) {
    return true;
  }
  const idb = resolveIndexedDbFactory();
  if (!idb || typeof idb.deleteDatabase !== 'function') {
    return true;
  }
  const timeoutMs =
    typeof options?.timeoutMs === 'number' && options.timeoutMs > 0
      ? options.timeoutMs
      : OFFLINE_SAVE_CACHE_DELETE_TIMEOUT_MS;
  return new Promise<boolean>((resolve) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      if (timer !== null) {
        globalThis.clearTimeout(timer);
        timer = null;
      }
      resolve(ok);
    };
    try {
      const req = idb.deleteDatabase(SAVE_CACHE_DB_NAME);
      timer = globalThis.setTimeout(() => finish(false), timeoutMs);
      req.onsuccess = () => finish(true);
      req.onerror = () => finish(false);
      req.onblocked = () => {
        // Bounded timer prevents blocked connections from hanging offline reload.
      };
    } catch {
      finish(false);
    }
  });
}

/**
 * Minimal static offline fallback that writes cross-tab clear beacons for
 * IndexedDB save-cache stores (`CROSS_TAB_IDB_BEACON_KEYS`) and removes the
 * temporary beacon keys afterward without statically importing `crossTabSync.ts`.
 */
export function broadcastOfflineClearBeaconsFallback(
  options?: ClearCoreLocalStorageFallbackOptions,
): boolean {
  if (options?.isDemoMode || isDemoSessionStorageActive()) {
    return true;
  }
  const storage = resolvePersistentBrowserStorage();
  if (!storage) return true;
  const sourceTabId = `offline-clear-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const syncedAt = new Date().toISOString();
  let allSucceeded = true;
  for (const [storeId, beaconKey] of Object.entries(CROSS_TAB_IDB_BEACON_KEYS)) {
    const payload = JSON.stringify({
      storeId,
      revision: 0,
      sourceTabId,
      syncedAt,
      action: 'clear',
    });
    try {
      storage.setItem(beaconKey, payload);
    } catch {
      allSucceeded = false;
    }
    try {
      storage.removeItem(beaconKey);
    } catch {
      allSucceeded = false;
    }
  }
  return allSucceeded;
}

/**
 * Composed static offline fallback that deletes `fm27_command_hub_save_cache_v1`
 * and broadcasts cross-tab clear beacons for `CROSS_TAB_IDB_BEACON_KEYS`.
 */
export async function clearOfflineSaveCacheAndBroadcastFallback(
  options?: ClearSaveCacheDatabaseFallbackOptions,
): Promise<boolean> {
  if (options?.isDemoMode || isDemoSessionStorageActive()) {
    return true;
  }
  const saveCacheCleared = await clearSaveCacheDatabaseFallback(options);
  broadcastOfflineClearBeaconsFallback(options);
  return saveCacheCleared;
}

export const CURRENT_SCHEMA_VERSION = 3;

export interface PersistedCustomSlot {
  slotId: string;
  playerId?: string | null;
  ipRole: string;
  oopRole: string;
}

export type PersistedCustomSlotsByShape = Partial<
  Record<FormationPresetKey, PersistedCustomSlot[]>
>;

export interface PresetTeamInstructions {
  inPossession: string[];
  inTransition: string[];
  outOfPossession: string[];
}

export interface CustomTacticPreset {
  id: string;
  name: string;
  shape: FormationPresetKey;
  slots: PersistedCustomSlot[];
  mentality?: string;
  teamInstructions?: PresetTeamInstructions;
}

export const MAX_CUSTOM_TACTIC_PRESETS = 8;

export const DEFAULT_TACTIC_PRESET_SPECS: ReadonlyArray<{ id: string; name: string }> = [
  { id: 'home', name: 'Home' },
  { id: 'away', name: 'Away' },
  { id: 'hold-lead', name: 'Hold Lead' },
];

export function createDefaultTacticPresets(
  shape: FormationPresetKey = '4-3-3 DM Wide',
  activeSlots: PersistedCustomSlot[] = [],
): CustomTacticPreset[] {
  return DEFAULT_TACTIC_PRESET_SPECS.map((spec, index) => ({
    id: spec.id,
    name: spec.name,
    shape,
    slots: index === 0 ? activeSlots.map((slot) => ({ ...slot })) : [],
  }));
}

export interface PersistedImportedTrainingSchedule {
  days: WeeklyTrainingDay[];
  sourceLabel: string;
}

export interface ArchivedSaveSnapshot {
  id: string;
  saveDate: string;
  clubName: string;
  savedAt: string;
  playersCount: number;
  matchesCount: number;
}

export interface FmHubPersistedState {
  version: number;
  schemaVersion?: number;
  lastSyncedAt: string; // ISO string
  /** Monotonic cross-tab write revision; missing values in v1/v2/v3 backups are treated as 0. */
  syncRevision?: number;
  saveDate: string;
  nextFixture: string;
  leagueStandingSub: string;
  wageSpend: string;
  balance: string;
  clubName?: string;
  players: PlayerRecord[];
  matches: MatchLogEntry[];
  staff?: StaffRecord[];
  recruitmentCases?: RecruitmentCase[];
  shortlists?: ShortlistRecord[];
  hydratedFmSave: HydratedSaveState | null;
  // Pass 2 (v2.1) additive tactical builder & snapshot archive fields
  activeShape?: FormationPresetKey;
  customSlots?: PersistedCustomSlot[];
  customSlotsByShape?: PersistedCustomSlotsByShape;
  // Pass 3 (v3) additive named tactic presets
  customTacticPresets?: CustomTacticPreset[];
  activeTacticPresetId?: string;
  customSetPieceRoutines?: CustomSetPieceRoutinesByCategory;
  importedTrainingSchedule?: PersistedImportedTrainingSchedule | null;
  applyToAnalystOnly?: boolean;
  archivedSaveSnapshots?: ArchivedSaveSnapshot[];
  /** Set true only when localStorage required quota compaction so full IndexedDB upgrades it on reload. */
  localStorageCompacted?: boolean;
}

export type SaveRevisionConflictReason = 'newer_revision' | 'storage_cleared';

export interface SaveRevisionConflict {
  expectedRevision: number;
  storedRevision: number;
  storedSyncedAt: string | null;
  reason: SaveRevisionConflictReason;
}

export interface SavePersistedFmStateOptions {
  /**
   * Expected current revision in browser storage. When provided and storage
   * holds a strictly higher revision, the write is blocked and `onConflict` is
   * invoked instead of overwriting newer cross-tab edits.
   */
  expectedRevision?: number;
  /**
   * Bypasses stale-revision blocking (used by "Keep Local" conflict resolution
   * and explicit backup restores) while still advancing revision monotonically.
   */
  force?: boolean;
  /** Invoked when a stale write is blocked because another tab holds a newer revision. */
  onConflict?: (conflict: SaveRevisionConflict) => void;
  /**
   * Invoked synchronously immediately after `localStorage` commits `nextRevision`
   * so single-tab overlapping flushes advance their tracked revision before
   * IndexedDB settles.
   */
  onLocalRevisionCommitted?: (revision: number) => void;
  /**
   * Invoked with the committed `nextRevision` once the write succeeds (including
   * IndexedDB-only commits when `localStorage` is unavailable or over quota).
   */
  onRevisionCommitted?: (revision: number) => void;
  /**
   * Suppresses per-write cross-tab BroadcastChannel notifications when a
   * multi-store coordinator (such as `commitFmStateBackup`) publishes a single
   * coordinated batch after all writes succeed.
   */
  silentCrossTab?: boolean;
  /**
   * Preserves an existing `FM27_HYDRATED_SAVE_KEY` record in IndexedDB when
   * `state.hydratedFmSave` is `null` (for example after a compacted localStorage
   * shell fails to hydrate IndexedDB on cold start) and keeps
   * `localStorageCompacted: true` on the local write. Ignored when `force: true`.
   */
  preserveExistingHydratedSave?: boolean;
  /**
   * Uses a synchronous unload fast path for `pagehide`:
   * reads stored revision synchronously from `localStorage`, commits non-hydrated
   * `localStorage` before any `await` when `localStorage` holds a valid record,
   * and submits the `readwrite` IndexedDB transaction synchronously on any cached
   * open handle with an atomic in-transaction revision check.
   */
  flushOnUnload?: boolean;
}

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const isNonNegativeInt = (v: unknown): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= 0;
const isStr = (v: unknown): v is string => typeof v === 'string';
const isNonEmptyStr = (v: unknown): v is string => isStr(v) && v.trim().length > 0;
const warnStorage = (msg: string, err?: unknown) =>
  err !== undefined
    ? console.warn(`FM27 storage: ${msg}:`, err)
    : console.warn(`FM27 storage: ${msg}`);

/**
 * Extracts a valid non-negative integer `syncRevision` from persisted state,
 * defaulting missing or invalid values to `0` for backward compatibility with
 * v1, v2, and v3 backups.
 */
export function readSyncRevision(raw: unknown): number {
  if (!isPlainObject(raw)) return 0;
  return isNonNegativeInt(raw.syncRevision) ? raw.syncRevision : 0;
}

function writeStoredCampaignRevisionMeta(
  storage: Pick<Storage, 'setItem' | 'removeItem'> | null,
  syncRevision: number,
  lastSyncedAt: string,
  payloadLength: number,
): void {
  if (!storage) return;
  try {
    storage.setItem(
      FM27_STORAGE_META_KEY,
      JSON.stringify({ syncRevision, lastSyncedAt, payloadLength }),
    );
  } catch {
    try {
      storage.removeItem(FM27_STORAGE_META_KEY);
    } catch {
      // Ignore cleanup failures if storage is full or blocked.
    }
  }
}

const emptyRev = () => ({ revision: 0, syncedAt: null as string | null });
const revFrom = (raw: unknown) => ({
  revision: readSyncRevision(raw),
  syncedAt: isPlainObject(raw) && isStr(raw.lastSyncedAt) ? raw.lastSyncedAt : null,
});

/**
 * Synchronously reads the currently persisted campaign `syncRevision` and
 * `lastSyncedAt` from localStorage without full state migration.
 */
export function readStoredCampaignRevision(storage?: Pick<Storage, 'getItem'> | null): {
  revision: number;
  syncedAt: string | null;
} {
  const target: Pick<StorageLike, 'getItem'> | null =
    storage === undefined ? resolvePersistentBrowserStorage() : (storage ?? null);
  if (!target) return emptyRev();
  try {
    const raw = target.getItem(FM27_STORAGE_KEY);
    if (!raw) return emptyRev();
    try {
      const metaRaw = target.getItem(FM27_STORAGE_META_KEY);
      if (metaRaw) {
        const meta = JSON.parse(metaRaw) as {
          syncRevision?: unknown;
          lastSyncedAt?: unknown;
          payloadLength?: unknown;
        } | null;
        if (
          isPlainObject(meta) &&
          typeof meta.payloadLength === 'number' &&
          meta.payloadLength === raw.length &&
          isNonNegativeInt(meta.syncRevision)
        ) {
          return revFrom(meta);
        }
      }
    } catch {
      // Fall back to full payload parse if companion metadata is unreadable or malformed.
    }
    return revFrom(JSON.parse(raw));
  } catch {
    return emptyRev();
  }
}

export interface StateSchemaValidationResult {
  valid: boolean;
  errors: string[];
}

const VALID_SHAPES = new Set<string>([
  '4-3-3 DM Wide',
  '4-2-3-1 DM AM Wide',
  '4-4-2',
  '3-4-2-1',
  '3-5-2',
  '3-4-3',
  '4-4-2 Diamond Narrow',
] satisfies readonly FormationPresetKey[]);

function isValidPersistedCustomSlot(slot: unknown): slot is PersistedCustomSlot {
  return isPlainObject(slot) && isStr(slot.slotId) && isStr(slot.ipRole) && isStr(slot.oopRole);
}

function isValidTrainingSlot(slot: unknown): slot is WeeklyTrainingSlot {
  return isPlainObject(slot) && isStr(slot.label) && isStr(slot.category) && isStr(slot.intensity);
}

function isValidTrainingDay(day: unknown): day is WeeklyTrainingDay {
  return (
    isPlainObject(day) &&
    typeof day.dayIndex === 'number' &&
    isStr(day.dayShort) &&
    isStr(day.dayFull) &&
    Array.isArray(day.slots) &&
    day.slots.length === 3 &&
    day.slots.every(isValidTrainingSlot)
  );
}

function isValidInstructionList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(isNonEmptyStr);
}

function isValidPresetTeamInstructions(value: unknown): value is PresetTeamInstructions {
  return (
    isPlainObject(value) &&
    isValidInstructionList(value.inPossession) &&
    isValidInstructionList(value.inTransition) &&
    isValidInstructionList(value.outOfPossession)
  );
}

function normalizeInstructionList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const cleaned: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim().slice(0, 64);
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    cleaned.push(trimmed);
  }
  return cleaned;
}

export function normalizePresetTeamInstructions(raw: unknown): PresetTeamInstructions | undefined {
  if (!isPlainObject(raw)) return undefined;
  return {
    inPossession: normalizeInstructionList(raw.inPossession),
    inTransition: normalizeInstructionList(raw.inTransition),
    outOfPossession: normalizeInstructionList(raw.outOfPossession),
  };
}

function isValidCustomTacticPreset(preset: unknown): preset is CustomTacticPreset {
  return (
    isPlainObject(preset) &&
    isNonEmptyStr(preset.id) &&
    isNonEmptyStr(preset.name) &&
    isStr(preset.shape) &&
    VALID_SHAPES.has(preset.shape) &&
    Array.isArray(preset.slots) &&
    preset.slots.every(isValidPersistedCustomSlot) &&
    (preset.mentality === undefined || isNonEmptyStr(preset.mentality)) &&
    (preset.teamInstructions === undefined ||
      isValidPresetTeamInstructions(preset.teamInstructions))
  );
}

const cloneCustomSlot = (slot: PersistedCustomSlot): PersistedCustomSlot => ({
  slotId: slot.slotId,
  ipRole: slot.ipRole,
  oopRole: slot.oopRole,
  ...(slot.playerId !== undefined ? { playerId: slot.playerId } : {}),
});

export function normalizeCustomTacticPresets(
  raw: unknown,
  fallbackShape: FormationPresetKey = '4-3-3 DM Wide',
  fallbackSlots: PersistedCustomSlot[] = [],
): CustomTacticPreset[] {
  if (!Array.isArray(raw)) {
    return createDefaultTacticPresets(fallbackShape, fallbackSlots);
  }
  const seenIds = new Set<string>();
  const cleaned: CustomTacticPreset[] = [];
  for (const entry of raw) {
    if (!isValidCustomTacticPreset(entry)) continue;
    const id = entry.id.trim().slice(0, 48);
    if (!id || seenIds.has(id)) continue;
    seenIds.add(id);
    const mentality = isNonEmptyStr(entry.mentality)
      ? entry.mentality.trim().slice(0, 32)
      : undefined;
    const teamInstructions = normalizePresetTeamInstructions(entry.teamInstructions);
    cleaned.push({
      id,
      name: entry.name.trim().slice(0, 32),
      shape: entry.shape,
      slots: entry.slots.map(cloneCustomSlot),
      ...(mentality !== undefined ? { mentality } : {}),
      ...(teamInstructions !== undefined ? { teamInstructions } : {}),
    });
    if (cleaned.length >= MAX_CUSTOM_TACTIC_PRESETS) break;
  }
  return cleaned.length > 0 ? cleaned : createDefaultTacticPresets(fallbackShape, fallbackSlots);
}

export function resolveActiveTacticPresetId(
  presets: ReadonlyArray<CustomTacticPreset>,
  rawActiveId: unknown,
): string {
  const trimmed = isStr(rawActiveId) ? rawActiveId.trim() : '';
  return trimmed && presets.some((preset) => preset.id === trimmed)
    ? trimmed
    : (presets[0]?.id ?? 'home');
}

export function normalizeCustomSlotsByShape(raw: unknown): PersistedCustomSlotsByShape {
  if (!isPlainObject(raw)) return {};
  const result: PersistedCustomSlotsByShape = {};
  for (const [key, value] of Object.entries(raw)) {
    if (!VALID_SHAPES.has(key) || !Array.isArray(value)) continue;
    const cleaned = value.filter(isValidPersistedCustomSlot).map(cloneCustomSlot);
    if (cleaned.length > 0) result[key as FormationPresetKey] = cleaned;
  }
  return result;
}

const VALID_SET_PIECE_CATEGORIES = new Set<string>([
  'attacking_corners',
  'defending_corners',
  'attacking_fk_direct',
  'attacking_fk_wide',
  'attacking_fk_indirect',
  'defending_fk_direct',
  'defending_fk_wide',
  'defending_fk_indirect',
  'attacking_throw_ins',
  'defending_throw_ins',
]);
const VALID_THROW_IN_STYLES = new Set<string>(['short', 'mixed', 'long']);
const VALID_FREQ_WEIGHTS = new Set<number>([2, 5, 8]);

function isValidSetPieceAssignment(v: unknown): v is SetPieceAssignment {
  return (
    isPlainObject(v) &&
    isNonEmptyStr(v.code) &&
    isStr(v.role) &&
    isStr(v.player) &&
    isStr(v.instruction)
  );
}

function isSetPieceRoutineBase(v: unknown): v is SetPieceRoutine {
  return (
    isPlainObject(v) &&
    isNonEmptyStr(v.id) &&
    isStr(v.name) &&
    isStr(v.delivery) &&
    isStr(v.leftTaker) &&
    isStr(v.rightTaker) &&
    Array.isArray(v.assignments) &&
    v.assignments.every(isValidSetPieceAssignment)
  );
}

function isValidSetPieceRoutine(v: unknown): v is SetPieceRoutine {
  return isSetPieceRoutineBase(v) && isNonEmptyStr(v.name);
}

function isValidCustomSetPieceRoutines(v: unknown): v is CustomSetPieceRoutinesByCategory {
  if (!isPlainObject(v)) return false;
  for (const [key, list] of Object.entries(v)) {
    if (!VALID_SET_PIECE_CATEGORIES.has(key)) return false;
    if (!Array.isArray(list) || list.length < 1 || list.length > 3) return false;
    if (!list.every(isValidSetPieceRoutine)) return false;
  }
  return true;
}

function sanitizeThrowInStyles(raw: unknown): SetPieceThrowInThirdStyles | undefined {
  if (!isPlainObject(raw)) return undefined;
  const pick = (k: keyof SetPieceThrowInThirdStyles, fb: SetPieceThrowInStyle) =>
    isStr(raw[k]) && VALID_THROW_IN_STYLES.has(raw[k]) ? (raw[k] as SetPieceThrowInStyle) : fb;
  return {
    defensiveThird: pick('defensiveThird', 'short'),
    middleThird: pick('middleThird', 'mixed'),
    attackingThird: pick('attackingThird', 'long'),
  };
}

export function normalizeCustomSetPieceRoutines(
  raw: unknown,
): CustomSetPieceRoutinesByCategory | undefined {
  if (!isPlainObject(raw)) return undefined;
  const out: CustomSetPieceRoutinesByCategory = {};
  for (const [key, list] of Object.entries(raw)) {
    if (!VALID_SET_PIECE_CATEGORIES.has(key) || !Array.isArray(list)) continue;
    const category = key as SetPieceCategoryKey;
    const cleaned = list
      .filter(isSetPieceRoutineBase)
      .slice(0, 3)
      .map((r, index): SetPieceRoutine => {
        const safeName = (
          r.name.trim() ||
          (isStr(r.subType) ? r.subType.trim() : '') ||
          `Variant ${index + 1}`
        ).slice(0, 64);
        const freq =
          typeof r.frequencyWeight === 'number' && VALID_FREQ_WEIGHTS.has(r.frequencyWeight)
            ? (r.frequencyWeight as SetPieceFrequencyWeight)
            : 5;
        const priority = Array.isArray(r.roleGroupPriority)
          ? Array.from(
              new Set(
                r.roleGroupPriority.filter(
                  (g): g is number =>
                    typeof g === 'number' && Number.isInteger(g) && g >= 0 && g < 8,
                ),
              ),
            )
          : undefined;
        const throwInStyles = sanitizeThrowInStyles(r.throwInStyles);
        return {
          id: r.id.slice(0, 80),
          name: safeName,
          delivery: r.delivery.slice(0, 120),
          leftTaker: r.leftTaker.slice(0, 120),
          rightTaker: r.rightTaker.slice(0, 120),
          category,
          ...(r.hubGroup ? { hubGroup: r.hubGroup } : {}),
          ...(r.phase ? { phase: r.phase } : {}),
          ...(isStr(r.subType) ? { subType: r.subType.slice(0, 64) } : {}),
          ...(r.fmfExtension ? { fmfExtension: r.fmfExtension } : {}),
          frequencyWeight: freq,
          ...(typeof r.swing === 'number' && Number.isInteger(r.swing) ? { swing: r.swing } : {}),
          ...(typeof r.strategy === 'number' && Number.isInteger(r.strategy)
            ? { strategy: r.strategy }
            : {}),
          ...(priority && priority.length > 0 ? { roleGroupPriority: priority } : {}),
          ...(throwInStyles ? { throwInStyles } : {}),
          isCustom: true,
          assignments: r.assignments.slice(0, 20).map((a) => ({
            code: a.code.slice(0, 16),
            role: a.role.slice(0, 64),
            player: a.player.slice(0, 120),
            instruction: a.instruction.slice(0, 120),
            ...(typeof a.groupId === 'number' && Number.isInteger(a.groupId)
              ? { groupId: a.groupId }
              : {}),
            ...(typeof a.taskId === 'number' && Number.isInteger(a.taskId)
              ? { taskId: a.taskId }
              : {}),
            ...(typeof a.backupTaskId === 'number' && Number.isInteger(a.backupTaskId)
              ? { backupTaskId: a.backupTaskId }
              : {}),
            ...(isStr(a.backupInstruction)
              ? { backupInstruction: a.backupInstruction.slice(0, 120) }
              : {}),
          })),
          auditNote: isStr(r.auditNote) ? r.auditNote.slice(0, 300) : '',
        };
      });
    if (cleaned.length > 0) {
      out[category] = cleaned;
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export function normalizeImportedTrainingSchedule(
  raw: unknown,
): PersistedImportedTrainingSchedule | null {
  if (!isPlainObject(raw) || !isStr(raw.sourceLabel) || !Array.isArray(raw.days)) return null;
  const validDays = raw.days.filter(isValidTrainingDay).map((day) => ({
    dayIndex: day.dayIndex,
    dayShort: day.dayShort,
    dayFull: day.dayFull,
    ...(day.dateLabel ? { dateLabel: day.dateLabel } : {}),
    ...(day.fixtureContext ? { fixtureContext: day.fixtureContext } : {}),
    ...(day.directive ? { directive: day.directive } : {}),
    slots: day.slots.map(({ label, category, intensity }) => ({
      label,
      category,
      intensity,
    })) as [WeeklyTrainingSlot, WeeklyTrainingSlot, WeeklyTrainingSlot],
  }));
  return validDays.length > 0 ? { sourceLabel: raw.sourceLabel, days: validDays } : null;
}

/**
 * Validates the core required structure (root object, players array, matches array)
 * needed to safely migrate or salvage persisted FM27 Command Hub state.
 */
export function validateCoreStateSchema(raw: unknown): StateSchemaValidationResult {
  if (!isPlainObject(raw)) {
    return { valid: false, errors: ['Root payload must be a JSON object'] };
  }
  const errors: string[] = [];
  for (const key of ['players', 'matches'] as const) {
    if (!Array.isArray(raw[key])) errors.push(`Missing or invalid "${key}" array`);
  }
  return { valid: errors.length === 0, errors };
}

/**
 * Validates raw persisted or imported JSON against the FM27 Command Hub v1/v2 schema.
 */
export function validateStateSchema(raw: unknown): StateSchemaValidationResult {
  const coreValidation = validateCoreStateSchema(raw);
  if (!isPlainObject(raw)) return coreValidation;

  const errors: string[] = [...coreValidation.errors];
  const obj = raw;
  const check = (cond: boolean, field: string) => {
    if (cond) errors.push(`Invalid "${field}"`);
  };
  check(
    obj.schemaVersion !== undefined &&
      (!isNonNegativeInt(obj.schemaVersion) || obj.schemaVersion < 1),
    'schemaVersion',
  );
  check(obj.syncRevision !== undefined && !isNonNegativeInt(obj.syncRevision), 'syncRevision');
  check(
    obj.activeShape !== undefined &&
      (!isStr(obj.activeShape) || !VALID_SHAPES.has(obj.activeShape)),
    'activeShape',
  );
  check(
    obj.customSlots !== undefined &&
      (!Array.isArray(obj.customSlots) || !obj.customSlots.every(isValidPersistedCustomSlot)),
    'customSlots',
  );
  if (obj.customSlotsByShape !== undefined) {
    if (!isPlainObject(obj.customSlotsByShape)) {
      check(true, 'customSlotsByShape');
    } else {
      for (const [shapeKey, slots] of Object.entries(obj.customSlotsByShape)) {
        if (
          !VALID_SHAPES.has(shapeKey) ||
          !Array.isArray(slots) ||
          !slots.every(isValidPersistedCustomSlot)
        ) {
          check(true, `customSlotsByShape.${shapeKey}`);
          break;
        }
      }
    }
  }
  check(
    obj.customTacticPresets !== undefined &&
      (!Array.isArray(obj.customTacticPresets) ||
        !obj.customTacticPresets.every(isValidCustomTacticPreset)),
    'customTacticPresets',
  );
  check(
    obj.activeTacticPresetId !== undefined && !isNonEmptyStr(obj.activeTacticPresetId),
    'activeTacticPresetId',
  );
  check(
    obj.customSetPieceRoutines !== undefined &&
      !isValidCustomSetPieceRoutines(obj.customSetPieceRoutines),
    'customSetPieceRoutines',
  );
  if (obj.importedTrainingSchedule !== undefined && obj.importedTrainingSchedule !== null) {
    if (!isPlainObject(obj.importedTrainingSchedule)) {
      check(true, 'importedTrainingSchedule');
    } else {
      const sched = obj.importedTrainingSchedule;
      check(!isStr(sched.sourceLabel), 'importedTrainingSchedule.sourceLabel');
      check(
        !Array.isArray(sched.days) ||
          sched.days.length === 0 ||
          !sched.days.every(isValidTrainingDay),
        'importedTrainingSchedule.days',
      );
    }
  }
  check(
    obj.applyToAnalystOnly !== undefined && typeof obj.applyToAnalystOnly !== 'boolean',
    'applyToAnalystOnly',
  );
  check(
    obj.archivedSaveSnapshots !== undefined && !Array.isArray(obj.archivedSaveSnapshots),
    'archivedSaveSnapshots',
  );

  return { valid: errors.length === 0, errors };
}

function normalizePersistedPlayer(player: PlayerRecord): PlayerRecord {
  return !player ||
    typeof player !== 'object' ||
    (typeof player.xG === 'number' && Number.isFinite(player.xG))
    ? player
    : { ...player, xG: 0 };
}

function normalizePersistedMatch(match: MatchLogEntry): MatchLogEntry {
  if (!match || typeof match !== 'object') return match;
  const raw = match as unknown as Record<string, unknown>;
  const finOrNull = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const normShots = (v: unknown, fallback: string) =>
    typeof v === 'number' ? (Number.isFinite(v) ? String(v) : '') : fallback;
  const xGFor = finOrNull(raw.xGFor);
  const xGAgainst = finOrNull(raw.xGAgainst);
  const shotsFor = normShots(raw.shotsFor, match.shotsFor);
  const shotsAgainst = normShots(raw.shotsAgainst, match.shotsAgainst);
  return raw.xGFor === xGFor &&
    raw.xGAgainst === xGAgainst &&
    raw.shotsFor === shotsFor &&
    raw.shotsAgainst === shotsAgainst
    ? match
    : { ...match, xGFor, xGAgainst, shotsFor, shotsAgainst };
}

function filterPlainObjects<T>(v: unknown, field: string): T[] {
  if (!Array.isArray(v)) return [];
  const filtered = v.filter(isPlainObject);
  if (filtered.length < v.length) {
    warnStorage('dropping malformed persisted entries', `${field} (${v.length - filtered.length})`);
  }
  return filtered as T[];
}

function normalizePersistedHydratedSave(
  hydrated: HydratedSaveState | null | undefined,
): HydratedSaveState | null {
  if (!isPlainObject(hydrated)) {
    if (hydrated !== null && hydrated !== undefined) {
      warnStorage('dropping malformed hydratedFmSave', typeof hydrated);
    }
    return null;
  }

  let updatedSquad: PlayerRecord[];
  if (Array.isArray(hydrated.updatedSquad)) {
    updatedSquad = filterPlainObjects<PlayerRecord>(
      hydrated.updatedSquad,
      'hydratedFmSave.updatedSquad',
    ).map(normalizePersistedPlayer);
  } else {
    warnStorage('normalizing malformed hydratedFmSave.updatedSquad', typeof hydrated.updatedSquad);
    updatedSquad = [];
  }

  let updatedMatches: MatchLogEntry[];
  if (Array.isArray(hydrated.updatedMatches)) {
    updatedMatches = filterPlainObjects<MatchLogEntry>(
      hydrated.updatedMatches,
      'hydratedFmSave.updatedMatches',
    ).map(normalizePersistedMatch);
  } else {
    warnStorage(
      'normalizing malformed hydratedFmSave.updatedMatches',
      typeof hydrated.updatedMatches,
    );
    updatedMatches = [];
  }

  let decodedPayload = hydrated.decodedPayload;
  if (decodedPayload !== undefined) {
    if (!isPlainObject(decodedPayload)) {
      warnStorage(
        'dropping malformed hydratedFmSave.decodedPayload',
        decodedPayload === null
          ? 'null'
          : Array.isArray(decodedPayload)
            ? 'array'
            : typeof decodedPayload,
      );
      return null;
    }

    const rawDecoded = decodedPayload as unknown as Record<string, unknown>;
    let players: DecodedFmSavePlayer[];
    if (Array.isArray(rawDecoded.players)) {
      const filteredPlayers = filterPlainObjects<DecodedFmSavePlayer>(
        rawDecoded.players,
        'hydratedFmSave.decodedPayload.players',
      );
      players =
        filteredPlayers.length === rawDecoded.players.length
          ? (rawDecoded.players as DecodedFmSavePlayer[])
          : filteredPlayers;
    } else {
      warnStorage(
        'normalizing malformed hydratedFmSave.decodedPayload.players',
        typeof rawDecoded.players,
      );
      players = [];
    }

    let playedMatches: DecodedFmSaveMatch[];
    if (Array.isArray(rawDecoded.playedMatches)) {
      const filteredMatches = filterPlainObjects<DecodedFmSaveMatch>(
        rawDecoded.playedMatches,
        'hydratedFmSave.decodedPayload.playedMatches',
      );
      playedMatches =
        filteredMatches.length === rawDecoded.playedMatches.length
          ? (rawDecoded.playedMatches as DecodedFmSaveMatch[])
          : filteredMatches;
    } else {
      warnStorage(
        'normalizing malformed hydratedFmSave.decodedPayload.playedMatches',
        typeof rawDecoded.playedMatches,
      );
      playedMatches = [];
    }

    if (players !== rawDecoded.players || playedMatches !== rawDecoded.playedMatches) {
      decodedPayload = {
        ...decodedPayload,
        players,
        playedMatches,
      };
    }
  }

  return updatedSquad === hydrated.updatedSquad &&
    updatedMatches === hydrated.updatedMatches &&
    decodedPayload === hydrated.decodedPayload
    ? hydrated
    : {
        ...hydrated,
        updatedSquad,
        updatedMatches,
        ...(decodedPayload !== hydrated.decodedPayload ? { decodedPayload } : {}),
      };
}

/**
 * Migrates v1 or v2 (or partial v3) persisted state cleanly to schemaVersion 3
 * without losing any existing fields including customSlotsByShape.
 */
export function migratePersistedState(raw: unknown): FmHubPersistedState | null {
  const coreValidation = validateCoreStateSchema(raw);
  if (!coreValidation.valid) return null;

  const strictValidation = validateStateSchema(raw);
  if (!strictValidation.valid) {
    warnStorage('salvaging malformed optional fields', strictValidation.errors);
  }

  const parsed = raw as Partial<FmHubPersistedState>;
  const activeShape: FormationPresetKey =
    typeof parsed.activeShape === 'string' && VALID_SHAPES.has(parsed.activeShape)
      ? parsed.activeShape
      : '4-3-3 DM Wide';

  const rawCustomSlots: PersistedCustomSlot[] = Array.isArray(parsed.customSlots)
    ? parsed.customSlots.filter(isValidPersistedCustomSlot)
    : [];

  const customSlotsByShape = normalizeCustomSlotsByShape(parsed.customSlotsByShape);
  const customSlots: PersistedCustomSlot[] =
    rawCustomSlots.length > 0 ? rawCustomSlots : (customSlotsByShape[activeShape] ?? []);

  if (customSlots.length > 0) {
    customSlotsByShape[activeShape] = customSlots;
  }

  const customTacticPresets = normalizeCustomTacticPresets(
    parsed.customTacticPresets,
    activeShape,
    customSlots,
  );
  const activeTacticPresetId = resolveActiveTacticPresetId(
    customTacticPresets,
    parsed.activeTacticPresetId,
  );

  const importedTrainingSchedule = normalizeImportedTrainingSchedule(
    parsed.importedTrainingSchedule,
  );
  const customSetPieceRoutines = normalizeCustomSetPieceRoutines(parsed.customSetPieceRoutines);

  const archivedSaveSnapshots: ArchivedSaveSnapshot[] = Array.isArray(parsed.archivedSaveSnapshots)
    ? parsed.archivedSaveSnapshots.filter(
        (snap): snap is ArchivedSaveSnapshot =>
          isPlainObject(snap) && isStr(snap.id) && isStr(snap.saveDate),
      )
    : [];

  const parsedSyncRevision = isNonNegativeInt(parsed.syncRevision)
    ? parsed.syncRevision
    : undefined;
  const str = (v: unknown, fb = '--') => (isStr(v) ? v : fb);

  return {
    version: typeof parsed.version === 'number' ? parsed.version : 1,
    schemaVersion: CURRENT_SCHEMA_VERSION,
    lastSyncedAt: isStr(parsed.lastSyncedAt) ? parsed.lastSyncedAt : new Date().toISOString(),
    ...(parsedSyncRevision !== undefined ? { syncRevision: parsedSyncRevision } : {}),
    saveDate: str(parsed.saveDate),
    nextFixture: str(parsed.nextFixture),
    leagueStandingSub: str(parsed.leagueStandingSub),
    wageSpend: str(parsed.wageSpend),
    balance: str(parsed.balance),
    clubName: isStr(parsed.clubName) ? parsed.clubName : undefined,
    players: filterPlainObjects<PlayerRecord>(parsed.players, 'players').map(
      normalizePersistedPlayer,
    ),
    matches: filterPlainObjects<MatchLogEntry>(parsed.matches, 'matches').map(
      normalizePersistedMatch,
    ),
    staff: filterPlainObjects<StaffRecord>(parsed.staff, 'staff'),
    recruitmentCases: filterPlainObjects<RecruitmentCase>(
      parsed.recruitmentCases,
      'recruitmentCases',
    ),
    shortlists: filterPlainObjects<ShortlistRecord>(parsed.shortlists, 'shortlists'),
    hydratedFmSave: normalizePersistedHydratedSave(parsed.hydratedFmSave),
    activeShape,
    customSlots,
    ...(Object.keys(customSlotsByShape).length > 0 ? { customSlotsByShape } : {}),
    customTacticPresets,
    activeTacticPresetId,
    ...(customSetPieceRoutines ? { customSetPieceRoutines } : {}),
    ...(importedTrainingSchedule || parsed.importedTrainingSchedule === null
      ? { importedTrainingSchedule }
      : {}),
    applyToAnalystOnly: Boolean(parsed.applyToAnalystOnly),
    archivedSaveSnapshots,
    ...(parsed.localStorageCompacted ? { localStorageCompacted: true } : {}),
  };
}

/**
 * Safely load persisted state from localStorage.
 * Automatically migrates v1 state to schemaVersion 2.
 * Returns null if no state exists or if parsing fails.
 */
export function loadPersistedFmState(): FmHubPersistedState | null {
  const storage = resolvePersistentBrowserStorage();
  if (!storage) {
    return null;
  }

  try {
    const raw = storage.getItem(FM27_STORAGE_KEY);
    if (!raw) return null;

    const parsed = JSON.parse(raw);
    return migratePersistedState(parsed);
  } catch (err) {
    warnStorage('load localStorage', err);
    return null;
  }
}

interface LocalPayloadBuildOptions {
  maxTargets?: number;
  slimDecoded?: boolean;
  dropHydrated?: boolean;
  localStorageCompacted?: boolean;
}

/**
 * Safely persist current state into localStorage (with tiered QuotaExceededError
 * compaction) and full-fidelity IndexedDB (via a serialized latest-wins queue).
 */
export function savePersistedFmState(
  state: Omit<FmHubPersistedState, 'version' | 'lastSyncedAt'>,
  options?: SavePersistedFmStateOptions,
): Promise<boolean> {
  if (typeof window === 'undefined') {
    return Promise.resolve(false);
  }

  const storage = resolvePersistentBrowserStorage();

  // Capture generation, sequence, active same-generation writes, and forced-write
  // intent synchronously before any async revision read so concurrent clears
  // supersede immediately, trailing same-generation saves inherit forceHydratedWrite
  // even if an earlier forced write exits early after lookup, and overlapping
  // single-tab flushes can account for their own commits.
  const writeGeneration = idbWriteGeneration;
  const writeSeq = ++localWriteSequence;
  if (options?.force) {
    pendingForceHydratedWriteGeneration = writeGeneration;
  }
  const overlappingWrites = Array.from(activeInFlightWrites).filter(
    (entry) => entry.writeGeneration === writeGeneration,
  );
  const isStillCurrent = () =>
    writeGeneration === idbWriteGeneration && writeSeq === localWriteSequence;

  let resolveOwnOutcome!: (ok: boolean) => void;
  const ownOutcomePromise = new Promise<boolean>((resolve) => {
    resolveOwnOutcome = resolve;
  });
  latestSaveOutcome = {
    writeGeneration,
    writeSeq,
    promise: ownOutcomePromise,
  };

  const run = async (): Promise<boolean> => {
    const hasIndexedDb = Boolean(resolveIndexedDbFactory());
    const isSyncUnload = Boolean(options?.flushOnUnload);

    // Check stored revision across BOTH localStorage and IndexedDB BEFORE writing
    // so a stale tab can never overwrite newer IndexedDB-only edits or misreport
    // storage_cleared when localStorage is full/empty. Unload flushes check
    // localStorage synchronously and defer empty-localStorage/IndexedDB revision
    // checks into the atomic readwrite IndexedDB transaction.
    const storedMeta = isSyncUnload
      ? readStoredCampaignRevision(storage)
      : await readLatestStoredCampaignRevision(storage);
    if (writeGeneration !== idbWriteGeneration) {
      return false;
    }
    if (!isStillCurrent()) {
      return awaitSupersedingOutcome(writeGeneration, writeSeq);
    }
    const initialExpectedRevision = options?.expectedRevision;
    let effectiveExpectedRevision = initialExpectedRevision;
    let isDeferredUnloadClearedCheck = false;
    const emitStorageClearedConflict = () => {
      options?.onConflict?.({
        expectedRevision: initialExpectedRevision!,
        storedRevision: 0,
        storedSyncedAt: null,
        reason: 'storage_cleared',
      });
    };
    if (effectiveExpectedRevision !== undefined && !options?.force) {
      if (storedMeta.revision > effectiveExpectedRevision) {
        const candidates = new Set<InFlightCampaignWrite>(overlappingWrites);
        for (const entry of activeInFlightWrites) {
          if (entry.writeGeneration === writeGeneration) {
            candidates.add(entry);
          }
        }
        for (const entry of candidates) {
          if (
            entry.nextRevision > effectiveExpectedRevision &&
            entry.nextRevision <= storedMeta.revision
          ) {
            const committed = await entry.idbWritePromise.catch(() => false);
            if (writeGeneration !== idbWriteGeneration) {
              return false;
            }
            if (!isStillCurrent()) {
              return awaitSupersedingOutcome(writeGeneration, writeSeq);
            }
            if (committed) {
              effectiveExpectedRevision = Math.max(effectiveExpectedRevision, entry.nextRevision);
            }
          }
        }
      }
      const isNewer = storedMeta.revision > effectiveExpectedRevision;
      isDeferredUnloadClearedCheck =
        effectiveExpectedRevision > 0 && storedMeta.revision === 0 && isSyncUnload && hasIndexedDb;
      const isLocalStorageCleared =
        effectiveExpectedRevision > 0 &&
        storedMeta.revision === 0 &&
        !(isSyncUnload && hasIndexedDb);
      if (isNewer) {
        options?.onConflict?.({
          expectedRevision: initialExpectedRevision!,
          storedRevision: storedMeta.revision,
          storedSyncedAt: storedMeta.syncedAt,
          reason: 'newer_revision',
        });
        return false;
      }
      if (isLocalStorageCleared) {
        emitStorageClearedConflict();
        return false;
      }
    }

    let highestInFlightRevision = 0;
    for (const entry of activeInFlightWrites) {
      if (
        entry.writeGeneration === writeGeneration &&
        entry.nextRevision > highestInFlightRevision
      ) {
        highestInFlightRevision = entry.nextRevision;
      }
    }
    const nextRevision =
      Math.max(storedMeta.revision, effectiveExpectedRevision ?? 0, highestInFlightRevision) + 1;

    // Stamp ONE canonical timestamp and revision shared by IndexedDB and localStorage
    // so a quota-compacted localStorage fallback can never appear newer than IndexedDB.
    const syncedAt = new Date().toISOString();

    const resolvedShape: FormationPresetKey = state.activeShape || '4-3-3 DM Wide';
    const resolvedCustomSlots = Array.isArray(state.customSlots) ? state.customSlots : [];
    const normalizedByShape = normalizeCustomSlotsByShape(state.customSlotsByShape);
    if (resolvedCustomSlots.length > 0) {
      normalizedByShape[resolvedShape] = resolvedCustomSlots;
    } else {
      delete normalizedByShape[resolvedShape];
    }
    const normalizedPresets = normalizeCustomTacticPresets(
      state.customTacticPresets,
      resolvedShape,
      resolvedCustomSlots,
    );
    const resolvedActivePresetId = resolveActiveTacticPresetId(
      normalizedPresets,
      state.activeTacticPresetId,
    );
    const normalizedTraining = normalizeImportedTrainingSchedule(state.importedTrainingSchedule);
    const normalizedSetPieces = normalizeCustomSetPieceRoutines(state.customSetPieceRoutines);
    const {
      customSlotsByShape: _ignoredByShape,
      customSetPieceRoutines: _ignoredSetPieces,
      ...restState
    } = state;
    const basePayload: Omit<FmHubPersistedState, 'hydratedFmSave'> = {
      ...restState,
      version: 1,
      schemaVersion: CURRENT_SCHEMA_VERSION,
      lastSyncedAt: syncedAt,
      syncRevision: nextRevision,
      activeShape: resolvedShape,
      customSlots: resolvedCustomSlots,
      ...(Object.keys(normalizedByShape).length > 0
        ? { customSlotsByShape: normalizedByShape }
        : {}),
      customTacticPresets: normalizedPresets,
      activeTacticPresetId: resolvedActivePresetId,
      ...(normalizedSetPieces ? { customSetPieceRoutines: normalizedSetPieces } : {}),
      importedTrainingSchedule: normalizedTraining ?? null,
      applyToAnalystOnly: Boolean(state.applyToAnalystOnly),
      archivedSaveSnapshots: Array.isArray(state.archivedSaveSnapshots)
        ? state.archivedSaveSnapshots
        : [],
    };

    const buildPayload = (opts: LocalPayloadBuildOptions = {}): FmHubPersistedState => {
      let compactHydrated = opts.dropHydrated ? null : state.hydratedFmSave;
      if (compactHydrated) {
        const targets = Array.isArray(compactHydrated.recruitmentTargets)
          ? typeof opts.maxTargets === 'number'
            ? compactHydrated.recruitmentTargets.slice(0, opts.maxTargets)
            : compactHydrated.recruitmentTargets
          : [];
        const decodedPayload = compactHydrated.decodedPayload
          ? {
              ...compactHydrated.decodedPayload,
              ...(opts.slimDecoded ? { players: [], playedMatches: [], staff: [] } : {}),
              recruitmentTargets: [],
            }
          : compactHydrated.decodedPayload;

        compactHydrated = {
          ...compactHydrated,
          ...(opts.slimDecoded
            ? { updatedSquad: [], updatedMatches: [], updatedStaff: [], analystPromptContext: '' }
            : {}),
          recruitmentTargets: targets,
          decodedPayload,
        };
      }
      return {
        ...basePayload,
        hydratedFmSave: compactHydrated,
        ...(opts.localStorageCompacted ? { localStorageCompacted: true } : {}),
      };
    };

    const useCompactShellOnly = hasIndexedDb && Boolean(state.hydratedFmSave);
    const inheritedForceHydratedWrite =
      Boolean(options?.force) || pendingForceHydratedWriteGeneration === writeGeneration;
    if (pendingForceHydratedWriteGeneration === writeGeneration) {
      pendingForceHydratedWriteGeneration = -1;
    }
    const preserveExistingHydratedSave =
      Boolean(options?.preserveExistingHydratedSave) &&
      !inheritedForceHydratedWrite &&
      !state.hydratedFmSave;

    let committedRevision = nextRevision;
    let idbCommittedRevision: number | undefined;
    let idbConflictDetected = false;
    let inFlightEntry: InFlightCampaignWrite | null = null;

    const recordIdbCommittedRevision = (revision: number) => {
      committedRevision = revision;
      idbCommittedRevision = revision;
      if (inFlightEntry) {
        inFlightEntry.nextRevision = revision;
        inFlightEntry.committedRevision = revision;
      }
    };

    const idbRevisionGuard: IdbRevisionGuard | undefined = isSyncUnload
      ? {
          expectedRevision: effectiveExpectedRevision,
          initialExpectedRevision: initialExpectedRevision ?? 0,
          localRevision: storedMeta.revision,
          highestInFlightRevision,
          overlappingWrites,
          force: Boolean(options?.force),
          onConflict: (conflict) => {
            idbConflictDetected = true;
            options?.onConflict?.(conflict);
          },
          onCommittedRevision: recordIdbCommittedRevision,
        }
      : undefined;

    // Enqueue full-fidelity IndexedDB persistence. When IndexedDB is available,
    // store the lightweight campaign record without duplicating hydratedFmSave
    // inline; hydratedFmSave is written to its own key only when the object
    // reference changes.
    const idbStateRecord = hasIndexedDb ? buildPayload({ dropHydrated: true }) : buildPayload();
    const idbWritePromise = hasIndexedDb
      ? enqueueIndexedDbStateWrite(
          idbStateRecord,
          state.hydratedFmSave ?? null,
          () => buildPayload().hydratedFmSave,
          inheritedForceHydratedWrite,
          preserveExistingHydratedSave,
          isSyncUnload,
          idbRevisionGuard,
          recordIdbCommittedRevision,
        )
      : Promise.resolve(false);
    inFlightEntry = hasIndexedDb
      ? {
          writeGeneration,
          expectedRevision: effectiveExpectedRevision,
          nextRevision: committedRevision,
          committedRevision: idbCommittedRevision,
          idbWritePromise,
        }
      : null;
    if (inFlightEntry) {
      activeInFlightWrites.add(inFlightEntry);
    }

    const commitLocal = (serialized: string, rev = committedRevision) => {
      storage!.setItem(FM27_STORAGE_KEY, serialized);
      writeStoredCampaignRevisionMeta(storage, rev, syncedAt, serialized.length);
      options?.onLocalRevisionCommitted?.(rev);
    };
    const finalizeCommit = async (notify = true) => {
      options?.onRevisionCommitted?.(committedRevision);
      if (notify && !options?.silentCrossTab) {
        await notifyCrossTab('campaign', { revision: committedRevision, syncedAt });
      }
    };
    const tryCommitLocalTiers = (
      tiers: ReadonlyArray<() => FmHubPersistedState>,
      warnLabel: string,
    ): boolean => {
      let lastErr: unknown = null;
      for (const makePayload of tiers) {
        try {
          const payload = makePayload();
          const rev = payload.syncRevision ?? committedRevision;
          commitLocal(JSON.stringify(payload), rev);
          return true;
        } catch (err) {
          lastErr = err;
        }
      }
      if (lastErr) warnStorage(warnLabel, lastErr);
      return false;
    };

    const sharedCompactTiers = [
      () => buildPayload({ maxTargets: 150, localStorageCompacted: true }),
      () => buildPayload({ maxTargets: 40, slimDecoded: true, localStorageCompacted: true }),
    ];

    const buildNonHydratedLocalTiers = (rev: number) => [
      () => ({
        ...idbStateRecord,
        syncRevision: rev,
        ...(preserveExistingHydratedSave ? { localStorageCompacted: true } : {}),
      }),
      ...sharedCompactTiers.map((tier) => () => ({ ...tier(), syncRevision: rev })),
      () => ({
        ...buildPayload({ maxTargets: 0, dropHydrated: true, localStorageCompacted: true }),
        syncRevision: rev,
      }),
    ];

    const awaitIdbSave = () =>
      idbWritePromise.catch((err) => {
        warnStorage('save IndexedDB', err);
        return false;
      });

    try {
      if (useCompactShellOnly) {
        // Commit full-fidelity IndexedDB before updating the compacted localStorage
        // shell so an aborted tab-close write can never leave a higher-revision
        // stripped shell shadowing the full IndexedDB save on reload.
        if (await awaitIdbSave()) {
          if (writeGeneration !== idbWriteGeneration) {
            return false;
          }
          const current = isStillCurrent();
          if (current && storage) {
            tryCommitLocalTiers(
              [
                () => ({
                  ...idbStateRecord,
                  syncRevision: committedRevision,
                  localStorageCompacted: true,
                }),
              ],
              'save localStorage',
            );
          }
          await finalizeCommit(current);
          return true;
        }

        if (idbConflictDetected || !isStillCurrent()) {
          return false;
        }

        if (isDeferredUnloadClearedCheck) {
          emitStorageClearedConflict();
          return false;
        }

        if (
          storage &&
          tryCommitLocalTiers(
            [() => buildPayload(), ...sharedCompactTiers],
            'save hydrated fallback',
          )
        ) {
          await finalizeCommit();
          return true;
        }

        return false;
      }

      const deferLocalWriteForIdbGuard =
        isSyncUnload && hasIndexedDb && !options?.force && effectiveExpectedRevision !== undefined;

      let localSaved =
        storage && !deferLocalWriteForIdbGuard
          ? tryCommitLocalTiers(buildNonHydratedLocalTiers(committedRevision), 'save localStorage')
          : false;

      const idbSaved = await awaitIdbSave();
      if (idbConflictDetected) {
        return false;
      }
      if (
        deferLocalWriteForIdbGuard &&
        !idbSaved &&
        isStillCurrent() &&
        isDeferredUnloadClearedCheck
      ) {
        emitStorageClearedConflict();
        return false;
      }
      if (deferLocalWriteForIdbGuard && isStillCurrent() && storage) {
        localSaved = tryCommitLocalTiers(
          buildNonHydratedLocalTiers(committedRevision),
          'save localStorage',
        );
      }
      const savedAny = localSaved || idbSaved;
      if (savedAny && writeGeneration === idbWriteGeneration) {
        await finalizeCommit(isStillCurrent());
      }
      return savedAny;
    } finally {
      if (inFlightEntry) {
        activeInFlightWrites.delete(inFlightEntry);
      }
    }
  };

  return run().then(
    (ok) => {
      resolveOwnOutcome(ok);
      return ok;
    },
    (err) => {
      resolveOwnOutcome(false);
      throw err;
    },
  );
}

const IDB_DB_NAME = 'fm27_command_hub_idb';
const IDB_STORE_NAME = 'hub_state';

// Last-persisted hydratedFmSave reference, scoped to the active window.indexedDB
// instance via the shared connection manager's factory-reset hook so test mocks
// stay isolated.
let lastPersistedHydratedRef: HydratedSaveState | null | undefined = undefined;

const fm27IdbConnection = createIndexedDbConnectionManager({
  dbName: IDB_DB_NAME,
  version: 1,
  getFactory: resolveIndexedDbFactory,
  onFactoryReset: () => {
    lastPersistedHydratedRef = undefined;
    activeInFlightWrites.clear();
    pendingForceHydratedWriteGeneration = -1;
    latestSaveOutcome = null;
  },
  onUpgradeNeeded: (db) => {
    if (!db.objectStoreNames.contains(IDB_STORE_NAME)) {
      db.createObjectStore(IDB_STORE_NAME);
    }
  },
  evictOnAnyError: true,
  evictOnRetryFailure: true,
});

interface InFlightCampaignWrite {
  writeGeneration: number;
  expectedRevision: number | undefined;
  nextRevision: number;
  committedRevision?: number;
  idbWritePromise: Promise<boolean>;
}

const activeInFlightWrites = new Set<InFlightCampaignWrite>();

interface IdbRevisionGuard {
  expectedRevision: number | undefined;
  initialExpectedRevision: number;
  localRevision: number;
  highestInFlightRevision: number;
  overlappingWrites?: ReadonlyArray<InFlightCampaignWrite>;
  force: boolean;
  onConflict?: (conflict: SaveRevisionConflict) => void;
  onCommittedRevision?: (revision: number) => void;
}

interface QueuedIdbWrite {
  stateRecord: FmHubPersistedState;
  hydratedRef: HydratedSaveState | null;
  buildHydratedForIdb?: () => HydratedSaveState | null;
  forceHydratedWrite?: boolean;
  preserveExistingHydratedSave?: boolean;
  syncUnload?: boolean;
  revisionGuard?: IdbRevisionGuard;
  onIdbCommitted?: (revision: number) => void;
}

// Latest-wins serialized IndexedDB write queue so rapid UI state changes never
// race overlapping IDB transactions or write stale snapshots out of order.
let activeIdbWritePromise: Promise<void> | null = null;
let queuedIdbWrite: QueuedIdbWrite | null = null;
let queuedIdbPayloadGeneration = 0;
let queuedIdbWaiters: Array<(ok: boolean) => void> = [];
let idbWriteGeneration = 0;
let localWriteSequence = 0;
let pendingForceHydratedWriteGeneration = -1;
let latestSaveOutcome: {
  writeGeneration: number;
  writeSeq: number;
  promise: Promise<boolean>;
} | null = null;

async function awaitSupersedingOutcome(
  writeGeneration: number,
  writeSeq: number,
): Promise<boolean> {
  const superseding = latestSaveOutcome;
  if (
    superseding &&
    superseding.writeGeneration === writeGeneration &&
    superseding.writeSeq > writeSeq
  ) {
    const ok = await superseding.promise.catch(() => false);
    return writeGeneration === idbWriteGeneration ? ok : false;
  }
  return false;
}

function enqueueIndexedDbStateWrite(
  stateRecord: FmHubPersistedState,
  hydratedRef: HydratedSaveState | null,
  buildHydratedForIdb?: () => HydratedSaveState | null,
  forceHydratedWrite = false,
  preserveExistingHydratedSave = false,
  syncUnload = false,
  revisionGuard?: IdbRevisionGuard,
  onIdbCommitted?: (revision: number) => void,
): Promise<boolean> {
  const gen = idbWriteGeneration;
  const mergedForceHydratedWrite =
    Boolean(forceHydratedWrite) ||
    (queuedIdbWrite !== null &&
      queuedIdbPayloadGeneration === gen &&
      Boolean(queuedIdbWrite.forceHydratedWrite));
  queuedIdbWrite = {
    stateRecord,
    hydratedRef,
    buildHydratedForIdb,
    forceHydratedWrite: mergedForceHydratedWrite,
    preserveExistingHydratedSave:
      Boolean(preserveExistingHydratedSave) && !mergedForceHydratedWrite,
    syncUnload,
    revisionGuard,
    onIdbCommitted,
  };
  queuedIdbPayloadGeneration = gen;
  return new Promise<boolean>((resolve) => {
    queuedIdbWaiters.push(resolve);
    if (activeIdbWritePromise) return;

    const drain = async () => {
      try {
        while (queuedIdbWrite !== null) {
          const nextWrite = queuedIdbWrite;
          const nextGeneration = queuedIdbPayloadGeneration;
          const waiters = queuedIdbWaiters;
          queuedIdbWrite = null;
          queuedIdbWaiters = [];

          // Compare the payload's own generation: a save enqueued after a clear
          // bumped the generation is fresh state and must still be written.
          let ok = false;
          if (nextGeneration === idbWriteGeneration) {
            try {
              ok = await saveSplitFmStateToIndexedDb(
                nextWrite.stateRecord,
                nextWrite.hydratedRef,
                nextWrite.buildHydratedForIdb,
                Boolean(nextWrite.forceHydratedWrite),
                nextGeneration,
                Boolean(nextWrite.preserveExistingHydratedSave),
                nextWrite.syncUnload ? fm27IdbConnection.getCachedDb() : null,
                nextWrite.revisionGuard,
                nextWrite.onIdbCommitted,
              );
            } catch {
              ok = false;
            }
          }
          for (const w of waiters) w(ok);
        }
      } finally {
        activeIdbWritePromise = null;
      }
    };

    activeIdbWritePromise = drain();
  });
}

async function cancelAndDrainQueuedIdbWrites(): Promise<void> {
  idbWriteGeneration += 1;
  pendingForceHydratedWriteGeneration = -1;
  latestSaveOutcome = null;
  activeInFlightWrites.clear();
  queuedIdbWrite = null;
  const waiters = queuedIdbWaiters.splice(0);
  for (const w of waiters) w(false);
  if (activeIdbWritePromise) {
    await activeIdbWritePromise.catch(() => {});
  }
}

type SaveCacheDbQuotaModule = Pick<
  typeof import('./saveCacheDb'),
  'MAX_CACHED_SAVES' | 'evictOldestCachedSavesForQuota' | 'runWithSaveCacheDb'
>;

const defaultSaveCacheDbLoader = (): Promise<SaveCacheDbQuotaModule> => import('./saveCacheDb');
let saveCacheDbLoaderForQuota: () => Promise<SaveCacheDbQuotaModule> = defaultSaveCacheDbLoader;

export function setSaveCacheDbLoaderForTests(
  loader: (() => Promise<SaveCacheDbQuotaModule>) | null,
): void {
  saveCacheDbLoaderForQuota = loader ?? defaultSaveCacheDbLoader;
}

async function saveSplitFmStateToIndexedDb(
  stateRecord: FmHubPersistedState,
  hydratedRef: HydratedSaveState | null,
  buildHydratedForIdb?: () => HydratedSaveState | null,
  forceHydratedWrite = false,
  expectedGeneration?: number,
  preserveExistingHydratedSave = false,
  syncDb?: IDBDatabase | null,
  revisionGuard?: IdbRevisionGuard,
  onIdbCommitted?: (revision: number) => void,
): Promise<boolean> {
  const isCancelled = () =>
    expectedGeneration !== undefined && expectedGeneration !== idbWriteGeneration;
  if (isCancelled()) {
    return false;
  }
  const skipHydratedDelete =
    preserveExistingHydratedSave && !forceHydratedWrite && hydratedRef === null;
  const hydratedChanged =
    !skipHydratedDelete &&
    (forceHydratedWrite ||
      lastPersistedHydratedRef === undefined ||
      hydratedRef !== lastPersistedHydratedRef);
  const hydratedToWrite = hydratedChanged
    ? hydratedRef
      ? buildHydratedForIdb
        ? buildHydratedForIdb()
        : hydratedRef
      : null
    : undefined;
  const recordWithoutInlineHydrated: FmHubPersistedState =
    stateRecord.hydratedFmSave !== null ? { ...stateRecord, hydratedFmSave: null } : stateRecord;
  const shouldGuardRevision = Boolean(
    revisionGuard && !revisionGuard.force && revisionGuard.expectedRevision !== undefined,
  );

  // Transaction settlement codes: 0 = error, 1 = committed, 2 = quota exceeded, 3 = revision conflict.
  const runTx = (db: IDBDatabase): Promise<0 | 1 | 2 | 3> => {
    const tx = db.transaction(IDB_STORE_NAME, 'readwrite');
    const store = tx.objectStore(IDB_STORE_NAME);
    let wroteRecords = false;
    const writeRecords = (recordToPut: FmHubPersistedState) => {
      wroteRecords = true;
      store.put(recordToPut, FM27_STORAGE_KEY);
      if (hydratedChanged) {
        if (hydratedToWrite) store.put(hydratedToWrite, FM27_HYDRATED_SAVE_KEY);
        else store.delete(FM27_HYDRATED_SAVE_KEY);
      }
    };

    return new Promise<0 | 1 | 2 | 3>((resolve) => {
      let settled = false;
      let committedRev: number | undefined;
      let conflictDetected = false;
      const finish = (code: 0 | 1 | 2 | 3) => {
        if (settled) return;
        settled = true;
        resolve(code);
      };

      tx.oncomplete = () => {
        if (conflictDetected) {
          finish(3);
          return;
        }
        const finalCommittedRev = committedRev ?? recordWithoutInlineHydrated.syncRevision;
        if (wroteRecords && !isCancelled() && finalCommittedRev !== undefined) {
          if (committedRev !== undefined) {
            revisionGuard?.onCommittedRevision?.(committedRev);
          }
          onIdbCommitted?.(finalCommittedRev);
        }
        finish(1);
      };
      tx.onerror = tx.onabort = (event) => {
        if (conflictDetected) {
          finish(3);
          return;
        }
        finish(isQuotaExceededError(getIdbTransactionError(tx, event)) ? 2 : 0);
      };

      if (!shouldGuardRevision) {
        writeRecords(recordWithoutInlineHydrated);
        return;
      }

      const guard = revisionGuard!;
      const expectedRev = guard.expectedRevision!;
      const getReq = store.get(FM27_STORAGE_KEY);
      getReq.onsuccess = () => {
        if (isCancelled()) {
          finish(0);
          return;
        }
        const idbMeta = isPlainObject(getReq.result) ? revFrom(getReq.result) : emptyRev();
        const idbRevision = idbMeta.revision;
        let reconciledExpectedRev = expectedRev;
        if (guard.overlappingWrites) {
          for (const entry of guard.overlappingWrites) {
            if (
              entry.committedRevision !== undefined &&
              entry.committedRevision > reconciledExpectedRev &&
              entry.committedRevision <= idbRevision
            ) {
              reconciledExpectedRev = entry.committedRevision;
            }
          }
        }
        if (idbRevision > reconciledExpectedRev) {
          conflictDetected = true;
          guard.onConflict?.({
            expectedRevision: guard.initialExpectedRevision,
            storedRevision: idbRevision,
            storedSyncedAt: idbMeta.syncedAt,
            reason: 'newer_revision',
          });
          finish(3);
          return;
        }
        if (idbRevision === 0 && guard.localRevision === 0 && reconciledExpectedRev > 0) {
          conflictDetected = true;
          guard.onConflict?.({
            expectedRevision: guard.initialExpectedRevision,
            storedRevision: 0,
            storedSyncedAt: null,
            reason: 'storage_cleared',
          });
          finish(3);
          return;
        }
        committedRev =
          Math.max(idbRevision, reconciledExpectedRev, guard.highestInFlightRevision) + 1;
        const guardedRecord: FmHubPersistedState =
          committedRev !== recordWithoutInlineHydrated.syncRevision
            ? { ...recordWithoutInlineHydrated, syncRevision: committedRev }
            : recordWithoutInlineHydrated;
        writeRecords(guardedRecord);
      };
      getReq.onerror = (event) => {
        finish(isQuotaExceededError(getIdbTransactionError(tx, event)) ? 2 : 0);
      };
    });
  };

  const attempt = (): Promise<0 | 1 | 2 | 3> =>
    fm27IdbConnection.runWithDb((db) => {
      if (isCancelled()) return Promise.resolve(0);
      try {
        return runTx(db);
      } catch (err) {
        if (isInvalidStateError(err)) return Promise.reject(err);
        const quota = isQuotaExceededError(err);
        if (!quota) fm27IdbConnection.evict();
        return Promise.resolve(quota ? 2 : 0);
      }
    }, 0);

  let firstPromise: Promise<0 | 1 | 2 | 3> | null = null;
  if (syncDb) {
    try {
      firstPromise = runTx(syncDb);
    } catch (err) {
      if (isInvalidStateError(err) || !isQuotaExceededError(err)) fm27IdbConnection.evict();
    }
  }

  const first = await (firstPromise ?? attempt());
  let ok = first === 1 && !isCancelled();
  if (first === 2 && !isCancelled()) {
    let evicted = 0;
    try {
      const { MAX_CACHED_SAVES, evictOldestCachedSavesForQuota, runWithSaveCacheDb } =
        await saveCacheDbLoaderForQuota();
      if (!isCancelled()) {
        evicted = await runWithSaveCacheDb(
          (cacheDb) =>
            evictOldestCachedSavesForQuota(cacheDb, undefined, MAX_CACHED_SAVES, {
              preserveHistory: true,
            }),
          0,
        );
      }
    } catch {
      evicted = 0;
    }
    if (evicted > 0 && !isCancelled()) {
      ok = (await attempt()) === 1 && !isCancelled();
    }
  }
  if (ok) {
    if (hydratedChanged) lastPersistedHydratedRef = hydratedRef;
  } else if (forceHydratedWrite) {
    lastPersistedHydratedRef = undefined;
  }
  return ok;
}

function runFm27IdbTx<T>(
  fallback: T,
  executor: (db: IDBDatabase, resolve: (value: T) => void) => void,
): Promise<T> {
  return fm27IdbConnection.runWithDb(
    (db) =>
      new Promise<T>((resolve, reject) => {
        try {
          executor(db, resolve);
        } catch (err) {
          if (isInvalidStateError(err)) {
            reject(err);
            return;
          }
          fm27IdbConnection.evict();
          resolve(fallback);
        }
      }),
    fallback,
  );
}

/**
 * Lightweight IndexedDB revision read that inspects only the `FM27_STORAGE_KEY`
 * record (never deserializing `FM27_HYDRATED_SAVE_KEY`).
 */
async function readStoredCampaignRevisionFromIndexedDb(): Promise<{
  revision: number;
  syncedAt: string | null;
}> {
  const empty = emptyRev();
  return runFm27IdbTx(empty, (db, resolve) => {
    const tx = db.transaction(IDB_STORE_NAME, 'readonly');
    const req = tx.objectStore(IDB_STORE_NAME).get(FM27_STORAGE_KEY);
    req.onsuccess = () => resolve(isPlainObject(req.result) ? revFrom(req.result) : empty);
    req.onerror = tx.onabort = () => resolve(empty);
  });
}

/**
 * Reads the highest persisted campaign revision and timestamp across both
 * `localStorage` and the lightweight `FM27_STORAGE_KEY` record in IndexedDB.
 */
export async function readLatestStoredCampaignRevision(
  storage?: Pick<Storage, 'getItem'> | null,
): Promise<{ revision: number; syncedAt: string | null }> {
  const local = readStoredCampaignRevision(storage);
  const idb = await readStoredCampaignRevisionFromIndexedDb();
  if (idb.revision !== local.revision) {
    return idb.revision > local.revision ? idb : local;
  }
  return {
    revision: local.revision,
    syncedAt:
      local.syncedAt && idb.syncedAt
        ? idb.syncedAt > local.syncedAt
          ? idb.syncedAt
          : local.syncedAt
        : (local.syncedAt ?? idb.syncedAt),
  };
}

export async function savePersistedFmStateToIndexedDb(
  payload: FmHubPersistedState,
): Promise<boolean> {
  return enqueueIndexedDbStateWrite(payload, payload.hydratedFmSave ?? null, undefined, true);
}

export async function loadPersistedFmStateFromIndexedDb(): Promise<FmHubPersistedState | null> {
  return runFm27IdbTx<FmHubPersistedState | null>(null, (db, resolve) => {
    const tx = db.transaction(IDB_STORE_NAME, 'readonly');
    const store = tx.objectStore(IDB_STORE_NAME);
    const stateReq = store.get(FM27_STORAGE_KEY);
    const hydratedReq = store.get(FM27_HYDRATED_SAVE_KEY);

    let pending = 2;
    let rawState: unknown;
    let rawHydrated: unknown;

    const tryComplete = () => {
      if (--pending > 0) return;
      if (!rawState || typeof rawState !== 'object') {
        resolve(null);
        return;
      }
      const migrated = migratePersistedState(
        rawHydrated != null
          ? { ...(rawState as Record<string, unknown>), hydratedFmSave: rawHydrated }
          : rawState,
      );
      if (migrated) lastPersistedHydratedRef = migrated.hydratedFmSave ?? null;
      resolve(migrated);
    };

    stateReq.onsuccess = () => {
      rawState = stateReq.result;
      tryComplete();
    };
    hydratedReq.onsuccess = () => {
      rawHydrated = hydratedReq.result;
      tryComplete();
    };
    stateReq.onerror = tx.onabort = () => resolve(null);
    hydratedReq.onerror = tryComplete;
  });
}

export async function clearPersistedFmStateFromIndexedDb(): Promise<boolean> {
  await cancelAndDrainQueuedIdbWrites();
  lastPersistedHydratedRef = undefined;
  if (!resolveIndexedDbFactory()) return true;
  return runFm27IdbTx<boolean>(false, (db, resolve) => {
    const tx = db.transaction(IDB_STORE_NAME, 'readwrite');
    const store = tx.objectStore(IDB_STORE_NAME);
    store.delete(FM27_STORAGE_KEY);
    store.delete(FM27_HYDRATED_SAVE_KEY);
    tx.oncomplete = () => resolve(true);
    tx.onerror = tx.onabort = () => resolve(false);
  });
}

/**
 * Completely wipe stored save memory to return to clean "Awaiting .fm Save" state.
 */
export async function clearPersistedFmState(): Promise<boolean> {
  localWriteSequence += 1;
  const localCleared = clearCoreLocalStorageFallback();
  let idbCleared = false;
  try {
    idbCleared = await clearPersistedFmStateFromIndexedDb();
  } catch (err) {
    warnStorage('clear IndexedDB', err);
  }
  for (const storeId of [
    'campaign',
    'trackedTargets',
    ...(Object.keys(COMPANION_STORE_KEYS) as CompanionStoreKeyId[]),
  ] as const) {
    await notifyCrossTab(storeId, { revision: 0, action: 'clear' });
  }
  return localCleared && idbCleared;
}

function loadRecruitmentTargetList(
  key: string,
  label: string,
  storage: ReadonlyStorage | null,
): RecruitmentTarget[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(key);
    const parsed = raw ? JSON.parse(raw) : null;
    return Array.isArray(parsed)
      ? parsed.filter((item): item is RecruitmentTarget => isPlainObject(item) && isStr(item.name))
      : [];
  } catch (err) {
    warnStorage(`load ${label}`, err);
    return [];
  }
}

/**
 * Load persisted tracked Scouted Shortlist targets from storage.
 */
export function loadTrackedScoutTargets(
  storage: ReadonlyStorage | null = resolveBrowserStorage(),
): RecruitmentTarget[] {
  return loadRecruitmentTargetList(FM27_TRACKED_TARGETS_KEY, 'tracked scout targets', storage);
}

function saveRecruitmentTargetList(
  key: string,
  storeId: 'trackedTargets' | 'importedScoutingTargets',
  label: string,
  targets: RecruitmentTarget[],
  storage: Pick<StorageLike, 'setItem'> | null,
  silentCrossTab?: boolean,
): StorageWriteResult {
  const result = writeJsonStorage(key, targets, storage);
  if (result.ok) {
    if (!silentCrossTab && !isMemoryStorage(storage)) {
      void notifyCrossTab(storeId);
    }
  } else if (!result.unavailable) {
    warnStorage(`save ${label}`);
  }
  return result;
}

/**
 * Save tracked Scouted Shortlist targets to storage.
 */
export function saveTrackedScoutTargets(
  targets: RecruitmentTarget[],
  storage: Pick<StorageLike, 'setItem'> | null = resolveBrowserStorage(),
  options?: { silentCrossTab?: boolean },
): boolean {
  return saveRecruitmentTargetList(
    FM27_TRACKED_TARGETS_KEY,
    'trackedTargets',
    'tracked scout targets',
    targets,
    storage,
    options?.silentCrossTab,
  ).ok;
}

const findScoutTargetIndex = (
  targets: RecruitmentTarget[],
  target: Pick<RecruitmentTarget, 'uid' | 'name'>,
): number => {
  const normName = target.name.trim().toLowerCase();
  return targets.findIndex(
    (t) =>
      (typeof target.uid === 'number' && target.uid > 0 && t.uid === target.uid) ||
      t.name.trim().toLowerCase() === normName,
  );
};

export function isScoutTargetTracked(
  targets: RecruitmentTarget[],
  target: Pick<RecruitmentTarget, 'uid' | 'name'>,
): boolean {
  return findScoutTargetIndex(targets, target) >= 0;
}

/**
 * Toggle a scouted target in the persisted Shortlist.
 * Returns the updated list and whether the target is now tracked (`true`) or untracked (`false`).
 */
export function toggleTrackedScoutTarget(
  target: RecruitmentTarget,
  currentList?: RecruitmentTarget[],
  storage: StorageLike | null = resolveBrowserStorage(),
): { targets: RecruitmentTarget[]; tracked: boolean } {
  const existing = Array.isArray(currentList) ? currentList : loadTrackedScoutTargets(storage);
  const matchIdx = findScoutTargetIndex(existing, target);
  const tracked = matchIdx < 0;
  const next = tracked ? [target, ...existing] : existing.filter((_, idx) => idx !== matchIdx);
  saveTrackedScoutTargets(next, storage);
  return { targets: next, tracked };
}

/**
 * Load persisted scouting view import targets from storage.
 */
export function loadImportedScoutingTargets(
  storage: ReadonlyStorage | null = resolveBrowserStorage(),
): RecruitmentTarget[] {
  return loadRecruitmentTargetList(
    FM27_IMPORTED_SCOUTING_TARGETS_KEY,
    'imported scouting targets',
    storage,
  );
}

/**
 * Save scouting view import targets to storage.
 */
export function saveImportedScoutingTargets(
  targets: RecruitmentTarget[],
  storage: Pick<StorageLike, 'setItem'> | null = resolveBrowserStorage(),
): StorageWriteResult {
  return saveRecruitmentTargetList(
    FM27_IMPORTED_SCOUTING_TARGETS_KEY,
    'importedScoutingTargets',
    'imported scouting targets',
    targets,
    storage,
  );
}

export type {
  BackupImportErrorCode,
  CommitFmStateBackupResult,
  ParsedFmStateBackup,
  ParseFmStateBackupResult,
} from './fmBackup';
