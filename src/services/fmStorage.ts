/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  MatchLogEntry,
  PlayerRecord,
  RecruitmentCase,
  ShortlistRecord,
  StaffRecord,
} from '../types/fm27';
import { RecruitmentTarget } from '../types/fmSave';
import { HydratedSaveState } from '../utils/fmSaveHydrator';
import { isIndexedDbSnapshotNewer } from '../utils/persistedStateRecency';
import type { SaveHistoryPoint } from './saveCache';

import { FormationPresetKey } from '../utils/bestXiSolver';
import type { WeeklyTrainingDay, WeeklyTrainingSlot } from '../utils/trainingPlanner';

export const FM27_STORAGE_KEY = 'fm27_command_hub_state_v1';
export const FM27_HYDRATED_SAVE_KEY = 'fm27_command_hub_hydrated_save_v1';
export const FM27_PREVIOUS_KEY = 'fm27_command_hub_prev_snapshot_v1';
export const FM27_TRACKED_TARGETS_KEY = 'fm27_command_hub_tracked_targets_v1';
export const CURRENT_SCHEMA_VERSION = 3;
export const BACKUP_FORMAT_VERSION = 2;

export interface PersistedCustomSlot {
  slotId: string;
  playerId?: string | null;
  ipRole: string;
  oopRole: string;
}

export type PersistedCustomSlotsByShape = Partial<
  Record<FormationPresetKey, PersistedCustomSlot[]>
>;

export interface CustomTacticPreset {
  id: string;
  name: string;
  shape: FormationPresetKey;
  slots: PersistedCustomSlot[];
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
  importedTrainingSchedule?: PersistedImportedTrainingSchedule | null;
  applyToAnalystOnly?: boolean;
  archivedSaveSnapshots?: ArchivedSaveSnapshot[];
  /** Set true only when localStorage required quota compaction so full IndexedDB upgrades it on reload. */
  localStorageCompacted?: boolean;
}

export interface FmHubPreviousSnapshot {
  saveDate: string;
  savedAt: string;
  playersCount: number;
  matchesCount: number;
  playersSnapshot: Array<{
    name: string;
    position: string;
    goals: number;
    assists: number;
    minutes: number;
    rating: number | null;
    attributes: PlayerRecord['attributes'];
  }>;
}

export interface StateSchemaValidationResult {
  valid: boolean;
  errors: string[];
}

const VALID_SHAPES = new Set<string>(['4-3-3 DM Wide', '4-2-3-1 DM AM Wide', '4-4-2', '3-4-2-1']);

function isValidPersistedCustomSlot(slot: unknown): slot is PersistedCustomSlot {
  return (
    Boolean(slot) &&
    typeof slot === 'object' &&
    !Array.isArray(slot) &&
    typeof (slot as PersistedCustomSlot).slotId === 'string' &&
    typeof (slot as PersistedCustomSlot).ipRole === 'string' &&
    typeof (slot as PersistedCustomSlot).oopRole === 'string'
  );
}

function isValidTrainingSlot(slot: unknown): slot is WeeklyTrainingSlot {
  return (
    Boolean(slot) &&
    typeof slot === 'object' &&
    !Array.isArray(slot) &&
    typeof (slot as WeeklyTrainingSlot).label === 'string' &&
    typeof (slot as WeeklyTrainingSlot).category === 'string' &&
    typeof (slot as WeeklyTrainingSlot).intensity === 'string'
  );
}

function isValidTrainingDay(day: unknown): day is WeeklyTrainingDay {
  if (!day || typeof day !== 'object' || Array.isArray(day)) return false;
  const candidate = day as Partial<WeeklyTrainingDay>;
  return (
    typeof candidate.dayIndex === 'number' &&
    typeof candidate.dayShort === 'string' &&
    typeof candidate.dayFull === 'string' &&
    Array.isArray(candidate.slots) &&
    candidate.slots.length === 3 &&
    candidate.slots.every(isValidTrainingSlot)
  );
}

function isValidCustomTacticPreset(preset: unknown): preset is CustomTacticPreset {
  if (!preset || typeof preset !== 'object' || Array.isArray(preset)) return false;
  const candidate = preset as Partial<CustomTacticPreset>;
  return (
    typeof candidate.id === 'string' &&
    candidate.id.trim().length > 0 &&
    typeof candidate.name === 'string' &&
    candidate.name.trim().length > 0 &&
    typeof candidate.shape === 'string' &&
    VALID_SHAPES.has(candidate.shape) &&
    Array.isArray(candidate.slots) &&
    candidate.slots.every(isValidPersistedCustomSlot)
  );
}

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
    cleaned.push({
      id,
      name: entry.name.trim().slice(0, 32),
      shape: entry.shape,
      slots: entry.slots.map((slot) => ({
        slotId: slot.slotId,
        ipRole: slot.ipRole,
        oopRole: slot.oopRole,
        ...(slot.playerId !== undefined ? { playerId: slot.playerId } : {}),
      })),
    });
    if (cleaned.length >= MAX_CUSTOM_TACTIC_PRESETS) break;
  }
  return cleaned.length > 0 ? cleaned : createDefaultTacticPresets(fallbackShape, fallbackSlots);
}

