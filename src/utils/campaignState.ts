/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { EMPTY_CLUB_META, SQUAD_PLAYERS } from '../data/squadData';
import {
  createDefaultTacticPresets,
  MAX_CUSTOM_TACTIC_PRESETS,
  normalizeCustomTacticPresets,
  normalizePresetTeamInstructions,
  resolveActiveTacticPresetId,
  type CustomTacticPreset,
  type PersistedCustomSlot,
  type PersistedCustomSlotsByShape,
  type PersistedImportedTrainingSchedule,
  type PresetTeamInstructions,
  type FmHubPersistedState,
} from '../services/fmStorage';
import type {
  CustomSetPieceRoutinesByCategory,
  MatchLogEntry,
  PlayerRecord,
  RecruitmentCase,
  ShortlistRecord,
  StaffRecord,
} from '../types/fm27';
import type { RecruitmentTarget } from '../types/fmSave';
import type { FormationPresetKey } from './bestXiSolver';
import type { HydratedSaveState } from './fmSaveHydrator';

/**
 * Everything a save replaces in one go: the squad, the match log, the staff
 * directory, the recruitment lists, the header labels and the decoded save.
 * Kept together because every writer of one also writes the others — a save
 * that lands with a new squad but the old staff is not a state the app has.
 */
export interface CampaignState {
  players: PlayerRecord[];
  matches: MatchLogEntry[];
  staff: StaffRecord[];
  recruitmentCases: RecruitmentCase[];
  shortlists: ShortlistRecord[];
  trackedTargets: RecruitmentTarget[];
  saveDate: string;
  nextFixture: string;
  leagueStandingSub: string;
  wageSpend: string;
  balance: string;
  clubName?: string;
  hydratedFmSave: HydratedSaveState | null;
  activeShape: FormationPresetKey;
  customSlots: PersistedCustomSlot[];
  customSlotsByShape: PersistedCustomSlotsByShape;
  customTacticPresets: CustomTacticPreset[];
  activeTacticPresetId: string;
  customSetPieceRoutines?: CustomSetPieceRoutinesByCategory;
  importedTrainingSchedule: PersistedImportedTrainingSchedule | null;
  applyToAnalystOnly: boolean;
  isDemoMode: boolean;
}

export const DEFAULT_ACTIVE_SHAPE: FormationPresetKey = '4-3-3 DM Wide';
const EMPTY_MATCH_LOGS: MatchLogEntry[] = [];

/**
 * Returns an updated per-formation slot map, omitting empty arrays so persisted
 * payloads stay compact under localStorage quota compaction.
 */
export function setCustomSlotsForShape(
  map: PersistedCustomSlotsByShape,
  shape: FormationPresetKey,
  slots: PersistedCustomSlot[],
): PersistedCustomSlotsByShape {
  const next: PersistedCustomSlotsByShape = { ...map };
  if (slots.length > 0) {
    next[shape] = slots;
  } else {
    delete next[shape];
  }
  return next;
}

const cloneSlots = (slots: PersistedCustomSlot[]): PersistedCustomSlot[] =>
  slots.map((slot) => ({ ...slot }));

const normalizePresetName = (name: string): string => name.replace(/\s+/g, ' ').trim().slice(0, 32);

const isSlotMap = (v: unknown): v is PersistedCustomSlotsByShape =>
  Boolean(v) && typeof v === 'object' && !Array.isArray(v);

function clonePresetTeamInstructions(
  instructions?: PresetTeamInstructions,
): PresetTeamInstructions | undefined {
  if (!instructions) return undefined;
  return {
    inPossession: [...instructions.inPossession],
    inTransition: [...instructions.inTransition],
    outOfPossession: [...instructions.outOfPossession],
  };
}

/**
 * Updates the active preset in `presets` with the latest `shape` and `slots`,
 * preserving any custom `mentality` and `teamInstructions`.
 */
