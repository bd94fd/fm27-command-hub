/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Companion store registry for v3 campaign backups (R238, R336).
 * Keeps zero heavy runtime imports so fmStorage.ts stays within startup bundle
 * budgets; key parity with all 10 source modules is locked in companionStores.test.ts.
 */

import { isMemoryStorage, resolveBrowserStorage, type StorageLike } from '../utils/browserStorage';
import {
  notifyGovernanceStoreUpdated,
  type GovernanceSyncStoreId,
} from '../utils/governanceStoreSync';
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
import {
  normalizeRoleWeightProfilesStore,
  type StoredRoleWeightProfiles,
} from '../utils/roleWeightProfilesSchema';
import {
  normalizeRadarDismissalsStore,
  type StoredRadarDismissals,
} from '../utils/managerActionRadarDismissalsSchema';
import { normalizeSavedMatchTables, type SavedMatchTable } from '../utils/savedMatchTablesSchema';
import { COMPANION_STORE_KEYS } from './storageKeyRegistry';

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
  roleWeightProfiles?: StoredRoleWeightProfiles;
  radarDismissals?: StoredRadarDismissals;
  savedMatchTables?: SavedMatchTable[];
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
    storageKey: COMPANION_STORE_KEYS.chatHistory,
    label: 'Analyst chat history',
  },
  {
    id: 'personalPlaybook',
    storageKey: COMPANION_STORE_KEYS.personalPlaybook,
    label: 'Personal playbooks',
  },
  {
    id: 'transferPlan',
    storageKey: COMPANION_STORE_KEYS.transferPlan,
    label: 'Transfer plan',
  },
  {
    id: 'contractPlan',
    storageKey: COMPANION_STORE_KEYS.contractPlan,
    label: 'Contract decisions',
  },
  {
    id: 'shortlistAgentQuotes',
    storageKey: COMPANION_STORE_KEYS.shortlistAgentQuotes,
    label: 'Shortlist agent quotes',
  },
  {
    id: 'clubDnaWeights',
    storageKey: COMPANION_STORE_KEYS.clubDnaWeights,
    label: 'Club DNA weights',
  },
  {
    id: 'progressionArchive',
    storageKey: COMPANION_STORE_KEYS.progressionArchive,
    label: 'Progression archive',
  },
  {
    id: 'matchdayCompanion',
    storageKey: COMPANION_STORE_KEYS.matchdayCompanion,
    label: 'Matchday companion',
  },
  {
    id: 'shortlistFilterPresets',
    storageKey: COMPANION_STORE_KEYS.shortlistFilterPresets,
    label: 'Shortlist filter presets',
  },
  {
    id: 'importedScoutingTargets',
    storageKey: COMPANION_STORE_KEYS.importedScoutingTargets,
    label: 'Imported scouting targets',
  },
  {
    id: 'mentoringPlan',
    storageKey: COMPANION_STORE_KEYS.mentoringPlan,
    label: 'Mentoring plans',
  },
  {
    id: 'tacticRoleOverrides',
    storageKey: COMPANION_STORE_KEYS.tacticRoleOverrides,
    label: 'Confirmed role locks',
  },
  {
    id: 'squadCustomColumns',
    storageKey: COMPANION_STORE_KEYS.squadCustomColumns,
    label: 'Squad table columns',
  },
  {
    id: 'binaryDictionary',
    storageKey: COMPANION_STORE_KEYS.binaryDictionary,
    label: 'Binary calibration dictionary',
  },
  {
    id: 'roleWeightProfiles',
    storageKey: COMPANION_STORE_KEYS.roleWeightProfiles,
    label: 'Role attribute weight profiles',
  },
  {
    id: 'radarDismissals',
    storageKey: COMPANION_STORE_KEYS.radarDismissals,
    label: 'Action Radar dismissals',
  },
  {
    id: 'savedMatchTables',
    storageKey: COMPANION_STORE_KEYS.savedMatchTables,
    label: 'Saved match tables',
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
  roleWeightProfiles?: number;
  savedMatchTables?: number;
}