export function resolveActiveTacticPresetId(
  presets: ReadonlyArray<CustomTacticPreset>,
  rawActiveId: unknown,
): string {
  if (typeof rawActiveId === 'string') {
    const trimmed = rawActiveId.trim();
    if (trimmed && presets.some((preset) => preset.id === trimmed)) {
      return trimmed;
    }
  }
  return presets[0]?.id ?? 'home';
}

export function normalizeCustomSlotsByShape(raw: unknown): PersistedCustomSlotsByShape {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {};
  }
  const result: PersistedCustomSlotsByShape = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!VALID_SHAPES.has(key) || !Array.isArray(value)) continue;
    const cleaned = value.filter(isValidPersistedCustomSlot).map((slot) => ({
      slotId: slot.slotId,
      ipRole: slot.ipRole,
      oopRole: slot.oopRole,
      ...(slot.playerId !== undefined ? { playerId: slot.playerId } : {}),
    }));
    if (cleaned.length > 0) {
      result[key as FormationPresetKey] = cleaned;
    }
  }
  return result;
}

export function normalizeImportedTrainingSchedule(
  raw: unknown,
): PersistedImportedTrainingSchedule | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }
  const candidate = raw as Partial<PersistedImportedTrainingSchedule>;
  if (typeof candidate.sourceLabel !== 'string' || !Array.isArray(candidate.days)) {
    return null;
  }
  const validDays = candidate.days.filter(isValidTrainingDay).map((day) => ({
    dayIndex: day.dayIndex,
    dayShort: day.dayShort,
    dayFull: day.dayFull,
    ...(day.dateLabel ? { dateLabel: day.dateLabel } : {}),
    ...(day.fixtureContext ? { fixtureContext: day.fixtureContext } : {}),
    ...(day.directive ? { directive: day.directive } : {}),
    slots: [
      {
        label: day.slots[0].label,
        category: day.slots[0].category,
        intensity: day.slots[0].intensity,
      },
      {
        label: day.slots[1].label,
        category: day.slots[1].category,
        intensity: day.slots[1].intensity,
      },
      {
        label: day.slots[2].label,
        category: day.slots[2].category,
        intensity: day.slots[2].intensity,
      },
    ] as [WeeklyTrainingSlot, WeeklyTrainingSlot, WeeklyTrainingSlot],
  }));
  if (validDays.length === 0) return null;
  return {
    sourceLabel: candidate.sourceLabel,
    days: validDays,
  };
}

/**
 * Validates raw persisted or imported JSON against the FM27 Command Hub v1/v2 schema.
 */
export function validateStateSchema(raw: unknown): StateSchemaValidationResult {
  const errors: string[] = [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { valid: false, errors: ['Root payload must be a JSON object'] };
  }

  const obj = raw as Record<string, unknown>;
  if (!Array.isArray(obj.players)) {
    errors.push('Missing or invalid "players" array');
  }
  if (!Array.isArray(obj.matches)) {
    errors.push('Missing or invalid "matches" array');
  }
  if (
    obj.schemaVersion !== undefined &&
    (typeof obj.schemaVersion !== 'number' ||
      !Number.isInteger(obj.schemaVersion) ||
      obj.schemaVersion < 1)
  ) {
    errors.push('Invalid "schemaVersion" (must be a positive integer)');
  }
  if (
    obj.activeShape !== undefined &&
    (typeof obj.activeShape !== 'string' || !VALID_SHAPES.has(obj.activeShape))
  ) {
    errors.push(`Unsupported "activeShape": ${String(obj.activeShape)}`);
  }
  if (obj.customSlots !== undefined) {
    if (!Array.isArray(obj.customSlots)) {
      errors.push('"customSlots" must be an array');
    } else {
      for (const slot of obj.customSlots) {
        if (!isValidPersistedCustomSlot(slot)) {
          errors.push('Each entry in "customSlots" must have string slotId, ipRole, and oopRole');
          break;
        }
      }
    }
  }
  if (obj.customSlotsByShape !== undefined) {
    if (
      !obj.customSlotsByShape ||
      typeof obj.customSlotsByShape !== 'object' ||
      Array.isArray(obj.customSlotsByShape)
    ) {
      errors.push('"customSlotsByShape" must be an object');
    } else {
      for (const [shapeKey, slots] of Object.entries(
        obj.customSlotsByShape as Record<string, unknown>,
      )) {
        if (!VALID_SHAPES.has(shapeKey)) {
          errors.push(`Unsupported shape key in "customSlotsByShape": ${shapeKey}`);
          break;
        }
        if (!Array.isArray(slots) || !slots.every(isValidPersistedCustomSlot)) {
          errors.push(
            `Each entry in "customSlotsByShape.${shapeKey}" must have string slotId, ipRole, and oopRole`,
          );
          break;
        }
      }
    }
  }
  if (obj.customTacticPresets !== undefined) {
    if (!Array.isArray(obj.customTacticPresets)) {
      errors.push('"customTacticPresets" must be an array');
    } else {
      for (const preset of obj.customTacticPresets) {
        if (!isValidCustomTacticPreset(preset)) {
          errors.push(
            'Each entry in "customTacticPresets" must have non-empty string id and name, supported shape, and valid slots array',
          );
          break;
        }
      }
    }
  }
  if (
    obj.activeTacticPresetId !== undefined &&
    (typeof obj.activeTacticPresetId !== 'string' || obj.activeTacticPresetId.trim().length === 0)
  ) {
    errors.push('"activeTacticPresetId" must be a non-empty string');
  }
  if (obj.importedTrainingSchedule !== undefined && obj.importedTrainingSchedule !== null) {
    if (
      typeof obj.importedTrainingSchedule !== 'object' ||
      Array.isArray(obj.importedTrainingSchedule)
    ) {
      errors.push('"importedTrainingSchedule" must be an object or null');
    } else {
      const sched = obj.importedTrainingSchedule as Record<string, unknown>;
      if (typeof sched.sourceLabel !== 'string') {
        errors.push('"importedTrainingSchedule.sourceLabel" must be a string');
      }
      if (
        !Array.isArray(sched.days) ||
        sched.days.length === 0 ||
        !sched.days.every(isValidTrainingDay)
      ) {
        errors.push(
          '"importedTrainingSchedule.days" must be a non-empty array of valid 3-slot training days',
        );
      }
    }
  }
  if (obj.applyToAnalystOnly !== undefined && typeof obj.applyToAnalystOnly !== 'boolean') {
    errors.push('"applyToAnalystOnly" must be a boolean');
  }
  if (obj.archivedSaveSnapshots !== undefined && !Array.isArray(obj.archivedSaveSnapshots)) {
    errors.push('"archivedSaveSnapshots" must be an array');
  }

  return { valid: errors.length === 0, errors };
}