export function syncActiveTacticPreset(
  presets: ReadonlyArray<CustomTacticPreset>,
  activePresetId: string,
  shape: FormationPresetKey,
  slots: PersistedCustomSlot[],
): CustomTacticPreset[] {
  const base = presets.length > 0 ? presets : createDefaultTacticPresets(shape, slots);
  const resolvedId = resolveActiveTacticPresetId(base, activePresetId);
  return base.map((preset) =>
    preset.id === resolvedId
      ? {
          ...preset,
          shape,
          slots: cloneSlots(slots),
          ...(preset.teamInstructions
            ? { teamInstructions: clonePresetTeamInstructions(preset.teamInstructions) }
            : {}),
        }
      : preset,
  );
}

/**
 * Updates `mentality` and/or `teamInstructions` on a single tactic preset.
 * Passing `undefined` for either field clears it back to defaults.
 */
export function updateTacticPresetInstructions(
  presets: ReadonlyArray<CustomTacticPreset>,
  presetId: string,
  update: {
    mentality?: string | undefined;
    teamInstructions?: PresetTeamInstructions | undefined;
  },
): CustomTacticPreset[] {
  const hasMentality = Object.prototype.hasOwnProperty.call(update, 'mentality');
  const hasInstructions = Object.prototype.hasOwnProperty.call(update, 'teamInstructions');
  return presets.map((preset) => {
    if (preset.id !== presetId) return preset;
    const next: CustomTacticPreset = {
      id: preset.id,
      name: preset.name,
      shape: preset.shape,
      slots: cloneSlots(preset.slots),
    };
    const rawMentality = hasMentality ? update.mentality : preset.mentality;
    const cleanedMentality =
      typeof rawMentality === 'string' && rawMentality.trim().length > 0
        ? rawMentality.trim().slice(0, 32)
        : undefined;
    if (cleanedMentality !== undefined) {
      next.mentality = cleanedMentality;
    }
    const rawInstructions = hasInstructions ? update.teamInstructions : preset.teamInstructions;
    const cleanedInstructions =
      rawInstructions !== undefined ? normalizePresetTeamInstructions(rawInstructions) : undefined;
    if (cleanedInstructions !== undefined) {
      next.teamInstructions = cleanedInstructions;
    }
    return next;
  });
}

/**
 * Selects a named preset by ID, saving the current shape/slots into the
 * outgoing preset and loading the target preset's shape and slots while
 * keeping `customSlotsByShape` synchronized.
 */
export function selectTacticPresetState(
  current: Pick<
    CampaignState,
    | 'activeShape'
    | 'customSlots'
    | 'customSlotsByShape'
    | 'customTacticPresets'
    | 'activeTacticPresetId'
  >,
  targetPresetId: string,
): Pick<
  CampaignState,
  | 'activeShape'
  | 'customSlots'
  | 'customSlotsByShape'
  | 'customTacticPresets'
  | 'activeTacticPresetId'
> {
  const syncedPresets = syncActiveTacticPreset(
    current.customTacticPresets,
    current.activeTacticPresetId,
    current.activeShape,
    current.customSlots,
  );
  const target = syncedPresets.find((preset) => preset.id === targetPresetId);
  if (!target || target.id === current.activeTacticPresetId) {
    return {
      activeShape: current.activeShape,
      customSlots: current.customSlots,
      customSlotsByShape: current.customSlotsByShape,
      customTacticPresets: syncedPresets,
      activeTacticPresetId: resolveActiveTacticPresetId(
        syncedPresets,
        current.activeTacticPresetId,
      ),
    };
  }
  const withOutgoing = setCustomSlotsForShape(
    current.customSlotsByShape,
    current.activeShape,
    current.customSlots,
  );
  const nextSlots = cloneSlots(target.slots);
  const nextByShape = setCustomSlotsForShape(withOutgoing, target.shape, nextSlots);
  return {
    activeShape: target.shape,
    customSlots: nextSlots,
    customSlotsByShape: nextByShape,
    customTacticPresets: syncedPresets,
    activeTacticPresetId: target.id,
  };
}

