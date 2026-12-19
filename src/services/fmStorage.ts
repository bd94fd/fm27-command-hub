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

import type { FormationPresetKey } from '../utils/formationPresetKeys';
import type { WeeklyTrainingDay, WeeklyTrainingSlot } from '../utils/trainingPlanner';
import {
  isMemoryStorage,
  resolveBrowserStorage,
  writeJsonStorage,
  type ReadonlyStorage,
  type StorageLike,
  type StorageWriteResult,
} from '../utils/browserStorage';
import { createIndexedDbConnectionManager, isInvalidStateError } from './indexedDbConnection';

function notifyCrossTab(
  storeId: 'campaign' | 'trackedTargets' | 'importedScoutingTargets' | 'shortlistFilterPresets',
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

export const FM27_STORAGE_KEY = 'fm27_command_hub_state_v1';
export const FM27_STORAGE_META_KEY = 'fm27_command_hub_state_meta_v1';
export const FM27_HYDRATED_SAVE_KEY = 'fm27_command_hub_hydrated_save_v1';
const FM27_PREVIOUS_KEY = 'fm27_command_hub_prev_snapshot_v1';
export const FM27_TRACKED_TARGETS_KEY = 'fm27_command_hub_tracked_targets_v1';
export const FM27_IMPORTED_SCOUTING_TARGETS_KEY = 'fm27_imported_scouting_targets_v1';
const FM27_SHORTLIST_FILTER_PRESETS_KEY = 'fm27_shortlist_filter_presets_v1';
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
}

/**
 * Extracts a valid non-negative integer `syncRevision` from persisted state,
 * defaulting missing or invalid values to `0` for backward compatibility with
 * v1, v2, and v3 backups.
 */
