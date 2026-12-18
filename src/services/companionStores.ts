/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Companion store registry for v3 campaign backups (R238, R336).
 * Keeps zero heavy runtime imports so fmStorage.ts stays within startup bundle
 * budgets; key parity with all 10 source modules is locked in companionStores.test.ts.
 */

import { resolveBrowserStorage, type StorageLike } from '../utils/browserStorage';
import { publishCrossTabUpdate } from './crossTabSync';
import { normalizeChatHistoryStore, type StoredClubChatRecord } from './chatStorage';
import {
  DEFAULT_PLAYBOOK_ID,
  normalizePersonalPlaybookStore,
  type PersonalPlaybookStore,
} from '../utils/personalPlaybookSchema';
import {
  normalizePlanMoves,
  normalizeTransferPlanStore,
  type StoredTransferPlan,
} from './transferPlan';
import {
  normalizeContractPlan as normalizeContractPlanStore,
  type ContractPlanDecisions,
} from './contractPlan';
import { normalizeMentoringPlanStore, type StoredMentoringPlan } from './mentoringPlan';
import {
  normalizeShortlistAgentQuotes as normalizeShortlistAgentQuotesStore,
  type ShortlistAgentQuoteMap,
} from '../utils/shortlistAgentQuotesSchema';
import {
  DEFAULT_CLUB_DNA_WEIGHTS,
  normalizeClubDnaWeights as normalizeClubDnaWeightsStore,
  type ClubDnaPillarWeights,
} from '../utils/clubDnaWeightsSchema';
import {
  normalizeProgressionArchive as normalizeProgressionArchiveStore,
  type ProgressionSnapshot,
} from '../utils/progressionArchiveSchema';
import {
  normalizeMatchdayCompanionState,
  type PersistedMatchdayCompanionState,
} from '../utils/matchdayCompanionState';
import { isRecord } from '../utils/storeSchemaGuards';
import {
  normalizeShortlistFilterPresets as normalizeShortlistFilterPresetsStore,
  type ShortlistFilterPreset,
} from '../utils/shortlistFilterPresetsSchema';
import type { RecruitmentTarget } from '../types/fmSave';
import {
  normalizeTacticRoleOverrides as normalizeTacticRoleOverridesStore,
  type StoredTacticRoleOverrides,
} from '../utils/tacticRoleOverridesSchema';
import {
  normalizeSquadCustomColumns as normalizeSquadCustomColumnsStore,
  type PersistedColumnMap,
} from '../utils/squadCustomColumnsSchema';
import {
  DEFAULT_FM27_DICTIONARY_BUILD,
  DICT_MAP_KEYS,
  normalizeFm27BinaryDictionary as normalizeFm27BinaryDictionaryStore,
  type Fm27BinaryDictionary,
} from '../utils/fm27BinaryDictionarySchema';

export interface PersistedChatHistoryPayload {
  version: 1;
  clubs: Record<string, StoredClubChatRecord>;
}

export type PersistedTransferPlanPayload = StoredTransferPlan;

export interface PersistedContractPlanPayload {
  v: 1;
  clubs: Record<string, ContractPlanDecisions>;
}

export interface CompanionStoresBackup {
  chatHistory?: PersistedChatHistoryPayload;
  personalPlaybook?: PersonalPlaybookStore;
  transferPlan?: PersistedTransferPlanPayload;
  contractPlan?: PersistedContractPlanPayload;
  shortlistAgentQuotes?: ShortlistAgentQuoteMap;
  clubDnaWeights?: ClubDnaPillarWeights;
  progressionArchive?: ProgressionSnapshot[];
  matchdayCompanion?: PersistedMatchdayCompanionState;
  shortlistFilterPresets?: ShortlistFilterPreset[];
  importedScoutingTargets?: RecruitmentTarget[];
  mentoringPlan?: StoredMentoringPlan;
  tacticRoleOverrides?: StoredTacticRoleOverrides;
  squadCustomColumns?: PersistedColumnMap;
  binaryDictionary?: Fm27BinaryDictionary;
}

export type CompanionStoreId = keyof CompanionStoresBackup;

export interface CompanionStoreEntry {
  id: CompanionStoreId;
  storageKey: string;
  label: string;
}

/**
 * Canonical registry of all ten user-authored localStorage companion stores
 * bundled in v3 backups and atomically replaced on restore.
 */