/**
 * Migrates v1 or v2 (or partial v3) persisted state cleanly to schemaVersion 3
 * without losing any existing fields including customSlotsByShape.
 */
export function migratePersistedState(raw: unknown): FmHubPersistedState | null {
  const validation = validateStateSchema(raw);
  if (!validation.valid) return null;

  const parsed = raw as Partial<FmHubPersistedState>;
  const activeShape: FormationPresetKey =
    parsed.activeShape && VALID_SHAPES.has(parsed.activeShape)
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

  const archivedSaveSnapshots: ArchivedSaveSnapshot[] = Array.isArray(parsed.archivedSaveSnapshots)
    ? parsed.archivedSaveSnapshots.filter(
        (snap): snap is ArchivedSaveSnapshot =>
          Boolean(snap) && typeof snap.id === 'string' && typeof snap.saveDate === 'string',
      )
    : [];

  return {
    version: typeof parsed.version === 'number' ? parsed.version : 1,
    schemaVersion: CURRENT_SCHEMA_VERSION,
    lastSyncedAt:
      typeof parsed.lastSyncedAt === 'string' ? parsed.lastSyncedAt : new Date().toISOString(),
    saveDate: typeof parsed.saveDate === 'string' ? parsed.saveDate : '--',
    nextFixture: typeof parsed.nextFixture === 'string' ? parsed.nextFixture : '--',
    leagueStandingSub:
      typeof parsed.leagueStandingSub === 'string' ? parsed.leagueStandingSub : '--',
    wageSpend: typeof parsed.wageSpend === 'string' ? parsed.wageSpend : '--',
    balance: typeof parsed.balance === 'string' ? parsed.balance : '--',
    clubName: parsed.clubName,
    players: Array.isArray(parsed.players) ? parsed.players : [],
    matches: Array.isArray(parsed.matches) ? parsed.matches : [],
    staff: Array.isArray(parsed.staff) ? parsed.staff : [],
    recruitmentCases: Array.isArray(parsed.recruitmentCases) ? parsed.recruitmentCases : [],
    shortlists: Array.isArray(parsed.shortlists) ? parsed.shortlists : [],
    hydratedFmSave: parsed.hydratedFmSave ?? null,
    activeShape,
    customSlots,
    ...(Object.keys(customSlotsByShape).length > 0 ? { customSlotsByShape } : {}),
    customTacticPresets,
    activeTacticPresetId,
    ...(importedTrainingSchedule ? { importedTrainingSchedule } : {}),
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
  if (typeof window === 'undefined' || !window.localStorage) {
    return null;
  }

  try {
    const raw = window.localStorage.getItem(FM27_STORAGE_KEY);
    if (!raw) return null;

    const parsed = JSON.parse(raw);
    return migratePersistedState(parsed);
  } catch (err) {
    console.warn('Failed to load persisted FM27 state from localStorage:', err);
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
export async function savePersistedFmState(
  state: Omit<FmHubPersistedState, 'version' | 'lastSyncedAt'>,
): Promise<boolean> {
  if (typeof window === 'undefined') {
    return false;
  }

  // Stamp ONE canonical timestamp shared by IndexedDB and localStorage so a
  // quota-compacted localStorage fallback can never appear newer than IndexedDB.
  const syncedAt = new Date().toISOString();

  const buildPayload = (opts: LocalPayloadBuildOptions = {}): FmHubPersistedState => {
    let compactHydrated = opts.dropHydrated ? null : state.hydratedFmSave;
    if (compactHydrated) {
      const targets = Array.isArray(compactHydrated.recruitmentTargets)
        ? typeof opts.maxTargets === 'number'
          ? compactHydrated.recruitmentTargets.slice(0, opts.maxTargets)
          : compactHydrated.recruitmentTargets
        : [];
      const decodedPayload = compactHydrated.decodedPayload
        ? opts.slimDecoded
          ? {
              ...compactHydrated.decodedPayload,
              // Top-level state.players / state.matches / state.staff already carry full arrays
              players: [],
              playedMatches: [],
              staff: [],
              recruitmentTargets: [],
            }
          : {
              ...compactHydrated.decodedPayload,
              // Avoid duplicating 500 scouted targets inside localStorage
              recruitmentTargets: [],
            }
        : compactHydrated.decodedPayload;

      compactHydrated = opts.slimDecoded
        ? {
            ...compactHydrated,
            updatedSquad: [],
            updatedMatches: [],
            updatedStaff: [],
            analystPromptContext: '',
            recruitmentTargets: targets,
            decodedPayload,
          }
        : {
            ...compactHydrated,
            recruitmentTargets: targets,
            decodedPayload,
          };
    }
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

    const baseState: Omit<FmHubPersistedState, 'version' | 'lastSyncedAt'> = {
      ...state,
    };
    delete baseState.customSlotsByShape;
    delete baseState.customTacticPresets;
    delete baseState.activeTacticPresetId;
    delete baseState.importedTrainingSchedule;

    return {
      ...baseState,
      hydratedFmSave: compactHydrated,
      version: 1,
      schemaVersion: CURRENT_SCHEMA_VERSION,
      lastSyncedAt: syncedAt,
      activeShape: resolvedShape,
      customSlots: resolvedCustomSlots,
      ...(Object.keys(normalizedByShape).length > 0
        ? { customSlotsByShape: normalizedByShape }
        : {}),
      customTacticPresets: normalizedPresets,
      activeTacticPresetId: resolvedActivePresetId,
      ...(normalizedTraining ? { importedTrainingSchedule: normalizedTraining } : {}),
      applyToAnalystOnly: Boolean(state.applyToAnalystOnly),
      archivedSaveSnapshots: Array.isArray(state.archivedSaveSnapshots)
        ? state.archivedSaveSnapshots
        : [],
      ...(opts.localStorageCompacted ? { localStorageCompacted: true } : {}),
    };
  };

  let hasIndexedDb = false;
  try {
    hasIndexedDb = Boolean('indexedDB' in window && window.indexedDB);
  } catch {
    hasIndexedDb = false;
  }

  // Enqueue full-fidelity IndexedDB persistence immediately before writing the
  // synchronous localStorage shell so both share `syncedAt` and IDB writes start
  // without waiting on multi-megabyte localStorage serialization.
  // When IndexedDB is available, store the lightweight campaign record without
  // duplicating hydratedFmSave inline; hydratedFmSave is written to its own key
  // only when the object reference changes.
  const idbStateRecord = hasIndexedDb ? buildPayload({ dropHydrated: true }) : buildPayload();
  const idbWritePromise = hasIndexedDb
    ? enqueueIndexedDbStateWrite(
        idbStateRecord,
        state.hydratedFmSave ?? null,
        () => buildPayload().hydratedFmSave,
      )
    : Promise.resolve(false);

  let localSaved = false;
  if (window.localStorage) {
    // When IndexedDB is available and a decoded save is attached, write a single
    // compact shell to localStorage (skipping the three multi-MB retry tiers) so
    // cold start paints immediately and upgrades from IndexedDB via recency check.
    const useCompactShellOnly = hasIndexedDb && Boolean(state.hydratedFmSave);
    const localTiers: Array<() => FmHubPersistedState> = useCompactShellOnly
      ? [
          () => ({
            ...idbStateRecord,
            localStorageCompacted: true,
          }),
        ]
      : [
          () => idbStateRecord,
          () => buildPayload({ maxTargets: 150, localStorageCompacted: true }),
          () =>
            buildPayload({
              maxTargets: 40,
              slimDecoded: true,
              localStorageCompacted: true,
            }),
          () =>
            buildPayload({
              maxTargets: 0,
              dropHydrated: true,
              localStorageCompacted: true,
            }),
        ];
    let lastLocalErr: unknown = null;
    for (const makeTierPayload of localTiers) {
      try {
        window.localStorage.setItem(FM27_STORAGE_KEY, JSON.stringify(makeTierPayload()));
        localSaved = true;
        break;
      } catch (err) {
        lastLocalErr = err;
      }
    }
    if (!localSaved && lastLocalErr) {
      console.warn('Failed to save FM27 state to localStorage:', lastLocalErr);
    }
  }

  let idbSaved = false;
  try {
    idbSaved = await idbWritePromise;
  } catch (err) {
    console.warn('Failed to save FM27 state to IndexedDB:', err);
  }

  return localSaved || idbSaved;
}

const IDB_DB_NAME = 'fm27_command_hub_idb';
const IDB_STORE_NAME = 'hub_state';

// Cached IndexedDB connection and last-persisted hydratedFmSave reference,
// both scoped to the active window.indexedDB instance so test mocks stay isolated.
let cachedIdbFactory: IDBFactory | null = null;
let cachedIdbPromise: Promise<IDBDatabase | null> | null = null;
let lastPersistedHydratedRef: HydratedSaveState | null | undefined = undefined;

function syncIdbFactoryCache(): IDBFactory | null {
  if (typeof window === 'undefined' || !('indexedDB' in window) || !window.indexedDB) {
    cachedIdbFactory = null;
    cachedIdbPromise = null;
    lastPersistedHydratedRef = undefined;
    return null;
  }
  const factory = window.indexedDB;
  if (cachedIdbFactory !== factory) {
    cachedIdbFactory = factory;
    cachedIdbPromise = null;
    lastPersistedHydratedRef = undefined;
  }
  return factory;
}

function evictCachedIdbConnection(expectedPromise?: Promise<IDBDatabase | null>): void {
  if (!expectedPromise || cachedIdbPromise === expectedPromise) {
    cachedIdbPromise = null;
  }
}

interface QueuedIdbWrite {
  stateRecord: FmHubPersistedState;
  hydratedRef: HydratedSaveState | null;
  buildHydratedForIdb?: () => HydratedSaveState | null;
}

// Latest-wins serialized IndexedDB write queue so rapid UI state changes never
// race overlapping IDB transactions or write stale snapshots out of order.
let activeIdbWritePromise: Promise<void> | null = null;
let queuedIdbWrite: QueuedIdbWrite | null = null;
let queuedIdbPayloadGeneration = 0;
let queuedIdbWaiters: Array<(ok: boolean) => void> = [];
let idbWriteGeneration = 0;

function enqueueIndexedDbStateWrite(
  stateRecord: FmHubPersistedState,
  hydratedRef: HydratedSaveState | null,
  buildHydratedForIdb?: () => HydratedSaveState | null,
): Promise<boolean> {
  const gen = idbWriteGeneration;
  queuedIdbWrite = { stateRecord, hydratedRef, buildHydratedForIdb };
  queuedIdbPayloadGeneration = gen;
  return new Promise<boolean>((resolve) => {
    queuedIdbWaiters.push(resolve);
    if (activeIdbWritePromise) return;

    const drain = async () => {
      while (queuedIdbWrite !== null) {
        const nextWrite = queuedIdbWrite;
        const nextGeneration = queuedIdbPayloadGeneration;
        const waiters = queuedIdbWaiters;
        queuedIdbWrite = null;
        queuedIdbWaiters = [];

        // Compare the payload's own generation: a save enqueued after a clear
        // bumped the generation is fresh state and must still be written.
        if (nextGeneration !== idbWriteGeneration) {
          for (const w of waiters) w(false);
          continue;
        }
        const ok = await saveSplitFmStateToIndexedDb(
          nextWrite.stateRecord,
          nextWrite.hydratedRef,
          nextWrite.buildHydratedForIdb,
        );
        for (const w of waiters) w(ok);
      }
    };

    activeIdbWritePromise = drain().finally(() => {
      activeIdbWritePromise = null;
    });
  });
}

async function cancelAndDrainQueuedIdbWrites(): Promise<void> {
  idbWriteGeneration += 1;
  queuedIdbWrite = null;
  const waiters = queuedIdbWaiters.splice(0);
  for (const w of waiters) w(false);
  if (activeIdbWritePromise) {
    await activeIdbWritePromise.catch(() => {});
  }
}

function openFm27IndexedDb(): Promise<IDBDatabase | null> {
  const factory = syncIdbFactoryCache();
  if (!factory) {
    return Promise.resolve(null);
  }
  if (cachedIdbPromise) {
    return cachedIdbPromise;
  }
  const openPromise: Promise<IDBDatabase | null> = new Promise((resolve) => {
    try {
      const req = factory.open(IDB_DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE_NAME)) {
          db.createObjectStore(IDB_STORE_NAME);
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        if (db) {
          db.onversionchange = () => {
            evictCachedIdbConnection(openPromise);
            try {
              db.close();
            } catch {
              // ignore close errors
            }
          };
          db.onclose = () => {
            evictCachedIdbConnection(openPromise);
          };
        }
        resolve(db);
      };
      req.onerror = () => {
        evictCachedIdbConnection(openPromise);
        resolve(null);
      };
      req.onblocked = () => {
        evictCachedIdbConnection(openPromise);
        resolve(null);
      };
    } catch {
      evictCachedIdbConnection(openPromise);
      resolve(null);
    }
  });
  cachedIdbPromise = openPromise;
  return openPromise;
}

async function saveSplitFmStateToIndexedDb(
  stateRecord: FmHubPersistedState,
  hydratedRef: HydratedSaveState | null,
  buildHydratedForIdb?: () => HydratedSaveState | null,
): Promise<boolean> {
  const db = await openFm27IndexedDb();
  if (!db) return false;
  const hydratedChanged =
    lastPersistedHydratedRef === undefined || hydratedRef !== lastPersistedHydratedRef;
  const hydratedToWrite = hydratedChanged
    ? hydratedRef
      ? buildHydratedForIdb
        ? buildHydratedForIdb()
        : hydratedRef
      : null
    : undefined;
  const recordWithoutInlineHydrated: FmHubPersistedState =
    stateRecord.hydratedFmSave !== null ? { ...stateRecord, hydratedFmSave: null } : stateRecord;

  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      if (ok && hydratedChanged) {
        lastPersistedHydratedRef = hydratedRef;
      }
      resolve(ok);
    };
    try {
      const tx = db.transaction(IDB_STORE_NAME, 'readwrite');
      const store = tx.objectStore(IDB_STORE_NAME);
      store.put(recordWithoutInlineHydrated, FM27_STORAGE_KEY);
      if (hydratedChanged) {
        if (hydratedToWrite) {
          store.put(hydratedToWrite, FM27_HYDRATED_SAVE_KEY);
        } else {
          store.delete(FM27_HYDRATED_SAVE_KEY);
        }
      }
      tx.oncomplete = () => finish(true);
      tx.onerror = () => finish(false);
      tx.onabort = () => finish(false);
    } catch {
      evictCachedIdbConnection();
      finish(false);
    }
  });
}