/**
 * Renames a custom tactic preset. Empty or whitespace-only names are ignored.
 */
export function renameTacticPreset(
  presets: ReadonlyArray<CustomTacticPreset>,
  presetId: string,
  nextName: string,
): CustomTacticPreset[] {
  const trimmed = normalizePresetName(nextName);
  if (!trimmed) return [...presets];
  return presets.map((preset) => (preset.id === presetId ? { ...preset, name: trimmed } : preset));
}

/**
 * Duplicates a custom tactic preset with a unique ID and name, bounded by
 * MAX_CUSTOM_TACTIC_PRESETS so localStorage payloads stay compact.
 */
export function duplicateTacticPreset(
  presets: ReadonlyArray<CustomTacticPreset>,
  sourcePresetId: string,
  customName?: string,
): { presets: CustomTacticPreset[]; created: CustomTacticPreset | null } {
  if (presets.length >= MAX_CUSTOM_TACTIC_PRESETS) {
    return { presets: [...presets], created: null };
  }
  const source = presets.find((preset) => preset.id === sourcePresetId);
  if (!source) {
    return { presets: [...presets], created: null };
  }
  const existingIds = new Set(presets.map((preset) => preset.id));
  const baseSlug = source.id.replace(/-\d+$/, '') || 'preset';
  let suffix = 2;
  let nextId = `${baseSlug}-${suffix}`;
  while (existingIds.has(nextId)) {
    suffix += 1;
    nextId = `${baseSlug}-${suffix}`;
  }
  const rawName = normalizePresetName(customName ?? `${source.name} Copy`);
  const created: CustomTacticPreset = {
    id: nextId,
    name: rawName || `Preset ${presets.length + 1}`,
    shape: source.shape,
    slots: cloneSlots(source.slots),
    ...(source.mentality !== undefined ? { mentality: source.mentality } : {}),
    ...(source.teamInstructions !== undefined
      ? { teamInstructions: clonePresetTeamInstructions(source.teamInstructions) }
      : {}),
  };
  return {
    presets: [...presets, created],
    created,
  };
}

/** The demo squad the Hub opens with before any save is imported. */
export function initialCampaignState(): CampaignState {
  const defaultPresets = createDefaultTacticPresets(DEFAULT_ACTIVE_SHAPE, []);
  return {
    players: SQUAD_PLAYERS,
    matches: EMPTY_MATCH_LOGS,
    staff: [],
    recruitmentCases: [],
    shortlists: [],
    trackedTargets: [],
    saveDate: EMPTY_CLUB_META.saveDate,
    nextFixture: EMPTY_CLUB_META.nextFixture,
    leagueStandingSub: '--',
    wageSpend: EMPTY_CLUB_META.wageSpend,
    balance: EMPTY_CLUB_META.balance,
    clubName: undefined,
    hydratedFmSave: null,
    activeShape: DEFAULT_ACTIVE_SHAPE,
    customSlots: [],
    customSlotsByShape: {},
    customTacticPresets: defaultPresets,
    activeTacticPresetId: defaultPresets[0].id,
    importedTrainingSchedule: null,
    applyToAnalystOnly: false,
    isDemoMode: false,
  };
}

/** What a full reset leaves behind: no squad, no matches, no save, no plans. */
export function clearedCampaignState(): CampaignState {
  return {
    ...initialCampaignState(),
    players: [],
    matches: [],
  };
}

export interface RestorePersistedCampaignOptions {
  replaceNullableFields?: boolean;
}

/**
 * Restores a snapshot read back from storage. A field the snapshot does not
 * carry keeps whatever is on screen, so an older snapshot written before a
 * field existed cannot blank it. Unchanged fields keep their identity, which
 * lets React bail out of the re-render.
 */