export const COMPANION_STORE_REGISTRY: readonly CompanionStoreEntry[] = [
  {
    id: 'chatHistory',
    storageKey: 'fm27_command_hub_chat_history_v1',
    label: 'Analyst chat history',
  },
  {
    id: 'personalPlaybook',
    storageKey: 'fm27_personal_playbook_v1',
    label: 'Personal playbooks',
  },
  {
    id: 'transferPlan',
    storageKey: 'fm27_command_hub_transfer_plan_v1',
    label: 'Transfer plan',
  },
  {
    id: 'contractPlan',
    storageKey: 'fm27_contract_plan_v1',
    label: 'Contract decisions',
  },
  {
    id: 'shortlistAgentQuotes',
    storageKey: 'fm27_shortlist_agent_quotes_v1',
    label: 'Shortlist agent quotes',
  },
  {
    id: 'clubDnaWeights',
    storageKey: 'fm27_club_dna_weights_v3',
    label: 'Club DNA weights',
  },
  {
    id: 'progressionArchive',
    storageKey: 'fm27_command_hub_progression_archive_v1',
    label: 'Progression archive',
  },
  {
    id: 'matchdayCompanion',
    storageKey: 'fm27_command_hub_matchday_companion_v1',
    label: 'Matchday companion',
  },
  {
    id: 'shortlistFilterPresets',
    storageKey: 'fm27_shortlist_filter_presets_v1',
    label: 'Shortlist filter presets',
  },
  {
    id: 'importedScoutingTargets',
    storageKey: 'fm27_imported_scouting_targets_v1',
    label: 'Imported scouting targets',
  },
  {
    id: 'mentoringPlan',
    storageKey: 'fm27_mentoring_plan_v1',
    label: 'Mentoring plans',
  },
  {
    id: 'tacticRoleOverrides',
    storageKey: 'fm27_tactic_role_overrides_v1',
    label: 'Confirmed role locks',
  },
  {
    id: 'squadCustomColumns',
    storageKey: 'fm27_squad_custom_columns_v1',
    label: 'Squad table columns',
  },
  {
    id: 'binaryDictionary',
    storageKey: 'fm27_binary_dictionary_v1',
    label: 'Binary calibration dictionary',
  },
] as const;

export interface CompanionStoresSummary {
  transferPlanMoves: number;
  contractDecisions: number;
  customPlaybooks: number;
  hasCustomDna: boolean;
  analystChatTurns: number;
  agentQuotes: number;
  progressionSnapshots: number;
  matchdayChecklists: number;
  shortlistFilterPresets: number;
  importedScoutingTargets: number;
  mentoringPlans: number;
  tacticRoleOverrides: number;
  squadCustomColumns: number;
  binaryDictionaryMappings: number;
}

function normalizeChatHistory(raw: unknown): PersistedChatHistoryPayload | undefined {
  const normalized = normalizeChatHistoryStore(raw);
  return Object.keys(normalized.clubs).length > 0 ? normalized : undefined;
}

function normalizePersonalPlaybook(raw: unknown): PersonalPlaybookStore | undefined {
  const normalized = normalizePersonalPlaybookStore(raw);
  if (
    normalized.customPlaybooks.length === 0 &&
    normalized.activePlaybookId === DEFAULT_PLAYBOOK_ID
  ) {
    return undefined;
  }
  return normalized;
}

function normalizeTransferPlan(raw: unknown): PersistedTransferPlanPayload | undefined {
  if (isRecord(raw) && raw.version === 2 && isRecord(raw.clubs)) {
    const normalized = normalizeTransferPlanStore(raw, (index) => `plan-restored-${index + 1}`);
    return Object.keys(normalized.clubs).length > 0 ? normalized : undefined;
  }
  const moves = normalizePlanMoves(raw, (index) => `plan-restored-${index + 1}`);
  return moves.length > 0 ? { version: 1, moves } : undefined;
}

function normalizeContractPlan(raw: unknown): PersistedContractPlanPayload | undefined {
  const normalized = normalizeContractPlanStore(raw);
  return Object.keys(normalized.clubs).length > 0 ? normalized : undefined;
}

function normalizeShortlistAgentQuotes(raw: unknown): ShortlistAgentQuoteMap | undefined {
  const normalized = normalizeShortlistAgentQuotesStore(raw);
  return Object.keys(normalized).length > 0 ? normalized : undefined;
}