export async function savePersistedFmStateToIndexedDb(
  payload: FmHubPersistedState,
): Promise<boolean> {
  return saveSplitFmStateToIndexedDb(payload, payload.hydratedFmSave ?? null);
}

export async function loadPersistedFmStateFromIndexedDb(): Promise<FmHubPersistedState | null> {
  const db = await openFm27IndexedDb();
  if (!db) return null;
  return new Promise((resolve) => {
    let settled = false;
    const finish = (val: FmHubPersistedState | null) => {
      if (settled) return;
      settled = true;
      resolve(val);
    };
    try {
      const tx = db.transaction(IDB_STORE_NAME, 'readonly');
      const store = tx.objectStore(IDB_STORE_NAME);
      const stateReq = store.get(FM27_STORAGE_KEY);
      const hydratedReq = store.get(FM27_HYDRATED_SAVE_KEY);

      let stateDone = false;
      let hydratedDone = false;
      let rawState: unknown = undefined;
      let rawHydrated: unknown = undefined;

      const tryComplete = () => {
        if (!stateDone || !hydratedDone) return;
        if (!rawState || typeof rawState !== 'object') {
          finish(null);
          return;
        }
        const mergedRecord =
          rawHydrated !== undefined && rawHydrated !== null
            ? { ...(rawState as Record<string, unknown>), hydratedFmSave: rawHydrated }
            : rawState;
        const migrated = migratePersistedState(mergedRecord);
        if (migrated) {
          lastPersistedHydratedRef = migrated.hydratedFmSave ?? null;
        }
        finish(migrated);
      };

      stateReq.onsuccess = () => {
        stateDone = true;
        rawState = stateReq.result;
        tryComplete();
      };
      hydratedReq.onsuccess = () => {
        hydratedDone = true;
        rawHydrated = hydratedReq.result;
        tryComplete();
      };
      stateReq.onerror = () => finish(null);
      hydratedReq.onerror = () => {
        hydratedDone = true;
        rawHydrated = undefined;
        tryComplete();
      };
      tx.onabort = () => finish(null);
    } catch {
      evictCachedIdbConnection();
      finish(null);
    }
  });
}