export function restorePersistedCampaign(
  current: CampaignState,
  saved: FmHubPersistedState,
  options?: RestorePersistedCampaignOptions,
): CampaignState {
  const replaceNullable = Boolean(options?.replaceNullableFields);
  const nextShape = saved.activeShape || current.activeShape;
  const hasSavedByShape = isSlotMap(saved.customSlotsByShape);

  let nextCustomSlots = current.customSlots;
  let nextCustomSlotsByShape = current.customSlotsByShape;

  if (hasSavedByShape && saved.customSlots) {
    nextCustomSlots = saved.customSlots;
    nextCustomSlotsByShape = setCustomSlotsForShape(
      saved.customSlotsByShape as PersistedCustomSlotsByShape,
      nextShape,
      saved.customSlots,
    );
  } else if (hasSavedByShape) {
    nextCustomSlotsByShape = saved.customSlotsByShape as PersistedCustomSlotsByShape;
    nextCustomSlots = nextCustomSlotsByShape[nextShape] ?? current.customSlots;
  } else if (saved.customSlots) {
    nextCustomSlots = saved.customSlots;
    nextCustomSlotsByShape = setCustomSlotsForShape(
      current.customSlotsByShape,
      nextShape,
      saved.customSlots,
    );
  }

  const hasSavedPresets =
    Array.isArray(saved.customTacticPresets) && saved.customTacticPresets.length > 0;
  const nextPresets = hasSavedPresets
    ? normalizeCustomTacticPresets(saved.customTacticPresets, nextShape, nextCustomSlots)
    : current.customTacticPresets;
  const nextActivePresetId = hasSavedPresets
    ? resolveActiveTacticPresetId(
        nextPresets,
        saved.activeTacticPresetId ?? current.activeTacticPresetId,
      )
    : current.activeTacticPresetId;

  return {
    players: Array.isArray(saved.players) ? saved.players : current.players,
    matches: Array.isArray(saved.matches) ? saved.matches : current.matches,
    staff: saved.staff || current.staff,
    recruitmentCases: saved.recruitmentCases || current.recruitmentCases,
    shortlists: saved.shortlists || current.shortlists,
    trackedTargets: current.trackedTargets,
    saveDate: saved.saveDate || current.saveDate,
    nextFixture: saved.nextFixture || current.nextFixture,
    leagueStandingSub: saved.leagueStandingSub || current.leagueStandingSub,
    wageSpend: saved.wageSpend || current.wageSpend,
    balance: saved.balance || current.balance,
    clubName: saved.clubName || current.clubName,
    hydratedFmSave:
      replaceNullable && !(saved.localStorageCompacted && saved.hydratedFmSave === null)
        ? (saved.hydratedFmSave ?? null)
        : saved.hydratedFmSave || current.hydratedFmSave,
    activeShape: nextShape,
    customSlots: nextCustomSlots,
    customSlotsByShape: nextCustomSlotsByShape,
    customTacticPresets: nextPresets,
    activeTacticPresetId: nextActivePresetId,
    ...(saved.customSetPieceRoutines !== undefined
      ? { customSetPieceRoutines: saved.customSetPieceRoutines }
      : replaceNullable
        ? {}
        : current.customSetPieceRoutines
          ? { customSetPieceRoutines: current.customSetPieceRoutines }
          : {}),
    importedTrainingSchedule:
      replaceNullable || saved.importedTrainingSchedule !== undefined
        ? (saved.importedTrainingSchedule ?? null)
        : current.importedTrainingSchedule,
    applyToAnalystOnly:
      typeof saved.applyToAnalystOnly === 'boolean'
        ? saved.applyToAnalystOnly
        : current.applyToAnalystOnly,
    isDemoMode: false,
  };
}

/**
 * A backup file is a whole campaign, so it replaces the squad, matches and save
 * outright instead of merging. Only the plan fields keep a fallback, because an
 * old backup has no way to carry them.
 */