function normalizeClubDnaWeights(raw: unknown): ClubDnaPillarWeights | undefined {
  return normalizeClubDnaWeightsStore(raw) ?? undefined;
}

function normalizeProgressionArchive(raw: unknown): ProgressionSnapshot[] | undefined {
  const valid = normalizeProgressionArchiveStore(raw);
  return valid.length > 0 ? valid : undefined;
}

function normalizeMatchdayCompanion(raw: unknown): PersistedMatchdayCompanionState | undefined {
  const normalized = normalizeMatchdayCompanionState(raw);
  if (normalized.fixtureOrder.length === 0 && !normalized.wakeLockEnabled) {
    return undefined;
  }
  return normalized;
}

function normalizeShortlistFilterPresets(raw: unknown): ShortlistFilterPreset[] | undefined {
  const presets = normalizeShortlistFilterPresetsStore(raw, new Date(0).toISOString());
  return presets.length > 0 ? presets : undefined;
}

function normalizeImportedScoutingTargets(raw: unknown): RecruitmentTarget[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const targets = raw.filter(
    (item): item is RecruitmentTarget =>
      isRecord(item) && typeof item.name === 'string' && item.name.trim().length > 0,
  );
  return targets.length > 0 ? targets : undefined;
}

function normalizeMentoringPlan(raw: unknown): StoredMentoringPlan | undefined {
  const normalized = normalizeMentoringPlanStore(raw);
  return Object.keys(normalized.clubs).length > 0 ? normalized : undefined;
}

function normalizeTacticRoleOverrides(raw: unknown): StoredTacticRoleOverrides | undefined {
  const normalized = normalizeTacticRoleOverridesStore(raw);
  return Object.keys(normalized.bySlot).length > 0 ||
    Object.keys(normalized.byFingerprint).length > 0
    ? normalized
    : undefined;
}

function normalizeSquadCustomColumns(raw: unknown): PersistedColumnMap | undefined {
  const normalized = normalizeSquadCustomColumnsStore(raw);
  return Object.keys(normalized).length > 0 ? normalized : undefined;
}

function normalizeBinaryDictionary(raw: unknown): Fm27BinaryDictionary | undefined {
  if (!isRecord(raw)) return undefined;
  const normalized = normalizeFm27BinaryDictionaryStore(raw, {
    fallbackFmBuild: DEFAULT_FM27_DICTIONARY_BUILD,
    fallbackUpdatedAtIso: new Date(0).toISOString(),
  });
  const total = DICT_MAP_KEYS.reduce((sum, key) => sum + Object.keys(normalized[key]).length, 0);
  return total > 0 ? normalized : undefined;
}

/**
 * Purely validates and normalizes a companionStores object from a v3 backup.
 */
export function normalizeCompanionStoresBackup(raw: unknown): CompanionStoresBackup {
  if (!isRecord(raw)) return {};
  const result: CompanionStoresBackup = {};
  const chatHistory = normalizeChatHistory(raw.chatHistory);
  if (chatHistory) result.chatHistory = chatHistory;
  const personalPlaybook = normalizePersonalPlaybook(raw.personalPlaybook);
  if (personalPlaybook) result.personalPlaybook = personalPlaybook;
  const transferPlan = normalizeTransferPlan(raw.transferPlan);
  if (transferPlan) result.transferPlan = transferPlan;
  const contractPlan = normalizeContractPlan(raw.contractPlan);
  if (contractPlan) result.contractPlan = contractPlan;
  const shortlistAgentQuotes = normalizeShortlistAgentQuotes(raw.shortlistAgentQuotes);
  if (shortlistAgentQuotes) result.shortlistAgentQuotes = shortlistAgentQuotes;
  const clubDnaWeights = normalizeClubDnaWeights(raw.clubDnaWeights);
  if (clubDnaWeights) result.clubDnaWeights = clubDnaWeights;
  const progressionArchive = normalizeProgressionArchive(raw.progressionArchive);
  if (progressionArchive) result.progressionArchive = progressionArchive;
  const matchdayCompanion = normalizeMatchdayCompanion(raw.matchdayCompanion);
  if (matchdayCompanion) result.matchdayCompanion = matchdayCompanion;
  const shortlistFilterPresets = normalizeShortlistFilterPresets(raw.shortlistFilterPresets);
  if (shortlistFilterPresets) result.shortlistFilterPresets = shortlistFilterPresets;
  const importedScoutingTargets = normalizeImportedScoutingTargets(raw.importedScoutingTargets);
  if (importedScoutingTargets) result.importedScoutingTargets = importedScoutingTargets;
  const mentoringPlan = normalizeMentoringPlan(raw.mentoringPlan);
  if (mentoringPlan) result.mentoringPlan = mentoringPlan;
  const tacticRoleOverrides = normalizeTacticRoleOverrides(raw.tacticRoleOverrides);
  if (tacticRoleOverrides) result.tacticRoleOverrides = tacticRoleOverrides;
  const squadCustomColumns = normalizeSquadCustomColumns(raw.squadCustomColumns);
  if (squadCustomColumns) result.squadCustomColumns = squadCustomColumns;
  const binaryDictionary = normalizeBinaryDictionary(raw.binaryDictionary);
  if (binaryDictionary) result.binaryDictionary = binaryDictionary;
  return result;
}