export async function clearPersistedFmStateFromIndexedDb(): Promise<void> {
  await cancelAndDrainQueuedIdbWrites();
  const db = await openFm27IndexedDb();
  lastPersistedHydratedRef = undefined;
  if (!db) return;
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    try {
      const tx = db.transaction(IDB_STORE_NAME, 'readwrite');
      const store = tx.objectStore(IDB_STORE_NAME);
      store.delete(FM27_STORAGE_KEY);
      store.delete(FM27_HYDRATED_SAVE_KEY);
      tx.oncomplete = () => finish();
      tx.onerror = () => finish();
      tx.onabort = () => finish();
    } catch {
      evictCachedIdbConnection();
      finish();
    }
  });
}

/**
 * Save snapshot of previous state before applying a new save file.
 * Used for delta / progression comparison across matchdays.
 */
export function recordPreviousSnapshot(
  saveDate: string,
  players: PlayerRecord[],
  matches: MatchLogEntry[],
): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  if (players.length === 0 && matches.length === 0) return;

  try {
    const snapshot: FmHubPreviousSnapshot = {
      saveDate,
      savedAt: new Date().toISOString(),
      playersCount: players.length,
      matchesCount: matches.length,
      playersSnapshot: players.map((p) => ({
        name: p.name,
        position: p.position,
        goals: p.goals,
        assists: p.assists,
        minutes: p.minutes,
        rating: p.rating,
        attributes: { ...p.attributes },
      })),
    };
    window.localStorage.setItem(FM27_PREVIOUS_KEY, JSON.stringify(snapshot));
  } catch (err) {
    console.warn('Failed to save previous FM27 snapshot:', err);
  }
}