const EPOCH_ISO = new Date(0).toISOString();
const RESTORE_MOVE_ID = (index: number) => `plan-restored-${index + 1}`;
const nonEmptyKeys = <T extends Record<string, unknown>>(obj: T): T | undefined =>
  Object.keys(obj).length > 0 ? obj : undefined;
const nonEmptyClubs = <T extends { clubs: Record<string, unknown> }>(obj: T): T | undefined =>
  Object.keys(obj.clubs).length > 0 ? obj : undefined;
const nonEmptyList = <T>(arr: T[]): T[] | undefined => (arr.length > 0 ? arr : undefined);

const COMPANION_NORMALIZERS: {
  [K in CompanionStoreId]: (raw: unknown) => CompanionStoresBackup[K];
} = {
  chatHistory: (raw) => nonEmptyClubs(normalizeChatHistoryStore(raw)),
  personalPlaybook: (raw) => {
    const n = normalizePersonalPlaybookStore(raw);
    return n.customPlaybooks.length === 0 && n.activePlaybookId === DEFAULT_PLAYBOOK_ID
      ? undefined
      : n;
  },
  transferPlan: (raw) => {
    if (isRecord(raw) && raw.version === 2 && isRecord(raw.clubs)) {
      return nonEmptyClubs(normalizeTransferPlanStore(raw, RESTORE_MOVE_ID));
    }
    const moves = normalizePlanMoves(raw, RESTORE_MOVE_ID);
    return moves.length > 0 ? { version: 1, moves } : undefined;
  },
  contractPlan: (raw) => nonEmptyClubs(normalizeContractPlanStore(raw)),
  shortlistAgentQuotes: (raw) => nonEmptyKeys(normalizeShortlistAgentQuotesStore(raw)),
  clubDnaWeights: (raw) => normalizeClubDnaWeightsStore(raw) ?? undefined,
  progressionArchive: (raw) => nonEmptyList(normalizeProgressionArchiveStore(raw)),
  matchdayCompanion: (raw) => {
    const n = normalizeMatchdayCompanionState(raw);
    return n.fixtureOrder.length === 0 && !n.wakeLockEnabled ? undefined : n;
  },
  shortlistFilterPresets: (raw) =>
    nonEmptyList(normalizeShortlistFilterPresetsStore(raw, EPOCH_ISO)),
  importedScoutingTargets: (raw) =>
    Array.isArray(raw)
      ? nonEmptyList(
          raw.filter(
            (item): item is RecruitmentTarget =>
              isRecord(item) && typeof item.name === 'string' && item.name.trim().length > 0,
          ),
        )
      : undefined,
  mentoringPlan: (raw) => nonEmptyClubs(normalizeMentoringPlanStore(raw)),
  tacticRoleOverrides: (raw) => {
    const n = normalizeTacticRoleOverridesStore(raw);
    return Object.keys(n.bySlot).length > 0 || Object.keys(n.byFingerprint).length > 0
      ? n
      : undefined;
  },
  squadCustomColumns: (raw) => nonEmptyKeys(normalizeSquadCustomColumnsStore(raw)),
  binaryDictionary: (raw) => {
    if (!isRecord(raw)) return undefined;
    const n = normalizeFm27BinaryDictionaryStore(raw, {
      fallbackFmBuild: DEFAULT_FM27_DICTIONARY_BUILD,
      fallbackUpdatedAtIso: EPOCH_ISO,
    });
    return DICT_MAP_KEYS.some((key) => Object.keys(n[key]).length > 0) ? n : undefined;
  },
  roleWeightProfiles: (raw) => nonEmptyClubs(normalizeRoleWeightProfilesStore(raw)),
  radarDismissals: (raw) => nonEmptyClubs(normalizeRadarDismissalsStore(raw)),
  savedMatchTables: (raw) => nonEmptyList(normalizeSavedMatchTables(raw)),
};

/**
 * Purely validates and normalizes a companionStores object from a v3 backup.
 */