export function campaignFromBackup(
  imported: FmHubPersistedState,
  current: CampaignState,
  restoredTrackedTargets?: RecruitmentTarget[],
): CampaignState {
  const nextShape = imported.activeShape || current.activeShape;
  const importedByShape: PersistedCustomSlotsByShape = isSlotMap(imported.customSlotsByShape)
    ? { ...imported.customSlotsByShape }
    : {};
  const nextCustomSlots = imported.customSlots ?? importedByShape[nextShape] ?? [];
  const nextCustomSlotsByShape = setCustomSlotsForShape(
    importedByShape,
    nextShape,
    nextCustomSlots,
  );

  const nextCustomTacticPresets = normalizeCustomTacticPresets(
    imported.customTacticPresets,
    nextShape,
    nextCustomSlots,
  );
  const nextActiveTacticPresetId = resolveActiveTacticPresetId(
    nextCustomTacticPresets,
    imported.activeTacticPresetId,
  );

  return {
    players: imported.players,
    matches: imported.matches,
    staff: imported.staff || [],
    recruitmentCases: imported.recruitmentCases || [],
    shortlists: imported.shortlists || [],
    trackedTargets: restoredTrackedTargets ?? current.trackedTargets,
    saveDate: imported.saveDate,
    nextFixture: imported.nextFixture,
    leagueStandingSub: imported.leagueStandingSub,
    wageSpend: imported.wageSpend,
    balance: imported.balance,
    clubName: imported.clubName,
    hydratedFmSave: imported.hydratedFmSave,
    activeShape: nextShape,
    customSlots: nextCustomSlots,
    customSlotsByShape: nextCustomSlotsByShape,
    customTacticPresets: nextCustomTacticPresets,
    activeTacticPresetId: nextActiveTacticPresetId,
    ...(imported.customSetPieceRoutines && Object.keys(imported.customSetPieceRoutines).length > 0
      ? { customSetPieceRoutines: imported.customSetPieceRoutines }
      : {}),
    importedTrainingSchedule: imported.importedTrainingSchedule ?? null,
    applyToAnalystOnly: Boolean(imported.applyToAnalystOnly),
    isDemoMode: false,
  };
}

/** The shape written to localStorage, IndexedDB and the backup file. */
export function campaignPersistSnapshot(
  state: Omit<CampaignState, 'trackedTargets' | 'isDemoMode'>,
) {
  const customSlotsByShape = setCustomSlotsForShape(
    state.customSlotsByShape,
    state.activeShape,
    state.customSlots,
  );
  const customTacticPresets = syncActiveTacticPreset(
    state.customTacticPresets,
    state.activeTacticPresetId,
    state.activeShape,
    state.customSlots,
  );
  const activeTacticPresetId = resolveActiveTacticPresetId(
    customTacticPresets,
    state.activeTacticPresetId,
  );
  return {
    saveDate: state.saveDate,
    nextFixture: state.nextFixture,
    leagueStandingSub: state.leagueStandingSub,
    wageSpend: state.wageSpend,
    balance: state.balance,
    clubName: state.hydratedFmSave?.decodedPayload?.meta?.clubName || state.clubName,
    players: state.players,
    matches: state.matches,
    staff: state.staff,
    recruitmentCases: state.recruitmentCases,
    shortlists: state.shortlists,
    hydratedFmSave: state.hydratedFmSave,
    activeShape: state.activeShape,
    customSlots: state.customSlots,
    customSlotsByShape,
    customTacticPresets,
    activeTacticPresetId,
    ...(state.customSetPieceRoutines && Object.keys(state.customSetPieceRoutines).length > 0
      ? { customSetPieceRoutines: state.customSetPieceRoutines }
      : {}),
    importedTrainingSchedule: state.importedTrainingSchedule,
    applyToAnalystOnly: state.applyToAnalystOnly,
  };
}

export type CampaignPersistSnapshot = ReturnType<typeof campaignPersistSnapshot>;