/**
 * Load the previous snapshot for delta comparison.
 */
export function loadPreviousSnapshot(): FmHubPreviousSnapshot | null {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  try {
    const raw = window.localStorage.getItem(FM27_PREVIOUS_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as FmHubPreviousSnapshot;
  } catch {
    return null;
  }
}

/**
 * Completely wipe stored save memory to return to clean "Awaiting .fm Save" state.
 */
export async function clearPersistedFmState(): Promise<void> {
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.removeItem(FM27_STORAGE_KEY);
      window.localStorage.removeItem(FM27_PREVIOUS_KEY);
      window.localStorage.removeItem(FM27_TRACKED_TARGETS_KEY);
    } catch (err) {
      console.warn('Failed to clear FM27 state from localStorage:', err);
    }
  }
  try {
    await clearPersistedFmStateFromIndexedDb();
  } catch (err) {
    console.warn('Failed to clear FM27 state from IndexedDB:', err);
  }
}

/**
 * Load persisted tracked Scouted Shortlist targets from localStorage.
 */
export function loadTrackedScoutTargets(): RecruitmentTarget[] {
  if (typeof window === 'undefined' || !window.localStorage) {
    return [];
  }
  try {
    const raw = window.localStorage.getItem(FM27_TRACKED_TARGETS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is RecruitmentTarget =>
        Boolean(item) && typeof item === 'object' && typeof item.name === 'string',
    );
  } catch (err) {
    console.warn('Failed to load tracked scout targets from localStorage:', err);
    return [];
  }
}