/**
 * Reads and normalizes all ten companion stores from browser storage for v3 backup export.
 */
export function readCompanionStoresForBackup(
  storage: StorageLike | null = resolveBrowserStorage(),
): CompanionStoresBackup {
  if (!storage) return {};
  const rawMap: Record<string, unknown> = {};
  for (const entry of COMPANION_STORE_REGISTRY) {
    try {
      const raw = storage.getItem(entry.storageKey);
      if (!raw) continue;
      rawMap[entry.id] = JSON.parse(raw);
    } catch {
      // Ignore corrupt/unreadable companion store entries during export
    }
  }
  return normalizeCompanionStoresBackup(rawMap);
}

function isCustomDna(weights: ClubDnaPillarWeights | undefined): boolean {
  if (!weights) return false;
  return (
    weights.physicalIntensity !== DEFAULT_CLUB_DNA_WEIGHTS.physicalIntensity ||
    weights.technicalSecurity !== DEFAULT_CLUB_DNA_WEIGHTS.technicalSecurity ||
    weights.tacticalDiscipline !== DEFAULT_CLUB_DNA_WEIGHTS.tacticalDiscipline ||
    weights.aerialDominance !== DEFAULT_CLUB_DNA_WEIGHTS.aerialDominance
  );
}

/**
 * Computes human-readable companion store counts for BackupRestoreConfirmModal.
 */
export function summarizeCompanionStores(
  stores: CompanionStoresBackup | undefined,
): CompanionStoresSummary | undefined {
  if (!stores) return undefined;
  const transferPlanMoves = stores.transferPlan
    ? stores.transferPlan.version === 2
      ? Object.values(stores.transferPlan.clubs).reduce((sum, list) => sum + list.length, 0)
      : stores.transferPlan.moves.length
    : 0;
  const contractDecisions = stores.contractPlan
    ? Object.values(stores.contractPlan.clubs).reduce(
        (sum, clubMap) => sum + Object.keys(clubMap).length,
        0,
      )
    : 0;
  const customPlaybooks = stores.personalPlaybook?.customPlaybooks.length ?? 0;
  const hasCustomDna = isCustomDna(stores.clubDnaWeights);
  const analystChatTurns = stores.chatHistory
    ? Object.values(stores.chatHistory.clubs).reduce((sum, club) => sum + club.turns.length, 0)
    : 0;
  const agentQuotes = stores.shortlistAgentQuotes
    ? Object.keys(stores.shortlistAgentQuotes).length
    : 0;
  const progressionSnapshots = stores.progressionArchive?.length ?? 0;
  const matchdayChecklists = stores.matchdayCompanion?.fixtureOrder.length ?? 0;
  const shortlistFilterPresets = stores.shortlistFilterPresets?.length ?? 0;
  const importedScoutingTargets = stores.importedScoutingTargets?.length ?? 0;
  const mentoringPlans = stores.mentoringPlan
    ? Object.values(stores.mentoringPlan.clubs).reduce((sum, club) => sum + club.groups.length, 0)
    : 0;
  const tacticRoleOverrides = stores.tacticRoleOverrides
    ? Object.keys(stores.tacticRoleOverrides.bySlot).length +
      Object.keys(stores.tacticRoleOverrides.byFingerprint).length
    : 0;
  const squadCustomColumns = stores.squadCustomColumns
    ? Object.keys(stores.squadCustomColumns).length
    : 0;
  const binaryDictionaryMappings = stores.binaryDictionary
    ? DICT_MAP_KEYS.reduce((sum, key) => sum + Object.keys(stores.binaryDictionary![key]).length, 0)
    : 0;

  return {
    transferPlanMoves,
    contractDecisions,
    customPlaybooks,
    hasCustomDna,
    analystChatTurns,
    agentQuotes,
    progressionSnapshots,
    matchdayChecklists,
    shortlistFilterPresets,
    importedScoutingTargets,
    mentoringPlans,
    tacticRoleOverrides,
    squadCustomColumns,
    binaryDictionaryMappings,
  };
}