export function normalizeCompanionStoresBackup(raw: unknown): CompanionStoresBackup {
  if (!isRecord(raw)) return {};
  const result: CompanionStoresBackup = {};
  for (const entry of COMPANION_STORE_REGISTRY) {
    const value = COMPANION_NORMALIZERS[entry.id](raw[entry.id]);
    if (value !== undefined) {
      (result as Record<string, unknown>)[entry.id] = value;
    }
  }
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

const keyCount = (obj: Record<string, unknown> | undefined): number =>
  obj ? Object.keys(obj).length : 0;

const sumValues = <T>(rec: Record<string, T> | undefined, fn: (v: T) => number): number =>
  rec ? Object.values(rec).reduce((sum, item) => sum + fn(item), 0) : 0;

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
  return {
    transferPlanMoves: stores.transferPlan
      ? stores.transferPlan.version === 2
        ? sumValues(stores.transferPlan.clubs, (list) => list.length)
        : stores.transferPlan.moves.length
      : 0,
    contractDecisions: sumValues(stores.contractPlan?.clubs, keyCount),
    customPlaybooks: stores.personalPlaybook?.customPlaybooks.length ?? 0,
    hasCustomDna: isCustomDna(stores.clubDnaWeights),
    analystChatTurns: sumValues(stores.chatHistory?.clubs, (club) => club.turns.length),
    agentQuotes: keyCount(stores.shortlistAgentQuotes),
    progressionSnapshots: stores.progressionArchive?.length ?? 0,
    matchdayChecklists: stores.matchdayCompanion?.fixtureOrder.length ?? 0,
    shortlistFilterPresets: stores.shortlistFilterPresets?.length ?? 0,
    importedScoutingTargets: stores.importedScoutingTargets?.length ?? 0,
    mentoringPlans: sumValues(stores.mentoringPlan?.clubs, (club) => club.groups.length),
    tacticRoleOverrides:
      keyCount(stores.tacticRoleOverrides?.bySlot) +
      keyCount(stores.tacticRoleOverrides?.byFingerprint),
    squadCustomColumns: keyCount(stores.squadCustomColumns),
    binaryDictionaryMappings: stores.binaryDictionary
      ? DICT_MAP_KEYS.reduce((sum, key) => sum + keyCount(stores.binaryDictionary![key]), 0)
      : 0,
    roleWeightProfiles: sumValues(stores.roleWeightProfiles?.clubs, (club) => club.profiles.length),
    savedMatchTables: stores.savedMatchTables?.length ?? 0,
  };
}

export function readCurrentCompanionStoresSummary(
  storage: StorageLike | null = resolveBrowserStorage(),
): CompanionStoresSummary {
  return summarizeCompanionStores(readCompanionStoresForBackup(storage))!;
}

const SAME_TAB_SYNC_STORES: readonly GovernanceSyncStoreId[] = [
  'tacticRoleOverrides',
  'binaryDictionary',
  'radarDismissals',
  'shortlistAgentQuotes',
  'mentoringPlan',
];

export function notifySameTabCompanionStores(
  storage: StorageLike | null,
  only?: readonly string[],
): void {
  if (!storage) return;
  for (const id of SAME_TAB_SYNC_STORES) {
    if (!only || only.includes(id)) notifyGovernanceStoreUpdated(id, storage);
  }
}

/**
 * Removes every companion store key listed in COMPANION_STORE_REGISTRY from
 * browser storage. Returns `false` if any removal fails, while continuing to
 * clear remaining keys (returns `true` when storage is unavailable).
 */
export function clearAllCompanionStores(
  storage: StorageLike | null = resolveBrowserStorage(),
): boolean {
  if (!storage) return true;
  const shouldBroadcast = !isMemoryStorage(storage);
  let allCleared = true;
  for (const entry of COMPANION_STORE_REGISTRY) {
    try {
      storage.removeItem(entry.storageKey);
      if (SAME_TAB_SYNC_STORES.includes(entry.id as GovernanceSyncStoreId)) {
        notifyGovernanceStoreUpdated(entry.id as GovernanceSyncStoreId, storage);
      }
      if (shouldBroadcast) {
        publishCrossTabUpdate(entry.id, { action: 'clear', revision: 0 });
      }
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
  options?: { silentCrossTab?: boolean; silentSameTab?: boolean },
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
    if (!options?.silentSameTab) {
      notifySameTabCompanionStores(storage);
    }
    if (!options?.silentCrossTab && !isMemoryStorage(storage)) {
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