/**
 * Save tracked Scouted Shortlist targets to localStorage.
 */
export function saveTrackedScoutTargets(targets: RecruitmentTarget[]): boolean {
  if (typeof window === 'undefined' || !window.localStorage) {
    return false;
  }
  try {
    window.localStorage.setItem(FM27_TRACKED_TARGETS_KEY, JSON.stringify(targets));
    return true;
  } catch (err) {
    console.warn('Failed to save tracked scout targets to localStorage:', err);
    return false;
  }
}

export function isScoutTargetTracked(
  targets: RecruitmentTarget[],
  target: Pick<RecruitmentTarget, 'uid' | 'name'>,
): boolean {
  const normName = target.name.trim().toLowerCase();
  return targets.some(
    (t) =>
      (typeof target.uid === 'number' && target.uid > 0 && t.uid === target.uid) ||
      t.name.trim().toLowerCase() === normName,
  );
}

/**
 * Toggle a scouted target in the persisted Shortlist.
 * Returns the updated list and whether the target is now tracked (`true`) or untracked (`false`).
 */
export function toggleTrackedScoutTarget(
  target: RecruitmentTarget,
  currentList?: RecruitmentTarget[],
): { targets: RecruitmentTarget[]; tracked: boolean } {
  const existing = Array.isArray(currentList) ? currentList : loadTrackedScoutTargets();
  const normName = target.name.trim().toLowerCase();
  const matchIdx = existing.findIndex(
    (t) =>
      (typeof target.uid === 'number' && target.uid > 0 && t.uid === target.uid) ||
      t.name.trim().toLowerCase() === normName,
  );

  let next: RecruitmentTarget[];
  let tracked: boolean;
  if (matchIdx >= 0) {
    next = existing.filter((_, idx) => idx !== matchIdx);
    tracked = false;
  } else {
    next = [target, ...existing];
    tracked = true;
  }

  saveTrackedScoutTargets(next);
  return { targets: next, tracked };
}

/**
 * Remove a tracked target by UID or name from the persisted Shortlist.
 */
export function removeTrackedScoutTarget(
  uidOrName: number | string,
  currentList?: RecruitmentTarget[],
): RecruitmentTarget[] {
  const existing = Array.isArray(currentList) ? currentList : loadTrackedScoutTargets();
  const next = existing.filter((t) => {
    if (typeof uidOrName === 'number') {
      return t.uid !== uidOrName;
    }
    return t.name.trim().toLowerCase() !== uidOrName.trim().toLowerCase();
  });
  saveTrackedScoutTargets(next);
  return next;
}

function normalizeTrackedScoutTargets(raw: unknown): RecruitmentTarget[] | null {
  if (!Array.isArray(raw)) return null;
  return raw.filter(
    (item): item is RecruitmentTarget =>
      Boolean(item) &&
      typeof item === 'object' &&
      typeof (item as RecruitmentTarget).name === 'string',
  );
}

function normalizeSaveHistoryPoints(raw: unknown): SaveHistoryPoint[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((item): item is SaveHistoryPoint => {
    if (!item || typeof item !== 'object') return false;
    const point = item as Partial<SaveHistoryPoint>;
    return typeof point.cacheKey === 'string' && Array.isArray(point.players);
  });
}

async function readSaveHistoryForBackup(): Promise<SaveHistoryPoint[]> {
  try {
    const { listSaveHistoryPoints } = await import('./saveCache');
    return await listSaveHistoryPoints();
  } catch (err) {
    console.warn('Failed to read save history for backup:', err);
    return [];
  }
}