export function readSyncRevision(raw: unknown): number {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return 0;
  const value = (raw as { syncRevision?: unknown }).syncRevision;
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : 0;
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

/**
 * Synchronously reads the currently persisted campaign `syncRevision` and
 * `lastSyncedAt` from localStorage without full state migration.
 */
export function readStoredCampaignRevision(storage?: Pick<Storage, 'getItem'> | null): {
  revision: number;
  syncedAt: string | null;
} {
  let target: Pick<Storage, 'getItem'> | null = storage ?? null;
  if (storage === undefined) {
    try {
      target = typeof window !== 'undefined' && window.localStorage ? window.localStorage : null;
    } catch {
      target = null;
    }
  }
  if (!target) return { revision: 0, syncedAt: null };
  try {
    const raw = target.getItem(FM27_STORAGE_KEY);
    if (!raw) return { revision: 0, syncedAt: null };
    try {
      const metaRaw = target.getItem(FM27_STORAGE_META_KEY);
      if (metaRaw) {
        const meta = JSON.parse(metaRaw) as {
          syncRevision?: unknown;
          lastSyncedAt?: unknown;
          payloadLength?: unknown;
        } | null;
        if (
          meta &&
          typeof meta === 'object' &&
          !Array.isArray(meta) &&
          typeof meta.payloadLength === 'number' &&
          meta.payloadLength === raw.length &&
          typeof meta.syncRevision === 'number' &&
          Number.isInteger(meta.syncRevision) &&
          meta.syncRevision >= 0
        ) {
          return {
            revision: meta.syncRevision,
            syncedAt: typeof meta.lastSyncedAt === 'string' ? meta.lastSyncedAt : null,
          };
        }
      }
    } catch {
      // Fall back to full payload parse if companion metadata is unreadable or malformed.
    }
    const parsed = JSON.parse(raw) as { syncRevision?: unknown; lastSyncedAt?: unknown };
    return {
      revision: readSyncRevision(parsed),
      syncedAt: typeof parsed?.lastSyncedAt === 'string' ? parsed.lastSyncedAt : null,
    };
  } catch {
    return { revision: 0, syncedAt: null };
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

function isValidInstructionList(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.every((item) => typeof item === 'string' && item.trim().length > 0)
  );
}

function isValidPresetTeamInstructions(value: unknown): value is PresetTeamInstructions {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const candidate = value as Partial<PresetTeamInstructions>;
  return (
    isValidInstructionList(candidate.inPossession) &&
    isValidInstructionList(candidate.inTransition) &&
    isValidInstructionList(candidate.outOfPossession)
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
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const candidate = raw as Partial<PresetTeamInstructions>;
  const inPossession = normalizeInstructionList(candidate.inPossession);
  const inTransition = normalizeInstructionList(candidate.inTransition);
  const outOfPossession = normalizeInstructionList(candidate.outOfPossession);
  return {
    inPossession,
    inTransition,
    outOfPossession,
  };
}

function isValidCustomTacticPreset(preset: unknown): preset is CustomTacticPreset {
  if (!preset || typeof preset !== 'object' || Array.isArray(preset)) return false;
  const candidate = preset as Partial<CustomTacticPreset>;
  const mentalityOk =
    candidate.mentality === undefined ||
    (typeof candidate.mentality === 'string' && candidate.mentality.trim().length > 0);
  const instructionsOk =
    candidate.teamInstructions === undefined ||
    isValidPresetTeamInstructions(candidate.teamInstructions);
  return (
    typeof candidate.id === 'string' &&
    candidate.id.trim().length > 0 &&
    typeof candidate.name === 'string' &&
    candidate.name.trim().length > 0 &&
    typeof candidate.shape === 'string' &&
    VALID_SHAPES.has(candidate.shape) &&
    Array.isArray(candidate.slots) &&
    candidate.slots.every(isValidPersistedCustomSlot) &&
    mentalityOk &&
    instructionsOk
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
    const mentality =
      typeof entry.mentality === 'string' && entry.mentality.trim().length > 0
        ? entry.mentality.trim().slice(0, 32)
        : undefined;
    const teamInstructions = normalizePresetTeamInstructions(entry.teamInstructions);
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
 * Validates the core required structure (root object, players array, matches array)
 * needed to safely migrate or salvage persisted FM27 Command Hub state.
 */
export function validateCoreStateSchema(raw: unknown): StateSchemaValidationResult {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { valid: false, errors: ['Root payload must be a JSON object'] };
  }

  const errors: string[] = [];
  const obj = raw as Record<string, unknown>;
  if (!Array.isArray(obj.players)) {
    errors.push('Missing or invalid "players" array');
  }
  if (!Array.isArray(obj.matches)) {
    errors.push('Missing or invalid "matches" array');
  }

  return { valid: errors.length === 0, errors };
}

/**
 * Validates raw persisted or imported JSON against the FM27 Command Hub v1/v2 schema.
 */
export function validateStateSchema(raw: unknown): StateSchemaValidationResult {
  const coreValidation = validateCoreStateSchema(raw);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return coreValidation;
  }

  const errors: string[] = [...coreValidation.errors];
  const obj = raw as Record<string, unknown>;
  if (
    obj.schemaVersion !== undefined &&
    (typeof obj.schemaVersion !== 'number' ||
      !Number.isInteger(obj.schemaVersion) ||
      obj.schemaVersion < 1)
  ) {
    errors.push('Invalid "schemaVersion" (must be a positive integer)');
  }
  if (
    obj.syncRevision !== undefined &&
    (typeof obj.syncRevision !== 'number' ||
      !Number.isInteger(obj.syncRevision) ||
      obj.syncRevision < 0)
  ) {
    errors.push('Invalid "syncRevision" (must be a non-negative integer)');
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

function normalizePersistedPlayer(player: PlayerRecord): PlayerRecord {
  if (!player || typeof player !== 'object') return player;
  const hasValidXg = typeof player.xG === 'number' && Number.isFinite(player.xG);
  if (hasValidXg) return player;
  return {
    ...player,
    xG: 0,
  };
}

function normalizePersistedMatch(match: MatchLogEntry): MatchLogEntry {
  if (!match || typeof match !== 'object') return match;
  const rawMatch = match as unknown as Record<string, unknown>;
  const rawXgFor = rawMatch.xGFor;
  const rawXgAgainst = rawMatch.xGAgainst;
  const rawShotsFor = rawMatch.shotsFor;
  const rawShotsAgainst = rawMatch.shotsAgainst;

  const nextXgFor = typeof rawXgFor === 'number' && Number.isFinite(rawXgFor) ? rawXgFor : null;
  const nextXgAgainst =
    typeof rawXgAgainst === 'number' && Number.isFinite(rawXgAgainst) ? rawXgAgainst : null;
  const nextShotsFor =
    typeof rawShotsFor === 'number'
      ? Number.isFinite(rawShotsFor)
        ? String(rawShotsFor)
        : ''
      : match.shotsFor;
  const nextShotsAgainst =
    typeof rawShotsAgainst === 'number'
      ? Number.isFinite(rawShotsAgainst)
        ? String(rawShotsAgainst)
        : ''
      : match.shotsAgainst;

  if (
    rawXgFor === nextXgFor &&
    rawXgAgainst === nextXgAgainst &&
    rawShotsFor === nextShotsFor &&
    rawShotsAgainst === nextShotsAgainst
  ) {
    return match;
  }

  return {
    ...match,
    xGFor: nextXgFor,
    xGAgainst: nextXgAgainst,
    shotsFor: nextShotsFor,
    shotsAgainst: nextShotsAgainst,
  };
}

function normalizePersistedHydratedSave(
  hydrated: HydratedSaveState | null | undefined,
): HydratedSaveState | null {
  if (!hydrated || typeof hydrated !== 'object') return null;
  const nextSquad = Array.isArray(hydrated.updatedSquad)
    ? hydrated.updatedSquad.map(normalizePersistedPlayer)
    : hydrated.updatedSquad;
  const nextMatches = Array.isArray(hydrated.updatedMatches)
    ? hydrated.updatedMatches.map(normalizePersistedMatch)
    : hydrated.updatedMatches;
  if (nextSquad === hydrated.updatedSquad && nextMatches === hydrated.updatedMatches) {
    return hydrated;
  }
  return {
    ...hydrated,
    updatedSquad: nextSquad,
    updatedMatches: nextMatches,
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
    console.warn(
      'Persisted FM27 state had malformed optional fields; salvaging core campaign state:',
      strictValidation.errors,
    );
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

  const archivedSaveSnapshots: ArchivedSaveSnapshot[] = Array.isArray(parsed.archivedSaveSnapshots)
    ? parsed.archivedSaveSnapshots.filter(
        (snap): snap is ArchivedSaveSnapshot =>
          Boolean(snap) &&
          typeof snap === 'object' &&
          !Array.isArray(snap) &&
          typeof snap.id === 'string' &&
          typeof snap.saveDate === 'string',
      )
    : [];

  const parsedSyncRevision =
    typeof parsed.syncRevision === 'number' &&
    Number.isInteger(parsed.syncRevision) &&
    parsed.syncRevision >= 0
      ? parsed.syncRevision
      : undefined;

  return {
    version: typeof parsed.version === 'number' ? parsed.version : 1,
    schemaVersion: CURRENT_SCHEMA_VERSION,
    lastSyncedAt:
      typeof parsed.lastSyncedAt === 'string' ? parsed.lastSyncedAt : new Date().toISOString(),
    ...(parsedSyncRevision !== undefined ? { syncRevision: parsedSyncRevision } : {}),
    saveDate: typeof parsed.saveDate === 'string' ? parsed.saveDate : '--',
    nextFixture: typeof parsed.nextFixture === 'string' ? parsed.nextFixture : '--',
    leagueStandingSub:
      typeof parsed.leagueStandingSub === 'string' ? parsed.leagueStandingSub : '--',
    wageSpend: typeof parsed.wageSpend === 'string' ? parsed.wageSpend : '--',
    balance: typeof parsed.balance === 'string' ? parsed.balance : '--',
    clubName: typeof parsed.clubName === 'string' ? parsed.clubName : undefined,
    players: Array.isArray(parsed.players) ? parsed.players.map(normalizePersistedPlayer) : [],
    matches: Array.isArray(parsed.matches) ? parsed.matches.map(normalizePersistedMatch) : [],
    staff: Array.isArray(parsed.staff) ? parsed.staff : [],
    recruitmentCases: Array.isArray(parsed.recruitmentCases) ? parsed.recruitmentCases : [],
    shortlists: Array.isArray(parsed.shortlists) ? parsed.shortlists : [],
    hydratedFmSave: normalizePersistedHydratedSave(parsed.hydratedFmSave),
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
  options?: SavePersistedFmStateOptions,
): Promise<boolean> {
  if (typeof window === 'undefined') {
    return false;
  }

  let storage: Storage | null = null;
  try {
    storage = window.localStorage ?? null;
  } catch {
    storage = null;
  }

  // Capture generation and sequence synchronously before any async revision read
  // so a concurrent clear supersedes this call immediately.
  const writeGeneration = idbWriteGeneration;
  const writeSeq = ++localWriteSequence;
  const isStillCurrent = () =>
    writeGeneration === idbWriteGeneration && writeSeq === localWriteSequence;

  // Check stored revision across BOTH localStorage and IndexedDB BEFORE writing
  // so a stale tab can never overwrite newer IndexedDB-only edits or misreport
  // storage_cleared when localStorage is full/empty.
  const storedMeta = await readLatestStoredCampaignRevision(storage);
  if (writeGeneration !== idbWriteGeneration) {
    return false;
  }
  if (options?.expectedRevision !== undefined && !options?.force) {
    if (storedMeta.revision > options.expectedRevision) {
      options.onConflict?.({
        expectedRevision: options.expectedRevision,
        storedRevision: storedMeta.revision,
        storedSyncedAt: storedMeta.syncedAt,
        reason: 'newer_revision',
      });
      return false;
    }
    if (options.expectedRevision > 0 && storedMeta.revision === 0) {
      options.onConflict?.({
        expectedRevision: options.expectedRevision,
        storedRevision: 0,
        storedSyncedAt: null,
        reason: 'storage_cleared',
      });
      return false;
    }
  }

  const nextRevision = Math.max(storedMeta.revision, options?.expectedRevision ?? 0) + 1;

  // Stamp ONE canonical timestamp and revision shared by IndexedDB and localStorage
  // so a quota-compacted localStorage fallback can never appear newer than IndexedDB.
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
      syncRevision: nextRevision,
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

  const useCompactShellOnly = hasIndexedDb && Boolean(state.hydratedFmSave);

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
        Boolean(options?.force),
      )
    : Promise.resolve(false);

  const commitLocal = (serialized: string) => {
    storage!.setItem(FM27_STORAGE_KEY, serialized);
    writeStoredCampaignRevisionMeta(storage, nextRevision, syncedAt, serialized.length);
    options?.onLocalRevisionCommitted?.(nextRevision);
  };

  if (useCompactShellOnly) {
    // Commit full-fidelity IndexedDB before updating the compacted localStorage
    // shell so an aborted tab-close write can never leave a higher-revision
    // stripped shell shadowing the full IndexedDB save on reload.
    let idbSaved = false;
    try {
      idbSaved = await idbWritePromise;
    } catch (err) {
      console.warn('Failed to save FM27 state to IndexedDB:', err);
    }

    if (idbSaved) {
      if (!isStillCurrent()) {
        return writeGeneration === idbWriteGeneration;
      }
      if (storage) {
        try {
          commitLocal(
            JSON.stringify({
              ...idbStateRecord,
              localStorageCompacted: true,
            }),
          );
        } catch (err) {
          console.warn('Failed to save FM27 state to localStorage:', err);
        }
      }
      options?.onRevisionCommitted?.(nextRevision);
      if (!options?.silentCrossTab) {
        await notifyCrossTab('campaign', { revision: nextRevision, syncedAt });
      }
      return true;
    }

    if (!isStillCurrent()) {
      return false;
    }

    if (storage) {
      const hydratedFallbackTiers: Array<() => FmHubPersistedState> = [
        () => buildPayload(),
        () => buildPayload({ maxTargets: 150, localStorageCompacted: true }),
        () =>
          buildPayload({
            maxTargets: 40,
            slimDecoded: true,
            localStorageCompacted: true,
          }),
      ];
      let lastFallbackErr: unknown = null;
      for (const makeFallbackPayload of hydratedFallbackTiers) {
        try {
          commitLocal(JSON.stringify(makeFallbackPayload()));
          options?.onRevisionCommitted?.(nextRevision);
          if (!options?.silentCrossTab) {
            await notifyCrossTab('campaign', { revision: nextRevision, syncedAt });
          }
          return true;
        } catch (err) {
          lastFallbackErr = err;
        }
      }
      if (lastFallbackErr) {
        console.warn(
          'Failed to save hydrated FM27 state fallback to localStorage:',
          lastFallbackErr,
        );
      }
    }

    return false;
  }

  let localSaved = false;
  if (storage) {
    const localTiers: Array<() => FmHubPersistedState> = [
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
        commitLocal(JSON.stringify(makeTierPayload()));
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

  const savedAny = localSaved || idbSaved;
  if (savedAny && writeGeneration === idbWriteGeneration) {
    options?.onRevisionCommitted?.(nextRevision);
  }
  if (savedAny && isStillCurrent() && !options?.silentCrossTab) {
    await notifyCrossTab('campaign', { revision: nextRevision, syncedAt });
  }
  return savedAny;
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
  getFactory: () =>
    typeof window === 'undefined' || !('indexedDB' in window) || !window.indexedDB
      ? null
      : window.indexedDB,
  onFactoryReset: () => {
    lastPersistedHydratedRef = undefined;
  },
  onUpgradeNeeded: (db) => {
    if (!db.objectStoreNames.contains(IDB_STORE_NAME)) {
      db.createObjectStore(IDB_STORE_NAME);
    }
  },
  evictOnAnyError: true,
  evictOnRetryFailure: true,
});

interface QueuedIdbWrite {
  stateRecord: FmHubPersistedState;
  hydratedRef: HydratedSaveState | null;
  buildHydratedForIdb?: () => HydratedSaveState | null;
  forceHydratedWrite?: boolean;
}

// Latest-wins serialized IndexedDB write queue so rapid UI state changes never
// race overlapping IDB transactions or write stale snapshots out of order.
let activeIdbWritePromise: Promise<void> | null = null;
let queuedIdbWrite: QueuedIdbWrite | null = null;
let queuedIdbPayloadGeneration = 0;
let queuedIdbWaiters: Array<(ok: boolean) => void> = [];
let idbWriteGeneration = 0;
let localWriteSequence = 0;

function enqueueIndexedDbStateWrite(
  stateRecord: FmHubPersistedState,
  hydratedRef: HydratedSaveState | null,
  buildHydratedForIdb?: () => HydratedSaveState | null,
  forceHydratedWrite = false,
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
          if (nextGeneration !== idbWriteGeneration) {
            for (const w of waiters) w(false);
            continue;
          }
          let ok = false;
          try {
            ok = await saveSplitFmStateToIndexedDb(
              nextWrite.stateRecord,
              nextWrite.hydratedRef,
              nextWrite.buildHydratedForIdb,
              Boolean(nextWrite.forceHydratedWrite),
              nextGeneration,
            );
          } catch {
            ok = false;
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
  queuedIdbWrite = null;
  const waiters = queuedIdbWaiters.splice(0);
  for (const w of waiters) w(false);
  if (activeIdbWritePromise) {
    await activeIdbWritePromise.catch(() => {});
  }
}

async function saveSplitFmStateToIndexedDb(
  stateRecord: FmHubPersistedState,
  hydratedRef: HydratedSaveState | null,
  buildHydratedForIdb?: () => HydratedSaveState | null,
  forceHydratedWrite = false,
  expectedGeneration?: number,
): Promise<boolean> {
  const isCancelled = () =>
    expectedGeneration !== undefined && expectedGeneration !== idbWriteGeneration;
  if (isCancelled()) {
    return false;
  }
  const hydratedChanged =
    forceHydratedWrite ||
    lastPersistedHydratedRef === undefined ||
    hydratedRef !== lastPersistedHydratedRef;
  const hydratedToWrite = hydratedChanged
    ? hydratedRef
      ? buildHydratedForIdb
        ? buildHydratedForIdb()
        : hydratedRef
      : null
    : undefined;
  const recordWithoutInlineHydrated: FmHubPersistedState =
    stateRecord.hydratedFmSave !== null ? { ...stateRecord, hydratedFmSave: null } : stateRecord;

  const { runIndexedDbWriteWithQuotaRetry } = await import('./saveCacheDb');
  if (isCancelled()) {
    return false;
  }

  const ok = await fm27IdbConnection.runWithDb((db) => {
    if (isCancelled()) {
      return Promise.resolve(false);
    }
    return runIndexedDbWriteWithQuotaRetry(
      () => {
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
        return tx;
      },
      {
        preserveHistory: true,
        onNonQuotaCatch: () => fm27IdbConnection.evict(),
      },
    );
  }, false);
  if (ok) {
    if (hydratedChanged) lastPersistedHydratedRef = hydratedRef;
  } else if (forceHydratedWrite) {
    lastPersistedHydratedRef = undefined;
  }
  return ok;
}

/**
 * Lightweight IndexedDB revision read that inspects only the `FM27_STORAGE_KEY`
 * record (never deserializing `FM27_HYDRATED_SAVE_KEY`).
 */
async function readStoredCampaignRevisionFromIndexedDb(): Promise<{
  revision: number;
  syncedAt: string | null;
}> {
  const empty = { revision: 0, syncedAt: null as string | null };
  return fm27IdbConnection.runWithDb(
    (db) =>
      new Promise<{ revision: number; syncedAt: string | null }>((resolve, reject) => {
        let settled = false;
        const finish = (val: { revision: number; syncedAt: string | null }) => {
          if (settled) return;
          settled = true;
          resolve(val);
        };
        try {
          const tx = db.transaction(IDB_STORE_NAME, 'readonly');
          const req = tx.objectStore(IDB_STORE_NAME).get(FM27_STORAGE_KEY);
          req.onsuccess = () => {
            const raw = req.result as { lastSyncedAt?: unknown } | null | undefined;
            finish(
              raw && typeof raw === 'object' && !Array.isArray(raw)
                ? {
                    revision: readSyncRevision(raw),
                    syncedAt: typeof raw.lastSyncedAt === 'string' ? raw.lastSyncedAt : null,
                  }
                : empty,
            );
          };
          req.onerror = tx.onabort = () => finish(empty);
        } catch (err) {
          if (isInvalidStateError(err)) {
            settled = true;
            reject(err);
            return;
          }
          fm27IdbConnection.evict();
          finish(empty);
        }
      }),
    empty,
  );
}

/**
 * Reads the highest persisted campaign revision and timestamp across both
 * `localStorage` and the lightweight `FM27_STORAGE_KEY` record in IndexedDB.
 */
export async function readLatestStoredCampaignRevision(
  storage?: Pick<Storage, 'getItem'> | null,
): Promise<{ revision: number; syncedAt: string | null }> {
  const localMeta = readStoredCampaignRevision(storage);
  const idbMeta = await readStoredCampaignRevisionFromIndexedDb();
  if (idbMeta.revision > localMeta.revision) {
    return idbMeta;
  }
  if (localMeta.revision > idbMeta.revision) {
    return localMeta;
  }
  const syncedAt =
    localMeta.syncedAt && idbMeta.syncedAt
      ? idbMeta.syncedAt > localMeta.syncedAt
        ? idbMeta.syncedAt
        : localMeta.syncedAt
      : (localMeta.syncedAt ?? idbMeta.syncedAt);
  return { revision: localMeta.revision, syncedAt };
}

export async function savePersistedFmStateToIndexedDb(
  payload: FmHubPersistedState,
): Promise<boolean> {
  return saveSplitFmStateToIndexedDb(payload, payload.hydratedFmSave ?? null);
}

export async function loadPersistedFmStateFromIndexedDb(): Promise<FmHubPersistedState | null> {
  return fm27IdbConnection.runWithDb(
    (db) =>
      new Promise<FmHubPersistedState | null>((resolve, reject) => {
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
        } catch (err) {
          if (isInvalidStateError(err)) {
            settled = true;
            reject(err);
            return;
          }
          fm27IdbConnection.evict();
          finish(null);
        }
      }),
    null,
  );
}

export async function clearPersistedFmStateFromIndexedDb(): Promise<void> {
  await cancelAndDrainQueuedIdbWrites();
  lastPersistedHydratedRef = undefined;
  await fm27IdbConnection.runWithDb(
    (db) =>
      new Promise<void>((resolve, reject) => {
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
        } catch (err) {
          if (isInvalidStateError(err)) {
            settled = true;
            reject(err);
            return;
          }
          fm27IdbConnection.evict();
          finish();
        }
      }),
    undefined,
  );
}

/**
 * Completely wipe stored save memory to return to clean "Awaiting .fm Save" state.
 */
export async function clearPersistedFmState(): Promise<void> {
  localWriteSequence += 1;
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.removeItem(FM27_STORAGE_KEY);
      window.localStorage.removeItem(FM27_STORAGE_META_KEY);
      window.localStorage.removeItem(FM27_PREVIOUS_KEY);
      window.localStorage.removeItem(FM27_TRACKED_TARGETS_KEY);
      window.localStorage.removeItem(FM27_IMPORTED_SCOUTING_TARGETS_KEY);
      window.localStorage.removeItem(FM27_SHORTLIST_FILTER_PRESETS_KEY);
    } catch (err) {
      console.warn('Failed to clear FM27 state from localStorage:', err);
    }
  }
  try {
    await clearPersistedFmStateFromIndexedDb();
  } catch (err) {
    console.warn('Failed to clear FM27 state from IndexedDB:', err);
  }
  await notifyCrossTab('campaign', { revision: 0, action: 'clear' });
  await notifyCrossTab('trackedTargets', { revision: 0, action: 'clear' });
  await notifyCrossTab('importedScoutingTargets', { revision: 0, action: 'clear' });
  await notifyCrossTab('shortlistFilterPresets', { revision: 0, action: 'clear' });
}

/**
 * Load persisted tracked Scouted Shortlist targets from storage.
 */
export function loadTrackedScoutTargets(
  storage: ReadonlyStorage | null = resolveBrowserStorage(),
): RecruitmentTarget[] {
  if (!storage) {
    return [];
  }
  try {
    const raw = storage.getItem(FM27_TRACKED_TARGETS_KEY);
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
 * Save tracked Scouted Shortlist targets to storage.
 */
export function saveTrackedScoutTargets(
  targets: RecruitmentTarget[],
  storage: Pick<StorageLike, 'setItem'> | null = resolveBrowserStorage(),
  options?: { silentCrossTab?: boolean },
): boolean {
  const result = writeJsonStorage(FM27_TRACKED_TARGETS_KEY, targets, storage);
  if (result.ok) {
    if (!options?.silentCrossTab && !isMemoryStorage(storage)) {
      void notifyCrossTab('trackedTargets');
    }
    return true;
  }
  if (!result.unavailable) {
    console.warn('Failed to save tracked scout targets to localStorage.');
  }
  return false;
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
  storage: StorageLike | null = resolveBrowserStorage(),
): { targets: RecruitmentTarget[]; tracked: boolean } {
  const existing = Array.isArray(currentList) ? currentList : loadTrackedScoutTargets(storage);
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

  saveTrackedScoutTargets(next, storage);
  return { targets: next, tracked };
}

/**
 * Load persisted scouting view import targets from storage.
 */
export function loadImportedScoutingTargets(
  storage: ReadonlyStorage | null = resolveBrowserStorage(),
): RecruitmentTarget[] {
  if (!storage) {
    return [];
  }
  try {
    const raw = storage.getItem(FM27_IMPORTED_SCOUTING_TARGETS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is RecruitmentTarget =>
        Boolean(item) && typeof item === 'object' && typeof item.name === 'string',
    );
  } catch (err) {
    console.warn('Failed to load imported scouting targets from localStorage:', err);
    return [];
  }
}

/**
 * Save scouting view import targets to storage.
 */
export function saveImportedScoutingTargets(
  targets: RecruitmentTarget[],
  storage: Pick<StorageLike, 'setItem'> | null = resolveBrowserStorage(),
): StorageWriteResult {
  const result = writeJsonStorage(FM27_IMPORTED_SCOUTING_TARGETS_KEY, targets, storage);
  if (result.ok) {
    if (!isMemoryStorage(storage)) {
      void notifyCrossTab('importedScoutingTargets');
    }
  } else if (!result.unavailable) {
    console.warn('Failed to save imported scouting targets to localStorage.');
  }
  return result;
}

export type {
  BackupImportErrorCode,
  CommitFmStateBackupResult,
  ParsedFmStateBackup,
  ParseFmStateBackupResult,
} from './fmBackup';
