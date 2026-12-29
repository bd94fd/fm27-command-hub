/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Zero-dependency canonical registry of persisted localStorage keys for core
 * campaign state, all 17 companion stores, all 5 device-local reset keys, and
 * cross-tab IndexedDB fallback beacons.
 *
 * Kept strictly free of runtime imports so fmStorage.ts, companionStores.ts,
 * crossTabSync.ts, and AppErrorBoundaryFallback.tsx share a single source of
 * truth without increasing startup bundle weight.
 */

export const FM27_STORAGE_KEY = 'fm27_command_hub_state_v1';
export const FM27_STORAGE_META_KEY = 'fm27_command_hub_state_meta_v1';
export const FM27_PREV_SNAPSHOT_KEY = 'fm27_command_hub_prev_snapshot_v1';
export const FM27_HYDRATED_SAVE_KEY = 'fm27_command_hub_hydrated_save_v1';
export const FM27_TRACKED_TARGETS_KEY = 'fm27_command_hub_tracked_targets_v1';

export const COMPANION_STORE_KEYS = {
  chatHistory: 'fm27_command_hub_chat_history_v1',
  personalPlaybook: 'fm27_personal_playbook_v1',
  transferPlan: 'fm27_command_hub_transfer_plan_v1',
  contractPlan: 'fm27_contract_plan_v1',
  shortlistAgentQuotes: 'fm27_shortlist_agent_quotes_v1',
  clubDnaWeights: 'fm27_club_dna_weights_v3',
  progressionArchive: 'fm27_command_hub_progression_archive_v1',
  matchdayCompanion: 'fm27_command_hub_matchday_companion_v1',
  shortlistFilterPresets: 'fm27_shortlist_filter_presets_v1',
  importedScoutingTargets: 'fm27_imported_scouting_targets_v1',
  mentoringPlan: 'fm27_mentoring_plan_v1',
  tacticRoleOverrides: 'fm27_tactic_role_overrides_v1',
  squadCustomColumns: 'fm27_squad_custom_columns_v1',
  binaryDictionary: 'fm27_binary_dictionary_v1',
  roleWeightProfiles: 'fm27_role_weight_profiles_v1',
  radarDismissals: 'fm27_manager_action_radar_dismissals_v1',
  savedMatchTables: 'fm27_saved_match_tables_v1',
} as const;

export type CompanionStoreKeyId = keyof typeof COMPANION_STORE_KEYS;

export const COMPANION_STORE_IDS = Object.keys(
  COMPANION_STORE_KEYS,
) as readonly CompanionStoreKeyId[];

export const COMPANION_STORE_STORAGE_KEYS = Object.values(
  COMPANION_STORE_KEYS,
) as readonly (typeof COMPANION_STORE_KEYS)[CompanionStoreKeyId][];

export const FM27_IMPORTED_SCOUTING_TARGETS_KEY = COMPANION_STORE_KEYS.importedScoutingTargets;

export const FM27_VIEW_PREFS_KEY = 'fm27_view_prefs_v1';
export const FM27_RECENT_VIEWS_KEY = 'fm27_recent_views_v1';
export const FM27_FIRST_TASKS_DISMISSED_KEY = 'fm27_first_tasks_dismissed_v1';
export const FM27_DECODE_TARGET_KEY = 'fm27_decode_target_v1';
export const FM27_BUILD_MEMORY_KEY = 'fm27-build-memory-v1';

export const DEVICE_LOCAL_RESET_STORAGE_KEYS = [
  FM27_VIEW_PREFS_KEY,
  FM27_RECENT_VIEWS_KEY,
  FM27_FIRST_TASKS_DISMISSED_KEY,
  FM27_DECODE_TARGET_KEY,
  FM27_BUILD_MEMORY_KEY,
] as const;

export const CROSS_TAB_IDB_BEACON_KEYS = {
  snapshotHistory: 'fm27_cross_tab_beacon_snapshot_history_v1',
  chronicleChapters: 'fm27_cross_tab_beacon_chronicle_chapters_v1',
  saveLibrary: 'fm27_cross_tab_beacon_save_library_v1',
} as const;

export const CROSS_TAB_CAMPAIGN_ROLLBACK_BEACON_KEY = 'fm27_cross_tab_beacon_campaign_rollback_v1';

export const CROSS_TAB_IDB_BEACON_STORAGE_KEYS = [
  CROSS_TAB_IDB_BEACON_KEYS.snapshotHistory,
  CROSS_TAB_IDB_BEACON_KEYS.chronicleChapters,
  CROSS_TAB_IDB_BEACON_KEYS.saveLibrary,
  CROSS_TAB_CAMPAIGN_ROLLBACK_BEACON_KEY,
] as const;

export const CORE_RESET_STORAGE_KEYS = [
  FM27_STORAGE_KEY,
  FM27_STORAGE_META_KEY,
  FM27_PREV_SNAPSHOT_KEY,
  FM27_TRACKED_TARGETS_KEY,
  ...COMPANION_STORE_STORAGE_KEYS,
  ...DEVICE_LOCAL_RESET_STORAGE_KEYS,
  ...CROSS_TAB_IDB_BEACON_STORAGE_KEYS,
] as const;