export type BackupImportErrorCode =
  'file_read_error' | 'empty_file' | 'invalid_json' | 'invalid_schema' | 'storage_write_failed';

export interface ParsedFmStateBackup {
  state: FmHubPersistedState;
  trackedScoutTargets: RecruitmentTarget[];
  saveHistory: SaveHistoryPoint[];
  exportedAt?: string;
}

export type ParseFmStateBackupResult =
  | { ok: true; backup: ParsedFmStateBackup }
  | { ok: false; error: 'empty_file' | 'invalid_json' | 'invalid_schema' };

export interface CommitFmStateBackupResult {
  ok: boolean;
  state: FmHubPersistedState;
  trackedScoutTargets: RecruitmentTarget[];
  saveHistory: SaveHistoryPoint[];
  persisted: boolean;
  error?: 'storage_write_failed';
}

async function persistBackupExtras(
  trackedScoutTargets: RecruitmentTarget[],
  saveHistory: SaveHistoryPoint[],
): Promise<void> {
  saveTrackedScoutTargets(trackedScoutTargets);

  if (saveHistory.length === 0) return;
  try {
    const { putSaveHistoryPointsBatch } = await import('./saveCache');
    await putSaveHistoryPointsBatch(saveHistory);
  } catch (err) {
    console.warn('Failed to restore save history from backup:', err);
  }
}

export function buildFmStateBackupJson(
  state: FmHubPersistedState,
  extras: {
    trackedScoutTargets?: RecruitmentTarget[];
    saveHistory?: SaveHistoryPoint[];
  } = {},
): string {
  return JSON.stringify(
    {
      ...state,
      backupFormatVersion: BACKUP_FORMAT_VERSION,
      exportedAt: new Date().toISOString(),
      trackedScoutTargets: Array.isArray(extras.trackedScoutTargets)
        ? extras.trackedScoutTargets
        : [],
      saveHistory: Array.isArray(extras.saveHistory) ? extras.saveHistory : [],
    },
    null,
    2,
  );
}

/**
 * Export the fullest available state as a portable JSON backup string.
 * Prefers IndexedDB when localStorage had to be quota-compacted, and includes
 * the separate tracked-targets and save-history stores so a clean-profile
 * restore brings back the same campaign.
 */
export async function exportFmStateBackupJson(): Promise<string | null> {
  const local = loadPersistedFmState();
  const indexedDb = await loadPersistedFmStateFromIndexedDb();
  const state = !local
    ? indexedDb
    : !indexedDb
      ? local
      : isIndexedDbSnapshotNewer(indexedDb, local)
        ? indexedDb
        : local;
  if (!state) return null;

  return buildFmStateBackupJson(state, {
    trackedScoutTargets: loadTrackedScoutTargets(),
    saveHistory: await readSaveHistoryForBackup(),
  });
}

/**
 * Purely parse, validate, and migrate a portable JSON backup without mutating
 * localStorage, IndexedDB, or React state.
 */
export function parseFmStateBackupJson(jsonString: string): ParseFmStateBackupResult {
  if (!jsonString.trim()) {
    return { ok: false, error: 'empty_file' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonString);
  } catch {
    return { ok: false, error: 'invalid_json' };
  }

  const migrated = migratePersistedState(parsed);
  if (!migrated) {
    return { ok: false, error: 'invalid_schema' };
  }

  const obj =
    parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  const trackedScoutTargets = normalizeTrackedScoutTargets(obj.trackedScoutTargets) ?? [];
  const saveHistory = normalizeSaveHistoryPoints(obj.saveHistory);
  const exportedAt = typeof obj.exportedAt === 'string' ? obj.exportedAt : undefined;

  return {
    ok: true,
    backup: {
      state: migrated,
      trackedScoutTargets,
      saveHistory,
      exportedAt,
    },
  };
}

/**
 * Commit a previously parsed backup to browser storage and return the hydrated
 * payload plus whether persistence succeeded.
 */
export async function commitFmStateBackup(
  backup: ParsedFmStateBackup,
): Promise<CommitFmStateBackupResult> {
  const persisted = await savePersistedFmState(backup.state);
  await persistBackupExtras(backup.trackedScoutTargets, backup.saveHistory);

  if (!persisted) {
    return {
      ok: false,
      state: backup.state,
      trackedScoutTargets: backup.trackedScoutTargets,
      saveHistory: backup.saveHistory,
      persisted: false,
      error: 'storage_write_failed',
    };
  }

  return {
    ok: true,
    state: backup.state,
    trackedScoutTargets: backup.trackedScoutTargets,
    saveHistory: backup.saveHistory,
    persisted: true,
  };
}

/**
 * Import and validate a portable JSON backup.
 */
export async function importFmStateBackupJson(
  jsonString: string,
): Promise<FmHubPersistedState | null> {
  const parsed = parseFmStateBackupJson(jsonString);
  if (!parsed.ok) {
    return null;
  }
  const committed = await commitFmStateBackup(parsed.backup);
  return committed.state;
}