export function readCurrentCompanionStoresSummary(
  storage: StorageLike | null = resolveBrowserStorage(),
): CompanionStoresSummary {
  return summarizeCompanionStores(readCompanionStoresForBackup(storage))!;
}

/**
 * Removes every companion store key listed in COMPANION_STORE_REGISTRY from
 * browser storage. Returns `false` if storage is unavailable or any removal
 * fails, while continuing to clear remaining keys.
 */
export function clearAllCompanionStores(
  storage: StorageLike | null = resolveBrowserStorage(),
): boolean {
  if (!storage) return false;
  let allCleared = true;
  for (const entry of COMPANION_STORE_REGISTRY) {
    try {
      storage.removeItem(entry.storageKey);
      publishCrossTabUpdate(entry.id);
    } catch (err) {
      allCleared = false;
      console.warn(`Failed to clear companion store "${entry.id}":`, err);
    }
  }
  return allCleared;
}

/**
 * Atomically replaces all ten companion stores in localStorage.
 * If any write or removal throws mid-restore, rolls back all ten keys to their
 * pre-restore values and returns false.
 */
export function replaceCompanionStores(
  stores: CompanionStoresBackup | undefined,
  storage: StorageLike | null = resolveBrowserStorage(),
  options?: { silentCrossTab?: boolean },
): boolean {
  if (!storage) return false;
  const previous = new Map<string, string | null>();
  for (const entry of COMPANION_STORE_REGISTRY) {
    try {
      previous.set(entry.storageKey, storage.getItem(entry.storageKey));
    } catch {
      return false;
    }
  }

  let failedStorageKey: string | null = null;
  try {
    for (const entry of COMPANION_STORE_REGISTRY) {
      failedStorageKey = entry.storageKey;
      const incoming = stores?.[entry.id];
      if (incoming !== undefined) {
        storage.setItem(entry.storageKey, JSON.stringify(incoming));
      } else {
        storage.removeItem(entry.storageKey);
      }
    }
    failedStorageKey = null;
    if (!options?.silentCrossTab) {
      for (const entry of COMPANION_STORE_REGISTRY) {
        publishCrossTabUpdate(entry.id);
      }
    }
    return true;
  } catch (err) {
    console.warn('Failed to write companion stores during backup restore; rolling back:', err);
    // Phase 1: remove newly created keys and clear mutated keys first so tight
    // localStorage quota is freed before writing prior values back, without
    // wiping keys whose stored value is already equal to its pre-restore value.
    const keysToRestore: Array<{ key: string; prevValue: string }> = [];
    for (const entry of COMPANION_STORE_REGISTRY) {
      const prevValue = previous.get(entry.storageKey) ?? null;
      let currentValue: string | null | undefined;
      try {
        currentValue = storage.getItem(entry.storageKey);
      } catch {
        currentValue = undefined;
      }
      if (currentValue !== prevValue) {
        if (currentValue !== null) {
          try {
            storage.removeItem(entry.storageKey);
          } catch {
            // Best-effort removal per key
          }
        }
        if (prevValue !== null) {
          keysToRestore.push({ key: entry.storageKey, prevValue });
        }
      } else if (entry.storageKey === failedStorageKey && prevValue !== null) {
        keysToRestore.push({ key: entry.storageKey, prevValue });
      }
    }
    // Phase 2: restore prior values after freeing space occupied by incoming data.
    for (const { key, prevValue } of keysToRestore) {
      try {
        storage.setItem(key, prevValue);
      } catch {
        // Best-effort rollback per key
      }
    }
    return false;
  }
}
