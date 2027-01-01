/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Allow-listed PostHog analytics event catalog and property sanitizer.
 * Loaded lazily by `telemetry.ts` when PostHog initializes so cold-start
 * bundles do not pay the static cost of the full event schema table.
 */

import {
  USAGE_FEATURES,
  USAGE_SECTIONS,
  USAGE_TRANSPORTS,
  type UsageFeature,
  type UsageSection,
  type UsageTransport,
} from '../types/usageSignals';
import { ACTIVATION_ENUM_SPECS } from './activationFunnel';
import { SAFE_SENTRY_RELEASE_RE } from './sentryRelease';

const MAX_SAFE_ANALYTICS_INT = 1_000_000;

const E = (list: string): readonly string[] => list.split('|');

type OnboardingSurfaceValue =
  | 'hub_onboarding_card'
  | 'mobile_club_home'
  | 'mobile_onboarding_banner'
  | 'mobile_onboarding_guide'
  | 'non_hub_empty_state';
type ViewportClassValue = 'mobile' | 'desktop';
type DecodeTargetValue = 'local' | 'server';
type ImportEntryPointValue =
  | 'file_ingest'
  | 'onboarding'
  | 'quick_sync'
  | 'demo_banner'
  | 'save_library'
  | 'shortlist_view'
  | 'finances_empty_state'
  | 'league_empty_state'
  | 'journey_empty_state'
  | 'chat_upload'
  | 'drag_drop'
  | 'paste'
  | 'pwa_launch'
  | 'partial_recovery_retry';
type PartialRecoveryOutcomeValue = 'confirmed' | 'restored' | 'retried';
type ImportFileKindValue = 'fm_save' | 'squad_view';
type RejectedImportFileKindValue = 'fmf_archive' | 'backup_json' | 'image' | 'unsupported';
type DaysSinceVisitBucketValue =
  'first_visit' | '0d' | '1d' | '2_3d' | '4_7d' | '8_14d' | '15_30d' | '31d_plus';
type SaveSyncCountBucketValue = '0' | '1' | '2_3' | '4_9' | '10_plus';
type FmSaveFailureReasonValue =
  | 'not_fm_save'
  | 'unsupported_game'
  | 'corrupt_save'
  | 'out_of_memory'
  | 'memfs_limit'
  | 'worker_init_failed'
  | 'server_unauthorized'
  | 'server_timeout'
  | 'server_unreachable'
  | 'unknown_error'
  | 'offline_server_route'
  | 'cancelled_by_user';
type SquadViewFormatValue = 'csv' | 'html' | 'htm' | 'rtf' | 'txt';
type SquadViewDestinationValue = 'managed_squad' | 'recruitment_shortlist';
type SquadViewFailureReasonValue =
  'missing_columns' | 'no_player_rows' | 'parse_error' | 'storage_quota' | 'unexpected_error';
type BackupImportFailureReasonValue =
  | 'file_read_error'
  | 'empty_file'
  | 'invalid_json'
  | 'invalid_schema'
  | 'storage_write_failed'
  | 'runtime_load_failed';
type BackupExportFailureReasonValue = 'download_failed' | 'export_error' | 'runtime_load_failed';
type ReportExportFailureStageValue = 'prepare' | 'download' | 'render' | 'print';
type ShareLinkFailureReasonValue = 'payload_too_large' | 'copy_failed' | 'share_failed';
type StorageWriteStoreValue =
  | 'save_history'
  | 'save_chronicle'
  | 'save_library'
  | 'role_weight_profiles'
  | 'transfer_plan'
  | 'shortlist_agent_quotes'
  | 'club_dna_weights'
  | 'mentoring_plan'
  | 'saved_match_tables'
  | 'personal_playbook';
type StorageWriteOperationValue = 'put' | 'delete' | 'restore' | 'reorder' | 'clear';
type SaveLibrarySwitchFailureStageValue =
  'missing_cached_payload' | 'hydrate_cached_save' | 'load_runtime';
type TrainingScheduleFailureReasonValue = 'parse_error' | 'file_read_error';
type PwaInstallPromptOutcomeValue = 'accepted' | 'dismissed' | 'unavailable';
type MatchSourceValue = 'MANUAL' | 'FM_SAVE' | 'BASELINE' | 'CHAT';
type ReportKindValue =
  | 'squad'
  | 'staff'
  | 'matches'
  | 'finances'
  | 'contracts'
  | 'tactics'
  | 'shortlist'
  | 'season_recap'
  | 'save_chronicle'
  | 'player_card'
  | 'calibration_dictionary'
  | 'calibration_probe';
type OnboardingHelpActionValue =
  | 'save_location_guide'
  | 'squad_view_guide'
  | 'starter_csv_download'
  | 'import_options_opened'
  | 'decode_target_changed'
  | 'server_warning_fallback'
  | 'fast_sync_toggled';
type UploadFrictionActionValue =
  'stall_tip_shown' | 'paused' | 'resumed' | 'local_fallback_clicked';
type UploadFrictionTransportValue = 'server_upload' | 'server_decode' | 'browser_worker';
type UploadPauseReasonValue = 'manual' | 'offline';
type UploadProgressBucketValue = '0_24' | '25_49' | '50_74' | '75_99' | 'unknown';
type ReportFormatValue = 'html' | 'markdown' | 'csv' | 'png' | 'print' | 'json';
type ShareLinkMethodValue = 'shared' | 'copied';
type ShareLinkModeValue = 'club' | 'tactics' | 'shortlist';
type ShareLinkConversionActionValue = 'open_hub' | 'try_sample_club';
type AnalystReasoningModeValue = 'deep_high' | 'max_xhigh' | 'fast_lite';
type DeepReasoningModeValue = 'deep_high' | 'max_xhigh';
type FastReasoningModeValue = 'fast_lite';
type AnalystAbortStageValue = 'initial' | 'retry' | 'fast_fallback';
type SampleClubExitReasonValue = 'manual' | 'real_import';
type AiBriefingTriggerValue = 'manual' | 'auto';
type DealStageValue =
  | 'Scouted'
  | 'Shortlisted'
  | 'Agent Enquiry'
  | 'Bid Submitted'
  | 'Contract Talks'
  | 'Agreed'
  | 'Rejected';
type InterestStatusValue =
  'Extremely Interested' | 'Very Interested' | 'Interested' | 'Unsure' | 'Dubious' | 'No Interest';
export type HubPanelValue = 'analyst' | 'league' | 'finances' | 'journey' | 'quality';
export type ClientErrorKindValue = 'chunk_load_error' | 'react_render_error' | 'runtime_error';
export type CrashBoundaryModeValue = 'inline' | 'overlay';
export type ClientRuntimeErrorSourceValue = 'window_error' | 'unhandled_rejection' | 'other';
export type CrashRecoveryActionValue =
  | 'reload_view'
  | 'copy_report'
  | 'exit_demo_reload'
  | 'reset_cache_armed'
  | 'reset_cache_cancelled'
  | 'reset_cache_confirmed'
  | 'close_overlay'
  | 'toggle_details';
export type InlineErrorBannerActionValue = 'retry' | 'dismiss' | 'toggle_details';
export type InlineErrorBannerSurfaceValue =
  'onboarding_import' | 'match_debrief' | 'journey_briefing' | 'other';
export type SquadListControlValue =
  | 'unit'
  | 'preset'
  | 'display_mode'
  | 'sort_key'
  | 'sort_dir'
  | 'search'
  | 'filters_drawer'
  | 'columns_drawer';
export type SquadListPresetValue =
  'overview' | 'durability' | 'stats' | 'physical' | 'attributes' | 'contracts';
export type SquadListUnitBucketValue =
  'first_team' | 'youth_reserves' | 'loaned_out' | 'all' | 'custom_unit';
export type SquadListDisplayModeValue = 'cards' | 'table';
export type SquadListSortCategoryValue = 'core' | 'stats' | 'physical' | 'contracts' | 'attributes';
export type SquadListFilterControlValue =
  | 'position'
  | 'status'
  | 'availability'
  | 'expiry_year'
  | 'numeric_range'
  | 'role_filter'
  | 'attribute_rule'
  | 'reset';
export type SquadListPositionGroupValue = 'ALL' | 'GK' | 'DEF' | 'MID' | 'FWD';
export type SquadListStatusFilterValue = 'ALL' | 'Starter' | 'Rotation' | 'Youth' | 'Surplus';
export type SquadListAvailabilityFilterValue = 'ALL' | 'AVAILABLE' | 'UNAVAILABLE' | 'EXPIRING';
export type SquadListColumnsActionValue = 'column_added' | 'column_removed' | 'preset_reset';
export type SquadScatterControlValue =
  | 'view_mode'
  | 'preset'
  | 'position'
  | 'x_axis'
  | 'y_axis'
  | 'swap_axes'
  | 'target_overlay'
  | 'benchmark'
  | 'point_selected'
  | 'profile_opened'
  | 'stepper'
  | 'reset';
export type SquadScatterViewModeValue = 'chart' | 'list';
export type SquadScatterPresetValue =
  'ageValue' | 'attackOutput' | 'transitionEngine' | 'valueEfficiency' | 'custom';
export type SquadScatterMetricGroupValue =
  'per90' | 'profile' | 'technical' | 'mental' | 'physical' | 'goalkeeping';
export type SquadScatterBenchmarkModeValue = 'squad' | 'starters';
export type SquadScatterTargetKindValue = 'squad' | 'target';
export type SquadPlannerControlValue = 'scope' | 'season';
export type SquadPlannerScopeValue = 'xi' | 'all';
export type SquadMedicalScopeValue = 'first_team' | 'full_pool';
export type SquadMedicalCardValue =
  | 'active_injuries'
  | 'active_suspensions'
  | 'injury_prone_starters'
  | 'low_condition'
  | 'low_sharpness';
export type PlayerChartKindValue =
  | 'attribute_radar'
  | 'role_pizza'
  | 'progression_sparkline'
  | 'percentile_pizza'
  | 'output_percentile_pizza';
export type PlayerChartInspectActionValue = 'pin' | 'unpin' | 'step' | 'baseline_switched';
export type PlayerChartSliceCategoryValue = 'physical' | 'technical' | 'mental' | 'goalkeeping';
export type OutputPizzaBaselineTelemetryValue = 'squad' | 'position_group';
export type OutputPizzaDomainTelemetryValue =
  'attacking' | 'possession' | 'pressing_defending' | 'goalkeeping';
export type LeagueTrajectoryChartModeValue = 'points' | 'position' | 'elo';
export type LeagueTrajectoryChartActionValue = 'mode_switched' | 'pin' | 'unpin' | 'step';
export type LeagueTrajectoryChartInputMethodValue = 'chart_click' | 'stepper' | 'button';
export type SeasonRecapChartKindValue =
  | 'goal_margins'
  | 'monthly_points'
  | 'rolling_ppg'
  | 'attack_defence_scatter'
  | 'manager_fingerprint';
export type SeasonRecapChartActionValue = 'select' | 'step' | 'pin' | 'unpin';
export type SeasonRecapChartInputMethodValue =
  'chart_click' | 'stepper' | 'axis_button' | 'keyboard';
export type ManagerFingerprintAxisTelemetryValue =
  | 'youth_recruitment'
  | 'signing_hit_rate'
  | 'squad_growth'
  | 'u21_minutes_share'
  | 'core_retention'
  | 'veteran_minutes_share';
export type EntityDetailModalKindValue = 'player' | 'staff' | 'scout_target';
export type DetailEntitySwitchKindValue = 'player' | 'staff';
export type DetailEntitySwitchMethodValue = 'previous' | 'next' | 'picker';
export type PlayerDetailRoleFitPhaseValue = 'in_possession' | 'out_of_possession';
export type PlayerDetailAttrFilterGroupValue = 'all' | 'primary' | 'mental' | 'physical';
export type PlayerDetailCompareModeValue = 'auto' | 'none' | 'teammate';
export type PlayerDetailQuickActionValue = 'find_similar' | 'track_toggle' | 'shortlist_add';
export type PlayerDetailQuickActionSurfaceValue = 'desktop_header' | 'mobile_strip';
export type JourneyDiffCtaSourceValue = 'toast' | 'hub_tab' | 'mobile_home_tile';
export type FullSyncCtaSourceValue =
  | 'finances_panel'
  | 'mobile_club_home'
  | 'baseline_strip'
  | 'match_prep'
  | 'market_scan'
  | 'staff_hire_targets'
  | 'career_job_market'
  | 'squad_stats_notice'
  | 'player_contract_tab'
  | 'club_governance'
  | 'league_report'
  | 'loan_watch'
  | 'match_log_archive'
  | 'season_recap'
  | 'play_vs_instructions'
  | 'squad_medical';
export type PlayVsInstructionsHandoffTargetValue = 'analyst' | 'knowledge_base';
export type PlayVsInstructionsHandoffStatusValue =
  'aligned' | 'drifting' | 'mismatch' | 'insufficient_sample' | 'fast_sync';
export type AnalystPromptSourceValue =
  | 'manual'
  | 'follow_up_chip'
  | 'journey_handoff'
  | 'league_report'
  | 'staff_audit'
  | 'mobile_home'
  | 'action_radar'
  | 'compare_tray'
  | 'squad_compare'
  | 'quick_compare'
  | 'other';
export type AnalystHandoffSurfaceValue =
  | 'next_match_briefing'
  | 'club_governance'
  | 'season_recap'
  | 'loan_strategy'
  | 'loan_watch'
  | 'job_market_overview'
  | 'job_market_vacancy'
  | 'shortlist_compare';
export type SquadAdviceFilterControlValue =
  'verdict' | 'sort_key' | 'sort_dir' | 'search' | 'reset' | 'expand';
export type SquadAdviceVerdictValue =
  | 'all'
  | 'protect_youth'
  | 'renew_now'
  | 'sell_list'
  | 'replace_before_selling'
  | 'let_expire'
  | 'loan_out'
  | 'hold';
export type SquadAdviceSortKeyValue = 'priority' | 'wage' | 'rating' | 'age' | 'expiry';
export type SquadAdviceActionValue =
  'open_player' | 'open_shortlist_upgrade' | 'compare_vs_starter';
export type ContractExpiryFilterControlValue =
  'kind' | 'sort_key' | 'sort_dir' | 'search' | 'reset' | 'expand';
export type ContractExpiryKindFilterValue = 'all' | 'player' | 'staff';
export type ContractExpirySortKeyValue = 'expiry' | 'wage' | 'name';
export type ContractExpiryActionValue = 'open_player' | 'find_similar';
export type ContractExpiryUrgencyValue = 'critical' | 'warning';
export type RelegatedRaidsActionValue =
  | 'inspect_target'
  | 'track_toggle'
  | 'toggle_club_expand'
  | 'open_journey_custom'
  | 'open_journey_empty'
  | 'sync_another_save';
export type ShortlistControlValue = 'sort_key' | 'sort_dir' | 'tier_chip' | 'search';
export type ShortlistListScopeValue = 'in_game' | 'market_scan' | 'custom';
export type ShortlistSortKeyValue =
  | 'upgrade'
  | 'role_fit'
  | 'avg_rating'
  | 'rating_vs_peers'
  | 'goals_per_90'
  | 'assists_per_90'
  | 'xg_delta'
  | 'key_passes_per_90'
  | 'tackles_int_per_90'
  | 'wage'
  | 'age'
  | 'name';
export type ShortlistTierFilterValue =
  | 'ALL'
  | 'ACTIONABLE'
  | 'PROVEN_PERFORMERS'
  | 'FREE_AGENT'
  | 'BOSMAN_6M'
  | 'EXPIRING_12M'
  | 'direct_xi_upgrade'
  | 'fills_gap_now'
  | 'cheaper_squad_upgrade'
  | 'future_succession'
  | 'monitor_budget_blocked'
  | 'below_squad_level'
  | 'LOAN'
  | 'PINNED';
export type ShortlistNearMissActionValue = 'inspect' | 'compare_vs_starter' | 'relax_filter';
export type ShortlistRelaxKindValue =
  | 'clear_pos'
  | 'clear_tier'
  | 'clear_search'
  | 'clear_range'
  | 'clear_ip_role'
  | 'clear_oop_role'
  | 'clear_preferred_foot'
  | 'clear_nationality'
  | 'clear_passport_filter'
  | 'clear_hide_foreign_u18'
  | 'clear_hide_agreed_transfers'
  | 'clear_has_release_clause'
  | 'clear_signing_realism'
  | 'clear_loan_realism'
  | 'clear_attribute_rule';
export type BulkSelectionSurfaceValue =
  'shortlist_in_game' | 'shortlist_custom' | 'squad_list' | 'other';
export type BulkSelectionActionValue =
  | 'add_to_shortlist'
  | 'create_shortlist_and_add'
  | 'pin'
  | 'unpin'
  | 'remove'
  | 'compare'
  | 'export_csv'
  | 'clear';
export type CommandPaletteDestinationOverrideValue = 'conquest_dex';
export type QueryLengthBucketValue = 'empty' | 'short' | 'medium' | 'long';
export type ModalDismissMethodValue = 'escape' | 'backdrop' | 'close_button' | 'browser_back';
export type MobileMoreItemGroupValue =
  'section' | 'tool' | 'diagnostics' | 'privacy' | 'destructive';
export type MobileMoreItemIdValue =
  | 'hub'
  | 'tactics'
  | 'matches'
  | 'squad'
  | 'transfers'
  | 'analyst'
  | 'league'
  | 'staff'
  | 'finances'
  | 'journey'
  | 'save_library'
  | 'knowledge_base'
  | 'share_export'
  | 'export_backup'
  | 'restore_backup'
  | 'apply_update'
  | 'check_update'
  | 'install_app'
  | 'storage_details'
  | 'usage_signals'
  | 'reset_access_token'
  | 'dev_data_save'
  | 'dev_calibration_lab'
  | 'dev_diagnostics_toggle'
  | 'clear_saved_data';
type JourneySnapshotSelectorValue = 'from' | 'to';
type JourneyTimelineMetricValue = 'avgAbility' | 'totalWagePw' | 'xgDiff' | 'leaguePosition';
type JourneyDiffTabValue =
  | 'summary'
  | 'sell_high'
  | 'relegated_raids'
  | 'risers'
  | 'fallers'
  | 'stats'
  | 'contracts'
  | 'arrivals'
  | 'departed';
type JourneyAnalystHandoffKindValue = 'journey_summary' | 'relegated_raid';
type ChronicleReorderDirectionValue = 'up' | 'down';
type LeagueReportScopeValue = 'firstTeam' | 'startingXI';
type LeagueReportSortKeyValue =
  | 'position'
  | 'clubName'
  | 'played'
  | 'won'
  | 'drawn'
  | 'lost'
  | 'goalsFor'
  | 'goalsAgainst'
  | 'goalDifference'
  | 'points'
  | 'ppg'
  | 'reputation'
  | 'squadValue'
  | 'weeklyWageBill'
  | 'avgAge';
type SortDirectionValue = 'asc' | 'desc';
type LeagueReportAnalystHandoffKindValue = 'benchmark' | 'rival' | 'bargain_market';
export type StaffDirectoryViewValue = 'directory' | 'matrix' | 'chart' | 'jobs' | 'targets';
export type StaffAuditSurfaceValue =
  'action_plan' | 'training_matrix' | 'org_chart' | 'directory_vacancies';
export type StaffAuditActionValue =
  'find_missing_role' | 'find_unit_upgrade' | 'open_job_market' | 'open_matrix';
type StaffDirectoryFilterValue = 'all' | 'coaching' | 'scouting' | 'medical' | 'board' | 'expiring';
type ContractDecisionTelemetryValue = 'renew' | 'sell' | 'release' | 'cleared';
type ContractTargetKindValue = 'player' | 'staff';
export type WorkspaceSubtabWorkspaceValue =
  'squad' | 'training' | 'tactics' | 'recruitment' | 'matches';
export type WorkspaceSubtabValue =
  | 'table'
  | 'analytics'
  | 'compare'
  | 'training'
  | 'progression'
  | 'medical'
  | 'team'
  | 'individual'
  | 'pitch'
  | 'prep'
  | 'setpieces'
  | 'decisions'
  | 'shortlist'
  | 'audit'
  | 'raids'
  | 'matches'
  | 'trends';
export type CommandPaletteCategoryValue =
  | 'navigation'
  | 'formation_preset'
  | 'squad_player'
  | 'staff'
  | 'scout_target'
  | 'recent'
  | 'settings';
export type CommandPaletteInputMethodValue = 'keyboard' | 'pointer';
type LeagueReportViewModeValue =
  | 'standings'
  | 'finances'
  | 'all'
  | 'projections'
  | 'charts'
  | 'bargain_markets'
  | 'player_leaders';
export type LeaguePlayerLeadersFilterControlValue =
  'scope' | 'position' | 'min_minutes' | 'metric' | 'reset';
export type LeaguePlayerLeadersScopeValue = 'everyone' | 'my_club' | 'external';
export type LeaguePlayerLeadersPositionValue = 'ALL' | 'GK' | 'DEF' | 'MID' | 'FWD';
export type LeaguePlayerLeadersMetricValue =
  | 'top_scorers'
  | 'goals_per_90'
  | 'assists_per_90'
  | 'finishing_vs_xg'
  | 'peer_adjusted_rating'
  | 'average_rating'
  | 'key_passes_per_90'
  | 'defensive_output';
export type LeaguePlayerLeadersDrilldownSurfaceValue = 'table_row' | 'summary_card';
export type LeaguePlayerLeadersDrilldownSourceValue = 'my_club' | 'external';
export type LeagueMatchEvidenceActionValue = 'opened' | 'switched' | 'filtered' | 'closed';
export type LeagueMatchEvidenceFilterValue =
  'all' | 'won' | 'drawn' | 'lost' | 'goalsFor' | 'goalsAgainst';
export type LeagueMatchEvidenceClubRoleValue = 'managed' | 'next_opponent' | 'other';
export type LeagueMatchEvidenceSourceValue =
  'stat_cell' | 'tray_pill' | 'close_button' | 'escape_key';
type MentoringMapActionValue = 'view_mode_changed' | 'group_filter_changed';
type MentoringMapViewModeValue = 'chart' | 'list';
type MentoringMapGroupScopeValue = 'all' | 'group';
type MentoringMarketActionValue = 'track_toggled' | 'analyst_handoff';
type ShortlistEligibilityFilterKindValue = 'passport' | 'foreign_u18' | 'future_contract';
type ShortlistPassportFilterValue = 'ALL' | 'DOMESTIC' | 'EU_EEA' | 'NON_EU' | 'NO_WORK_PERMIT';
export type ShortlistRealismFilterKindValue = 'signing' | 'loan';
export type ShortlistRealismFilterValue =
  | 'ALL'
  | 'LIKELY'
  | 'LIKELY_OR_POSSIBLE'
  | 'UNLIKELY'
  | 'REALISTIC'
  | 'REALISTIC_OR_STRETCH'
  | 'HIDE_UNAVAILABLE';
export type ShortlistRealismSurfaceValue = 'drawer' | 'toolbar';
export type LoanStrategyDrilldownSourceValue = 'header_cta' | 'position_card';
export type WindowPlanBudgetStatusValue = 'on_track' | 'tight' | 'over_budget';
export type WindowPlanExitToggleActionValue = 'include' | 'exclude';
export type WindowPlanExitToggleScopeValue = 'single' | 'all';
export type WindowPlanPositionBucketValue =
  'GK' | 'RB' | 'CB' | 'LB' | 'DM' | 'CM' | 'AM' | 'W' | 'ST';
export type TransferPlanMoveKindValue = 'sign' | 'sell' | 'release' | 'wage';
export type TransferPlanPositionGroupValue = 'GK' | 'DEF' | 'MID' | 'FWD';
export type SetPieceCategoryTelemetryValue =
  | 'attacking_corners'
  | 'defending_corners'
  | 'attacking_fk_direct'
  | 'attacking_fk_wide'
  | 'attacking_fk_indirect'
  | 'defending_fk_direct'
  | 'defending_fk_wide'
  | 'defending_fk_indirect'
  | 'attacking_throw_ins'
  | 'defending_throw_ins';
export type SetPieceFmfScopeValue = 'routine' | 'pack';
export type SetPieceFmfExportStageValue = 'load_module' | 'serialize_routine' | 'serialize_pack';
export type SetPieceFmfImportFailureReasonValue =
  | 'file_too_large'
  | 'module_load_failed'
  | 'unsupported_version'
  | 'unsupported_handler'
  | 'missing_details'
  | 'empty_payload'
  | 'zstd_corrupt'
  | 'magic_mismatch'
  | 'invalid_group'
  | 'truncated_or_corrupt'
  | 'unknown';
export type SetPieceAuditLoadModeValue = 'added' | 'replaced';
export type SetPieceRoutineFieldGroupValue =
  'name' | 'frequency' | 'swing' | 'strategy' | 'priority' | 'main_task' | 'backup_task';
export type SetPieceThrowInThirdValue = 'defensiveThird' | 'middleThird' | 'attackingThird';
export type SetPieceThrowInStyleValue = 'short' | 'mixed' | 'long';
export type RoleWeightEditorSourceValue = 'inspect_strip' | 'slot_editor';
export type RoleWeightPhaseValue = 'in' | 'out';
export type RoleWeightImportSourceValue = 'paste' | 'file';
export type RoleWeightImportFailureReasonValue = 'parse_error' | 'file_read_error';
export type RoleWeightResetScopeValue = 'role' | 'all_roles';
export type YouthIntakeRadarScopeValue = 'MANAGED_CLUB' | 'WORLDWIDE_U18';
export type YouthIntakeRadarTriggerValue =
  'scope_toggle' | 'wave_alert_cta' | 'legacy_fallback_back';
export type YouthIntakeRadarPositionValue = 'ALL' | 'GK' | 'DEF' | 'MID' | 'FWD';
export type SquadProgressionControlValue = 'baseline' | 'direction' | 'departed' | 'minor_shifts';
export type SquadProgressionDirectionValue = 'ALL' | 'RISERS' | 'FALLERS' | 'STALLED_U23';
export type SeasonRecapTabValue =
  | 'overview'
  | 'manager_card'
  | 'data_graphics'
  | 'turning_points'
  | 'best_xi'
  | 'squad_grades'
  | 'loaned_out'
  | 'player_spotlight';
export type SeasonRecapTabSourceValue = 'tablist' | 'side_card';
export type BestXiLabActionValue = 'formation_selected' | 'view_mode_changed';
export type BestXiViewModeTelemetryValue = 'pitch' | 'list';
export type SeasonRecapGradesControlValue = 'grade' | 'position' | 'sort' | 'reset';
export type SeasonRecapGradeFilterValue = 'ALL' | 'S' | 'A' | 'B' | 'C' | 'D-F';
export type SeasonRecapPositionFilterValue = 'ALL' | 'GK' | 'DEF' | 'MID' | 'FWD';
export type SeasonRecapSortKeyValue = 'score' | 'rating' | 'minutes' | 'ga';
export type SeasonRecapTurningPointsActionValue =
  'outcome_flipped' | 'outcome_reverted' | 'flips_reset';
export type ConquestDexControlValue = 'status_filter' | 'sort' | 'filter_reset' | 'ledger_expand';
export type ConquestDexStatusFilterValue = 'all' | 'beaten' | 'unbeaten' | 'away_conquered';
export type ConquestDexSortKeyValue =
  'opponent' | 'status' | 'homeAway' | 'played' | 'wdl' | 'goalDiff' | 'ppg';
export type ConquestDexFilterActionValue = 'apply' | 'clear';
export type ConquestDexFilterSourceValue =
  | 'table_row'
  | 'nemesis_spotlight'
  | 'active_filter_bar'
  | 'empty_state_badge'
  | 'empty_state_reset';
export type ConquestDexOpponentStatusValue = 'beaten' | 'unbeaten';
export type ActionRadarSurfaceValue = 'desktop_hub' | 'mobile_home';
export type ActionRadarTierValue = 'act_now' | 'soon' | 'fyi';
export type ActionRadarTierFilterValue = 'all' | 'act_now' | 'soon' | 'fyi';
export type ActionRadarDomainValue =
  'promises' | 'mentoring' | 'loans' | 'contracts' | 'finances' | 'shortlist' | 'squad_staff';
export type ActionRadarTargetTabValue =
  'sync' | 'tactics' | 'squad' | 'recruitment' | 'staff' | 'setpieces' | 'matches';
export type ActionRadarPanelControlValue = 'card_collapse' | 'show_all_rows';
export type TacticsBlueprintActionValue =
  'tactic_switched' | 'phase_switched' | 'role_confirmed' | 'audit_requested';
export type TacticsBlueprintPhaseValue = 'ip' | 'oop';
export type TacticsFitViewValue = 'ranker' | 'retraining';
export type TacticsPresetInstructionsActionValue =
  'mentality_changed' | 'instruction_toggled' | 'loaded_from_save' | 'copied_from_save';
export type TacticsPresetInstructionPhaseValue =
  'inPossession' | 'inTransition' | 'outOfPossession';
export type ScoutDossierTabValue = 'fit' | 'attributes' | 'compare';
export type SimilarReplacementsFilterValue = 'all' | 'budget_ready' | 'u26';
export type SimilarReplacementActionValue = 'open_profile' | 'compare';
export type AgentQuoteInterestValue = 'interested' | 'unsure' | 'not_interested';
export type AgentQuoteDealTypeValue = 'free' | 'loan_1yr' | 'permanent';
export type MentoringPlanEditActionValue =
  | 'enter_edit'
  | 'group_added'
  | 'group_deleted'
  | 'group_renamed'
  | 'player_reassigned'
  | 'member_role_toggled'
  | 'applied_toggled'
  | 'draft_discarded';
export type TrainingAuditFilterControlValue = 'unit' | 'flagged_only' | 'search' | 'reset';
export type TrainingAuditUnitFilterValue = 'all' | 'first' | 'u21';
export type SeasonRecapSpotlightActionValue =
  'scope_changed' | 'player_stepped' | 'player_picked' | 'profile_opened';
export type SeasonRecapSpotlightScopeValue = 'squad' | 'loaned_out';
export type SeasonRecapSpotlightInputMethodValue =
  'toggle' | 'empty_state' | 'button' | 'keyboard' | 'select';
export type ChronicleScopeValue = 'club' | 'all';
export type ChronicleSpellFilterActionValue = 'selected' | 'cleared';
export type ChronicleSpellFilterSourceValue = 'spell_card' | 'reset_button';
export type WageAuditTabValue = 'overpaid' | 'surplus' | 'best' | 'heavy';
export type WageAuditRoleBucketValue = 'Starter' | 'Depth' | 'Prospect' | 'Surplus' | 'Out on Loan';
export type WageAuditValueTierValue = 'bargain' | 'fair' | 'heavy';
export type FinanceScenarioStatusValue = 'Critical' | 'Warning' | 'Healthy';
export type MatchLogSavedTableActionValue = 'saved' | 'applied' | 'renamed' | 'deleted';
export type MatchLogManagerNoteActionValue = 'saved' | 'cleared';
export type MatchLogManagerNoteSurfaceValue = 'quick_note' | 'edit_form';
export type MatchLogManagerNoteLengthBucketValue = 'empty' | 'short' | 'medium' | 'long';
export type PlayerDetailTabValue = 'overview' | 'attributes' | 'positions' | 'metrics' | 'contract';
export type CompareSheetSurfaceValue =
  'compare_tray' | 'quick_compare_squad' | 'quick_compare_shortlist';
export type CompareViewSurfaceValue = 'compare_tray' | 'squad_compare';
export type CompareViewTabValue = 'h2h' | 'radar' | 'pizza' | 'bars' | 'charts' | 'attributes';
export type CompareThirdSlotActionValue = 'added' | 'removed';
export type CompareAnalystHandoffSurfaceValue =
  'compare_tray' | 'squad_compare' | 'quick_compare_squad' | 'quick_compare_shortlist';
export type KnowledgeBaseTabValue = 'mechanics' | 'roles' | 'playbook';
export type KnowledgeBaseTabSourceValue = 'tablist' | 'deep_link';
export type KnowledgeBaseFilterTabValue = 'mechanics' | 'roles';
export type KnowledgeBaseFilterControlValue =
  'category' | 'tier' | 'status' | 'phase' | 'position_group' | 'reset';
export type KnowledgeBaseCategoryFilterValue =
  | 'All'
  | 'Match Engine & Patch Notes'
  | 'Dual-Phase Tactics (IP/OOP)'
  | 'Tactical Effectiveness'
  | 'Attributes & Engine Metrics'
  | 'Training & Fatigue'
  | 'Set Pieces'
  | 'Recruitment, SCR & Contracts'
  | 'Squad Dynamics & Mentoring';
export type KnowledgeBaseTierFilterValue =
  'All' | 'developer-primary' | 'reproducible-test' | 'community-benchmark' | 'personal-heuristic';
export type KnowledgeBaseStatusFilterValue = 'active' | 'all' | 'deprecated';
export type KnowledgeBaseRolePhaseFilterValue = 'ALL' | 'IP' | 'OOP';
export type KnowledgeBaseRolePositionGroupFilterValue =
  | 'All'
  | 'Goalkeeper'
  | 'Centre-Back'
  | 'Full-Back / Wing-Back'
  | 'Defensive Midfielder'
  | 'Central Midfielder'
  | 'Wide Midfielder / Winger'
  | 'Attacking Midfielder'
  | 'Striker';
export type PersonalPlaybookSourceValue = 'template' | 'custom';
export type PersonalPlaybookEditorModeValue = 'template' | 'blank' | 'edit';
export type ShortlistMarketLensValue =
  'in_game' | 'expiring' | 'release_clauses' | 'surplus_pool' | 'custom';
export type ShortlistMarketLensSourceValue = 'switcher' | 'empty_state_cta';
export type StaffHireFilterControlValue =
  'availability' | 'role' | 'unit' | 'min_stars' | 'affinity' | 'reset';
export type StaffHireAvailabilityFilterValue = 'all' | 'free_agent' | 'expiring';
export type StaffHireRoleFilterValue =
  | 'all'
  | 'coaching'
  | 'set_piece_coach'
  | 'goalkeeping_coach'
  | 'fitness_coach'
  | 'scouting'
  | 'medical';
export type StaffHireUnitFilterValue =
  | 'all'
  | 'att_tac'
  | 'att_tech'
  | 'def_tac'
  | 'def_tech'
  | 'pos_tac'
  | 'pos_tech'
  | 'set_pieces'
  | 'goalkeeping'
  | 'fitness'
  | 'scouting'
  | 'analysis'
  | 'medical';
export type StaffHireMinStarsFilterValue = '0' | '2.5' | '3' | '3.5' | '4';
export type StaffHireAffinityFilterValue =
  | 'all'
  | 'coach'
  | 'assistant_manager'
  | 'set_piece_coach'
  | 'goalkeeping_coach'
  | 'fitness_coach'
  | 'scout'
  | 'chief_data_analyst'
  | 'physio'
  | 'sports_scientist'
  | 'head_of_youth_development'
  | 'loan_manager'
  | 'director_of_football'
  | 'technical_director'
  | 'manager';
export type JobMarketFilterControlValue = 'realism' | 'sort' | 'reset';
export type JobMarketFilterValue =
  'all' | 'step_up' | 'Step-Up' | 'Stretch' | 'Realistic' | 'Rebuilding';
export type JobMarketSortKeyValue =
  'reputation' | 'balance' | 'transferBudget' | 'squadStrength' | 'advertisedDate';
export type JobMarketRealismTierValue =
  'Step-Up' | 'Stretch' | 'Realistic' | 'Rebuilding' | 'unknown';
export type JobMarketSelectionSurfaceValue = 'mobile_card' | 'desktop_row';
export type FormationPresetShapeValue =
  | '4-3-3 DM Wide'
  | '4-2-3-1 DM AM Wide'
  | '4-4-2'
  | '3-4-2-1'
  | '3-5-2'
  | '3-4-3'
  | '4-4-2 Diamond Narrow';
export type MatchLogFilterControlValue = 'season' | 'competition' | 'venue' | 'formation' | 'reset';
export type MatchLogFilterSurfaceValue =
  'toolbar' | 'splits_panel' | 'empty_state_badge' | 'empty_state_reset' | 'xg_chart';
export type MatchLogDrawerValue = 'analytics' | 'run_in' | 'saved_tables' | 'conquest_dex';
export type MatchLogDrawerSurfaceValue = 'desktop_bar' | 'mobile_panel';
export type MatchXgMomentumControlValue =
  'view_mode' | 'point_selected' | 'stepper' | 'pagination' | 'season' | 'scope';
export type MatchXgMomentumPaginationActionValue = 'show_more' | 'show_all';
export type MatchLogSeasonScopeValue = 'all' | 'current' | 'historical';
export type MatchLogCompetitionFilterValue = 'all' | 'competitive' | 'league' | 'cup' | 'friendly';
export type MatchLogVenueFilterValue = 'all' | 'H' | 'A';
export type CalibrationLabTabValue = 'roles' | 'instructions' | 'diff' | 'governance';
export type CalibrationRuleKindValue =
  'role' | 'team_instruction' | 'player_instruction' | 'governance_offset' | 'style_code';
export type CalibrationRuleProvenanceValue = 'user_confirmed' | 'diff_calibrated';
export type CalibrationDiagnosticKindValue = 'patch_report' | 'agent_handoff';
export type CalibrationDictionaryImportOutcomeValue = 'merged' | 'invalid_json' | 'read_error';
export type CalibrationDictionaryMutationActionValue = 'reset' | 'rule_deleted';
export type CalibrationDictionaryRuleKindValue = 'role' | 'team_instruction' | 'governance_offset';
export type TransferDecisionQueueValue = 'expiring' | 'sell_high' | 'move_on' | 'loans' | 'gaps';
export type TransferDecisionActionQueueValue = 'sell_high' | 'move_on';
export type TransferDecisionActionValue =
  'filter_all' | 'filter_multi' | 'view_save_diff' | 'find_similar' | 'inspect_player';
export type PositionalDepthItemKindValue =
  | 'shortlist_target'
  | 'senior_primary'
  | 'ready_youth'
  | 'secondary_cover'
  | 'academy_prospect'
  | 'on_loan_in';
export type PositionalDepthNeedStatusValue =
  'need_signing' | 'promote_internal' | 'succession_gap' | 'overstocked' | 'covered';
export type RivalSquadFilterControlValue = 'position' | 'search' | 'reset';
export type RivalSquadPositionGroupValue = 'ALL' | 'GK' | 'DEF' | 'MID' | 'FWD';
export type RivalSquadActionValue = 'inspect_player' | 'track_toggle' | 'open_relegated_raids';
export type TacticsSandboxDiscardSourceValue = 'draft_bar' | 'exit_confirm';
export type TacticsCoverSheetActionValue =
  | 'swap_into_slot'
  | 'compare_squad_cover'
  | 'compare_shortlist_target'
  | 'select_player_card'
  | 'open_full_shortlist';
export type TacticsExportSurfaceValue = 'war_room_header' | 'pitch_builder';

export type AiFailureReason =
  | 'missing_api_key'
  | 'endpoint_not_found'
  | 'rate_limit'
  | 'timeout'
  | 'server_error'
  | 'network'
  | 'non_json'
  | 'http_error'
  | 'empty_response'
  | 'fallback_error'
  | 'unknown';

export const AI_FAILURE_REASONS = E(
  'missing_api_key|endpoint_not_found|rate_limit|timeout|server_error|network|non_json|http_error|empty_response|fallback_error|unknown',
) as readonly AiFailureReason[];

export type AnalyticsPropertyRule = 'b' | 'i' | 'v' | readonly string[];
export type AnalyticsEventSchema = Readonly<Record<string, AnalyticsPropertyRule>>;

const RULE_ENUM_SPEC = `D:first_visit|0d|1d|2_3d|4_7d|8_14d|15_30d|31d_plus
B:0|1|2_3|4_9|10_plus
Q:csv|html|htm|rtf|txt
R:deep_high|max_xhigh|fast_lite
G:manual|auto
PR:confirmed|restored|retried
U:not_fm_save|unsupported_game|corrupt_save|out_of_memory|memfs_limit|worker_init_failed|server_unauthorized|server_timeout|server_unreachable|unknown_error|offline_server_route|cancelled_by_user
W:missing_columns|no_player_rows|parse_error|storage_quota|unexpected_error
BF:file_read_error|empty_file|invalid_json|invalid_schema|storage_write_failed|runtime_load_failed
BE:download_failed|export_error|runtime_load_failed
RE:prepare|download|render|print
SL:payload_too_large|copy_failed|share_failed
ST:save_history|save_chronicle|save_library|role_weight_profiles|transfer_plan|shortlist_agent_quotes|club_dna_weights|mentoring_plan|saved_match_tables|personal_playbook
SO:put|delete|restore|reorder|clear
SLS:missing_cached_payload|hydrate_cached_save|load_runtime
TS:parse_error|file_read_error
D2:managed_squad|recruitment_shortlist
PO:accepted|dismissed|unavailable
M:MANUAL|FM_SAVE|BASELINE|CHAT
N:squad|staff|matches|finances|contracts|tactics|shortlist|season_recap|save_chronicle|player_card|calibration_dictionary|calibration_probe
X:html|markdown|csv|png|print|json
H:shared|copied
J:initial|retry|fast_fallback
Y:deep_high|max_xhigh
Z:fast_lite
E:manual|real_import
I:Scouted|Shortlisted|Agent Enquiry|Bid Submitted|Contract Talks|Agreed|Rejected
U2:Extremely Interested|Very Interested|Interested|Unsure|Dubious|No Interest
HP:analyst|league|finances|journey|quality
JD:toast|hub_tab|mobile_home_tile
FS:finances_panel|mobile_club_home|baseline_strip|match_prep|market_scan|staff_hire_targets|career_job_market|squad_stats_notice|player_contract_tab|club_governance|league_report|loan_watch|match_log_archive|season_recap|play_vs_instructions|squad_medical
PVHT:analyst|knowledge_base
PVHS:aligned|drifting|mismatch|insufficient_sample|fast_sync
PS:manual|follow_up_chip|journey_handoff|league_report|staff_audit|mobile_home|action_radar|compare_tray|squad_compare|quick_compare|other
JS:from|to
JM:avgAbility|totalWagePw|xgDiff|leaguePosition
JT:summary|sell_high|relegated_raids|risers|fallers|stats|contracts|arrivals|departed
JH:journey_summary|relegated_raid
CD:up|down
LS:firstTeam|startingXI
LK:position|clubName|played|won|drawn|lost|goalsFor|goalsAgainst|goalDifference|points|ppg|reputation|squadValue|weeklyWageBill|avgAge
SD:asc|desc
LH:benchmark|rival|bargain_market
SV:directory|matrix|chart|jobs|targets
SAS:action_plan|training_matrix|org_chart|directory_vacancies
SAA:find_missing_role|find_unit_upgrade|open_job_market|open_matrix
SF:all|coaching|scouting|medical|board|expiring
CE:renew|sell|release|cleared
CK:player|staff
WS:squad|training|tactics|recruitment|matches
WT:table|analytics|compare|training|progression|medical|team|individual|pitch|prep|setpieces|decisions|shortlist|audit|raids|matches|trends
CPC:navigation|formation_preset|squad_player|staff|scout_target|recent|settings
CPI:keyboard|pointer
LV:standings|finances|all|projections|charts|bargain_markets|player_leaders
LPLC:scope|position|min_minutes|metric|reset
LPLS:everyone|my_club|external
LPLM:top_scorers|goals_per_90|assists_per_90|finishing_vs_xg|peer_adjusted_rating|average_rating|key_passes_per_90|defensive_output
LPLU:table_row|summary_card
LPLD:my_club|external
MA:view_mode_changed|group_filter_changed
MV:chart|list
MG:all|group
MM:track_toggled|analyst_handoff
EF:passport|foreign_u18|future_contract
PF:ALL|DOMESTIC|EU_EEA|NON_EU|NO_WORK_PERMIT
RFK:signing|loan
RFV:ALL|LIKELY|LIKELY_OR_POSSIBLE|UNLIKELY|REALISTIC|REALISTIC_OR_STRETCH|HIDE_UNAVAILABLE
RFS:drawer|toolbar
LDS:header_cta|position_card
WPB:on_track|tight|over_budget
WPA:include|exclude
WPS:single|all
WPP:GK|RB|CB|LB|DM|CM|AM|W|ST
TPK:sign|sell|release|wage
TPG:GK|DEF|MID|FWD
SPC:attacking_corners|defending_corners|attacking_fk_direct|attacking_fk_wide|attacking_fk_indirect|defending_fk_direct|defending_fk_wide|defending_fk_indirect|attacking_throw_ins|defending_throw_ins
SPS:routine|pack
SPE:load_module|serialize_routine|serialize_pack
SPF:file_too_large|module_load_failed|unsupported_version|unsupported_handler|missing_details|empty_payload|zstd_corrupt|magic_mismatch|invalid_group|truncated_or_corrupt|unknown
SPM:added|replaced
SPG:name|frequency|swing|strategy|priority|main_task|backup_task
SPT:defensiveThird|middleThird|attackingThird
SPY:short|mixed|long
RWS:inspect_strip|slot_editor
RWP:in|out
RWI:paste|file
RWR:role|all_roles
YIS:MANAGED_CLUB|WORLDWIDE_U18
YIT:scope_toggle|wave_alert_cta|legacy_fallback_back
YIP:ALL|GK|DEF|MID|FWD
PGC:baseline|direction|departed|minor_shifts
PGD:ALL|RISERS|FALLERS|STALLED_U23
SRT:overview|manager_card|data_graphics|turning_points|best_xi|squad_grades|loaned_out|player_spotlight
SRS:tablist|side_card
BXA:formation_selected|view_mode_changed
BXV:pitch|list
SRC:grade|position|sort|reset
SRG:ALL|S|A|B|C|D-F
SRK:score|rating|minutes|ga
CDC:status_filter|sort|filter_reset|ledger_expand
CDF:all|beaten|unbeaten|away_conquered
CDK:opponent|status|homeAway|played|wdl|goalDiff|ppg
CDA:apply|clear
CDS:table_row|nemesis_spotlight|active_filter_bar|empty_state_badge|empty_state_reset
CDT:beaten|unbeaten
ARS:desktop_hub|mobile_home
ART:act_now|soon|fyi
ARF:all|act_now|soon|fyi
ARD:promises|mentoring|loans|contracts|finances|shortlist|squad_staff
ARB:sync|tactics|squad|recruitment|staff|setpieces|matches
ARC:card_collapse|show_all_rows
TBA:tactic_switched|phase_switched|role_confirmed|audit_requested
TBP:ip|oop
TFV:ranker|retraining
TPIA:mentality_changed|instruction_toggled|loaded_from_save|copied_from_save
TPIP:inPossession|inTransition|outOfPossession
SDT:fit|attributes|compare
SRF:all|budget_ready|u26
SRA:open_profile|compare
AQI:interested|unsure|not_interested
AQD:free|loan_1yr|permanent
MPE:enter_edit|group_added|group_deleted|group_renamed|player_reassigned|member_role_toggled|applied_toggled|draft_discarded
TAC:unit|flagged_only|search|reset
TAU:all|first|u21
SSA:scope_changed|player_stepped|player_picked|profile_opened
SSS:squad|loaned_out
SSI:toggle|empty_state|button|keyboard|select
CS:club|all
CFA:selected|cleared
CFS:spell_card|reset_button
WAT:overpaid|surplus|best|heavy
WAR:Starter|Depth|Prospect|Surplus|Out on Loan
WAV:bargain|fair|heavy
FSS:Critical|Warning|Healthy
MSTA:saved|applied|renamed|deleted
MNTA:saved|cleared
MNTS:quick_note|edit_form
MNTL:empty|short|medium|long
OHA:save_location_guide|squad_view_guide|starter_csv_download|import_options_opened|decode_target_changed|server_warning_fallback|fast_sync_toggled
UFA:stall_tip_shown|paused|resumed|local_fallback_clicked
UFT:server_upload|server_decode|browser_worker
UFP:manual|offline
UFB:0_24|25_49|50_74|75_99|unknown
PDT:overview|attributes|positions|metrics|contract
CSURF:compare_tray|quick_compare_squad|quick_compare_shortlist
CVSRF:compare_tray|squad_compare
CVTAB:h2h|radar|pizza|bars|charts|attributes
CTSA:added|removed
CHSRF:compare_tray|squad_compare|quick_compare_squad|quick_compare_shortlist
KBT:mechanics|roles|playbook
KBTS:tablist|deep_link
KBFT:mechanics|roles
KBFC:category|tier|status|phase|position_group|reset
KBC:All|Match Engine & Patch Notes|Dual-Phase Tactics (IP/OOP)|Tactical Effectiveness|Attributes & Engine Metrics|Training & Fatigue|Set Pieces|Recruitment, SCR & Contracts|Squad Dynamics & Mentoring
KBTF:All|developer-primary|reproducible-test|community-benchmark|personal-heuristic
KBSF:active|all|deprecated
KBRP:ALL|IP|OOP
KBRG:All|Goalkeeper|Centre-Back|Full-Back / Wing-Back|Defensive Midfielder|Central Midfielder|Wide Midfielder / Winger|Attacking Midfielder|Striker
PPBS:template|custom
PPEM:template|blank|edit
SML:in_game|expiring|release_clauses|surplus_pool|custom
SMLS:switcher|empty_state_cta
SHFC:availability|role|unit|min_stars|affinity|reset
SHA:all|free_agent|expiring
SHR:all|coaching|set_piece_coach|goalkeeping_coach|fitness_coach|scouting|medical
SHU:all|att_tac|att_tech|def_tac|def_tech|pos_tac|pos_tech|set_pieces|goalkeeping|fitness|scouting|analysis|medical
SHMS:0|2.5|3|3.5|4
SHAF:all|coach|assistant_manager|set_piece_coach|goalkeeping_coach|fitness_coach|scout|chief_data_analyst|physio|sports_scientist|head_of_youth_development|loan_manager|director_of_football|technical_director|manager
JMFC:realism|sort|reset
JMF:all|step_up|Step-Up|Stretch|Realistic|Rebuilding
JMS:reputation|balance|transferBudget|squadStrength|advertisedDate
JMRT:Step-Up|Stretch|Realistic|Rebuilding|unknown
JMV:mobile_card|desktop_row
FPS:4-3-3 DM Wide|4-2-3-1 DM AM Wide|4-4-2|3-4-2-1|3-5-2|3-4-3|4-4-2 Diamond Narrow
CEK:chunk_load_error|react_render_error|runtime_error
CBM:inline|overlay
CRS:window_error|unhandled_rejection|other
CRA:reload_view|copy_report|exit_demo_reload|reset_cache_armed|reset_cache_cancelled|reset_cache_confirmed|close_overlay|toggle_details
IEBA:retry|dismiss|toggle_details
IEBS:onboarding_import|match_debrief|journey_briefing|other
SLC:unit|preset|display_mode|sort_key|sort_dir|search|filters_drawer|columns_drawer
SLP:overview|durability|stats|physical|attributes|contracts
SLU:first_team|youth_reserves|loaned_out|all|custom_unit
SLD:cards|table
SLS2:core|stats|physical|contracts|attributes
SLFC:position|status|availability|expiry_year|numeric_range|role_filter|attribute_rule|reset
SLSF:ALL|Starter|Rotation|Youth|Surplus
SLAF:ALL|AVAILABLE|UNAVAILABLE|EXPIRING
SLCA:column_added|column_removed|preset_reset
SSC:view_mode|preset|position|x_axis|y_axis|swap_axes|target_overlay|benchmark|point_selected|profile_opened|stepper|reset
SSP:ageValue|attackOutput|transitionEngine|valueEfficiency|custom
SSMG:per90|profile|technical|mental|physical|goalkeeping
SSBM:squad|starters
SSTK:squad|target
SPNC:scope|season
SPNS:xi|all
PCK:attribute_radar|role_pizza|progression_sparkline|percentile_pizza|output_percentile_pizza
PCIA:pin|unpin|step|baseline_switched
PCSC:physical|technical|mental|goalkeeping
OPB:squad|position_group
OPD:attacking|possession|pressing_defending|goalkeeping
LTCM:points|position|elo
LTCA:mode_switched|pin|unpin|step
LTCI:chart_click|stepper|button
SRCK:goal_margins|monthly_points|rolling_ppg|attack_defence_scatter|manager_fingerprint
SRCA:select|step|pin|unpin
SRCI:chart_click|stepper|axis_button|keyboard
MFA:youth_recruitment|signing_hit_rate|squad_growth|u21_minutes_share|core_retention|veteran_minutes_share
EDMK:player|staff|scout_target
DESK:player|staff
DESM:previous|next|picker
PDRP:in_possession|out_of_possession
PDAF:all|primary|mental|physical
PDCM:auto|none|teammate
PDQA:find_similar|track_toggle|shortlist_add
PDQS:desktop_header|mobile_strip
MLFC:season|competition|venue|formation|reset
MLFS:toolbar|splits_panel|empty_state_badge|empty_state_reset|xg_chart
MLDR:analytics|run_in|saved_tables|conquest_dex
MLDS:desktop_bar|mobile_panel
MXGC:view_mode|point_selected|stepper|pagination|season|scope
MXGP:show_more|show_all
MLSS:all|current|historical
MLCF:all|competitive|league|cup|friendly
MLVF:all|H|A
CLT:roles|instructions|diff|governance
CRK:role|team_instruction|player_instruction|governance_offset|style_code
CRP:user_confirmed|diff_calibrated
CLDK:patch_report|agent_handoff
CLDO:merged|invalid_json|read_error
CLMA:reset|rule_deleted
CLRK:role|team_instruction|governance_offset
AHS:next_match_briefing|club_governance|season_recap|loan_strategy|loan_watch|job_market_overview|job_market_vacancy|shortlist_compare
SMS:first_team|full_pool
SMC:active_injuries|active_suspensions|injury_prone_starters|low_condition|low_sharpness
SRTPA:outcome_flipped|outcome_reverted|flips_reset
LMEA:opened|switched|filtered|closed
LMEF:all|won|drawn|lost|goalsFor|goalsAgainst
LMER:managed|next_opponent|other
LMES:stat_cell|tray_pill|close_button|escape_key
TDQ:expiring|sell_high|move_on|loans|gaps
TDAQ:sell_high|move_on
TDA:filter_all|filter_multi|view_save_diff|find_similar|inspect_player
PDIK:shortlist_target|senior_primary|ready_youth|secondary_cover|academy_prospect|on_loan_in
PDNS:need_signing|promote_internal|succession_gap|overstocked|covered
RSFC:position|search|reset
RSA:inspect_player|track_toggle|open_relegated_raids
TSDS:draft_bar|exit_confirm
TCSA:swap_into_slot|compare_squad_cover|compare_shortlist_target|select_player_card|open_full_shortlist
TES:war_room_header|pitch_builder
SAFC:verdict|sort_key|sort_dir|search|reset|expand
SAV:all|protect_youth|renew_now|sell_list|replace_before_selling|let_expire|loan_out|hold
SASK:priority|wage|rating|age|expiry
SAA2:open_player|open_shortlist_upgrade|compare_vs_starter
CEFC:kind|sort_key|sort_dir|search|reset|expand
CEKF:all|player|staff
CESK:expiry|wage|name
CEAC:open_player|find_similar
CEUR:critical|warning
RRAC:inspect_target|track_toggle|toggle_club_expand|open_journey_custom|open_journey_empty|sync_another_save
SHLC:sort_key|sort_dir|tier_chip|search
SHLS:in_game|market_scan|custom
SHSK:upgrade|role_fit|avg_rating|rating_vs_peers|goals_per_90|assists_per_90|xg_delta|key_passes_per_90|tackles_int_per_90|wage|age|name
SHTF:ALL|ACTIONABLE|PROVEN_PERFORMERS|FREE_AGENT|BOSMAN_6M|EXPIRING_12M|direct_xi_upgrade|fills_gap_now|cheaper_squad_upgrade|future_succession|monitor_budget_blocked|below_squad_level|LOAN|PINNED
SNMA:inspect|compare_vs_starter|relax_filter
SNMR:clear_pos|clear_tier|clear_search|clear_range|clear_ip_role|clear_oop_role|clear_preferred_foot|clear_nationality|clear_passport_filter|clear_hide_foreign_u18|clear_hide_agreed_transfers|clear_has_release_clause|clear_signing_realism|clear_loan_realism|clear_attribute_rule
BSS:shortlist_in_game|shortlist_custom|squad_list|other
BSA:add_to_shortlist|create_shortlist_and_add|pin|unpin|remove|compare|export_csv|clear
CPDO:conquest_dex
QLB:empty|short|medium|long
MDM:escape|backdrop|close_button|browser_back
MMG:section|tool|diagnostics|privacy|destructive
MMI:hub|tactics|matches|squad|transfers|analyst|league|staff|finances|journey|save_library|knowledge_base|share_export|export_backup|restore_backup|apply_update|check_update|install_app|storage_details|usage_signals|reset_access_token|dev_data_save|dev_calibration_lab|dev_diagnostics_toggle|clear_saved_data`;

const RULE_ENUMS: Record<string, readonly string[]> = {
  S: USAGE_SECTIONS,
  F: USAGE_FEATURES,
  T: USAGE_TRANSPORTS,
  A: AI_FAILURE_REASONS,
  ...Object.fromEntries(
    Object.entries(ACTIVATION_ENUM_SPECS).map(([code, list]) => [code, E(list)]),
  ),
  ...Object.fromEntries(
    RULE_ENUM_SPEC.split('\n').map((line) => {
      const idx = line.indexOf(':');
      return [line.slice(0, idx), E(line.slice(idx + 1))];
    }),
  ),
};

const CATALOG_SPEC = `section_viewed:section=S
feature_opened:feature=F,transport=T
onboarding_viewed:surface=O,viewport_class=V,decode_target=L
import_started:entry_point=P,file_kind=K,is_retry=b
import_file_rejected:file_kind=RK,entry_point=P
session_started:is_returning_user=b,has_existing_save=b,days_since_last_visit_bucket=D,days_since_first_visit_bucket=D,save_sync_count_bucket=B,is_pwa_standalone=b
fm_save_imported:transport=T,warning_count=i,is_repeat_sync=b,is_cache_hit=b,from_demo=b
fm_save_import_failed:transport=T,reason=U
partial_recovery_previewed:
partial_recovery_resolved:outcome=PR
full_sync_cta_clicked:source=FS
squad_view_imported:file_format=Q,player_count=i,attribute_coverage_count=i,has_wages=b,is_repeat_sync=b,from_demo=b,destination=D2
squad_view_import_failed:file_format=Q,failure_reason=W
all_data_cleared:
campaign_backup_exported:
campaign_backup_export_failed:reason=BE
campaign_backup_restored:player_count=i
campaign_backup_restore_failed:reason=BF
match_logged:source=M
report_exported:report_kind=N,format=X,chronicle_scope=CS
report_export_failed:report_kind=N,format=X,stage=RE,chronicle_scope=CS
club_summary_link_shared:method=H,mode=C
share_link_failed:mode=C,reason=SL
share_link_converted:mode=C,action=SA
storage_write_failed:store=ST,operation=SO
save_library_opened:entry_count=i
save_library_load_failed:
save_library_switched:
save_library_switch_failed:stage=SLS
save_library_deleted:
training_schedule_imported:day_count=i
training_schedule_import_failed:reason=TS
hub_panel_viewed:panel=HP
workspace_subtab_viewed:workspace=WS,subtab=WT
command_palette_item_selected:category=CPC,input_method=CPI,used_search=b,result_index=i,destination_override=CPDO
command_palette_dismissed:dismiss_method=MDM,used_search=b,query_length_bucket=QLB,had_zero_results=b
command_palette_zero_results:query_length_bucket=QLB,has_loaded_save=b
mobile_more_item_selected:item_group=MMG,item_id=MMI,is_active_section=b
mobile_more_dismissed:dismiss_method=MDM,had_interaction=b
journey_diff_cta_shown:source=JD
journey_diff_cta_clicked:source=JD
journey_snapshot_pair_changed:selector=JS,snapshot_count=i
journey_timeline_metric_changed:metric=JM
journey_diff_tab_changed:tab=JT
journey_analyst_handoff:kind=JH
journey_reopened_targets_shown:reopened_count=i,signed_count=i
journey_snapshot_deleted:remaining_count=i
journey_snapshots_cleared:cleared_count=i
chronicle_chapter_created:chapter_count=i
chronicle_chapter_saved:has_notes=b,has_date_range=b
chronicle_chapter_deleted:remaining_count=i
chronicle_chapter_restored:chapter_count=i
chronicle_chapter_reordered:direction=CD,chapter_count=i
chronicle_scope_changed:scope=CS,spell_count=i
chronicle_spell_filter_changed:action=CFA,source=CFS,is_current_club=b,spell_count=i
league_report_scope_changed:scope=LS
league_report_view_changed:view_mode=LV
league_player_leaders_filtered:control=LPLC,scope=LPLS,position=YIP,min_minutes=i,metric=LPLM,result_count=i
league_player_leaders_drilldown:surface=LPLU,source=LPLD,metric=LPLM
league_rival_drawer_opened:is_next_opponent=b
league_report_table_sorted:sort_key=LK,direction=SD
league_report_analyst_handoff:kind=LH
league_match_evidence_interacted:action=LMEA,filter=LMEF,club_role=LMER,source=LMES
mentoring_map_interacted:action=MA,view_mode=MV,group_scope=MG
mentoring_market_action:action=MM,tracked=b
captaincy_audit_analyst_handoff:has_concerns=b,candidate_count=i
staff_view_changed:view=SV
staff_filter_changed:filter=SF
staff_analyst_handoff:view=SV
staff_audit_action_clicked:surface=SAS,action=SAA,target_view=SV
contract_decision_saved:decision=CE,target_kind=CK
contract_plan_cleared:cleared_count=i
analyst_prompt_submitted:reasoning_mode=R,image_count=i,fm_file_count=i,is_fm_save_import=b,is_journey_comparison=b,is_retry=b,prompt_source=PS
analyst_response_received:reasoning_mode=R,player_updates_applied=i,is_match_result=b,duration_ms=i,fallback_used=b
analyst_request_aborted:reasoning_mode=R,stage=J
analyst_mode_downgraded:from_mode=Y,to_mode=Z,reason=A,http_status=i,succeeded=b
analyst_offline_fallback:reasoning_mode=R,reason=A,http_status=i,after_fast_retry=b
analyst_request_failed:reasoning_mode=R,reason=A,http_status=i,after_fast_retry=b
ai_match_debrief_requested:has_tactic_summary=b
ai_match_debrief_completed:flaw_count=i,recommendation_count=i,citation_count=i
ai_match_debrief_incomplete:
ai_match_debrief_failed:reason=A,http_status=i
ai_journey_briefing_requested:trigger=G,force_refresh=b
ai_journey_briefing_completed:trigger=G,citation_count=i,action_count=i
ai_journey_briefing_failed:trigger=G,reason=A,http_status=i
sample_club_load_started:
sample_club_loaded:player_count=i
sample_club_load_failed:
sample_club_exited:reason=E
tactics_slot_updated:has_player_change=b,has_role_change=b
tactics_slots_swapped:
tactics_best_xi_previewed:
tactics_best_xi_applied:filled_slot_count=i
tactics_slots_reset:cleared_slot_count=i
tactics_ball_sim_toggled:enabled=b
tactics_zone_grid_toggled:enabled=b
tactics_blueprint_toggled:expanded=b,has_last_match=b,saved_tactic_count=i
tactics_blueprint_action:action=TBA,phase=TBP
tactics_blueprint_overrides_reset:cleared_count=i
tactics_companion_mode_toggled:enabled=b
tactics_companion_wake_lock_toggled:enabled=b,supported=b
tactics_companion_checklist_toggled:checked=b,checked_count=i
tactics_companion_checklist_reset:cleared_count=i
tactics_fit_drawer_toggled:expanded=b
tactics_fit_view_changed:view=TFV,candidate_count=i
tactics_fit_shape_applied:rank=i,is_top_ranked=b,sharpness_filter_active=b
tactics_preset_instructions_updated:action=TPIA,phase=TPIP,active_instruction_count=i
tactics_preset_instructions_reset:
play_vs_instructions_handoff:target=PVHT,status=PVHS,check_count=i
role_weight_editor_opened:source=RWS,has_custom_weights=b
role_weight_profile_selected:is_default=b,profile_count=i
role_weight_profile_created:profile_count=i
role_weight_profile_saved:phase=RWP,modified_attribute_count=i,auto_created_profile=b
role_weight_profile_reset:scope=RWR,phase=RWP
role_weight_profile_deleted:remaining_count=i
role_weight_profile_exported:is_default=b,role_count=i
role_weight_profile_export_failed:
role_weight_profile_imported:source=RWI,role_count=i
role_weight_profile_import_failed:source=RWI,reason=TS
set_piece_fmf_exported:scope=SPS,category=SPC,routine_count=i
set_piece_fmf_export_failed:scope=SPS,stage=SPE
set_piece_fmf_imported:scope=SPS,routine_count=i,matched_slot_count=i,total_slot_count=i,entry_error_count=i
set_piece_fmf_import_failed:reason=SPF
set_piece_audit_routine_switched:category=SPC
set_piece_audit_loaded:category=SPC,mode=SPM,from_pack=b
set_piece_variant_cloned:category=SPC,variant_count=i
set_piece_variant_deleted:category=SPC,variant_count=i
set_piece_category_reset:category=SPC
set_piece_routine_edited:category=SPC,field_group=SPG
set_piece_throw_in_style_changed:third=SPT,style=SPY
recruitment_case_created:stage=I,interest=U2
recruitment_case_updated:updated_stage=b,updated_interest=b,updated_notes=b
recruitment_case_deleted:
recruitment_shortlist_created:initial_player_count=i
recruitment_shortlist_deleted:player_count=i
recruitment_target_toggled:tracked=b,total_tracked_count=i
recruitment_targets_bulk_toggled:tracked=b,changed_count=i,total_tracked_count=i
shortlist_eligibility_filter_changed:filter_kind=EF,passport_filter=PF,hide_foreign_u18=b,hide_future_contract=b
shortlist_realism_filter_changed:filter_kind=RFK,filter_value=RFV,surface=RFS
loan_strategy_drilldown_clicked:source=LDS,has_position_filter=b
window_transfer_plan_auto_built:filled_slot_count=i,total_slot_count=i,budget_status=WPB,had_overrides=b
window_transfer_plan_alternative_picked:position_bucket=WPP,budget_status=WPB
window_transfer_plan_exits_toggled:enabled=b,suggested_exit_count=i,included_exit_count=i,action=WPA,scope=WPS,budget_status=WPB
window_transfer_plan_exported:move_count=i,filled_slot_count=i,included_exit_count=i,budget_status=WPB,is_demo_mode=b
window_transfer_plan_finances_opened:move_count=i,budget_status=WPB,is_demo_mode=b
wage_audit_tab_changed:tab=WAT
wage_audit_player_selected:tab=WAT,role_bucket=WAR,value_tier=WAV,is_overpaid=b
finance_scenario_projected:has_wage_delta=b,has_sponsorship_delta=b,has_fee_out=b,has_fee_in=b,active_input_count=i,status_after=FSS
finance_scenario_reset:active_input_count=i
transfer_plan_move_added:kind=TPK,position_group=TPG,total_move_count=i
transfer_plan_move_removed:kind=TPK,remaining_move_count=i
transfer_plan_cleared:cleared_count=i
compare_tray_player_added:tray_count=i
compare_tray_player_removed:tray_count=i
compare_tray_full_rejected:tray_count=i
compare_tray_cleared:cleared_count=i
pwa_install_prompt_available:
pwa_install_prompt_outcome:outcome=PO
pwa_app_installed:
pwa_install_banner_dismissed:
youth_intake_radar_scope_changed:scope=YIS,trigger=YIT,worldwide_available=b,prospect_count=i
youth_intake_radar_filtered:scope=YIS,position=YIP,result_count=i
squad_progression_controls_changed:control=PGC,direction=PGD,enabled=b,snapshot_count=i
squad_progression_snapshots_cleared:cleared_count=i
season_recap_tab_changed:tab=SRT,source=SRS
best_xi_lab_interacted:action=BXA,view_mode=BXV,is_optimal=b,is_active_tactic=b
season_recap_grades_filtered:control=SRC,grade_filter=SRG,position_filter=YIP,sort_key=SRK
season_recap_spotlight_interacted:action=SSA,scope=SSS,input_method=SSI
season_recap_turning_points_interacted:action=SRTPA,active_flip_count=i,match_rank=i,zone_changed=b
match_log_saved_table_action:action=MSTA,saved_count=i,has_opponent_filter=b,has_formation_filter=b
match_log_manager_note_updated:action=MNTA,surface=MNTS,had_existing_note=b,note_length_bucket=MNTL
match_log_match_edited:edited_result_or_score=b,edited_stats=b,edited_formation=b,edited_manager_note=b
match_log_match_deleted:remaining_count=i
match_log_match_restored:match_count=i
match_log_debrief_toggled:expanded=b,has_ai_debrief=b
match_log_filtered:control=MLFC,surface=MLFS,season_scope=MLSS,competition=MLCF,venue=MLVF,has_formation_filter=b,result_count=i
match_log_drawer_toggled:drawer=MLDR,surface=MLDS,expanded=b,item_count=i
match_xg_momentum_interacted:control=MXGC,view_mode=MV,season_scope=MLSS,competition=MLCF,pagination_action=MXGP,match_count=i
conquest_dex_controls_changed:control=CDC,status_filter=CDF,sort_key=CDK,direction=SD,expanded=b,visible_count=i
conquest_dex_opponent_filter_changed:action=CDA,source=CDS,is_nemesis=b,opponent_status=CDT,visible_count=i
action_radar_alert_clicked:surface=ARS,tier=ART,domain=ARD,target_tab=ARB
action_radar_analyst_handoff:surface=ARS,tier=ART,domain=ARD
action_radar_alert_dismissed:surface=ARS,tier=ART,domain=ARD,remaining_count=i
action_radar_dismissed_restored:surface=ARS,restored_count=i
action_radar_filtered:tier_filter=ARF,result_count=i
action_radar_panel_toggled:surface=ARS,control=ARC,expanded=b
scout_dossier_tab_changed:tab=SDT
scout_dossier_analyst_handoff:has_verified_quote=b
similar_replacements_filtered:filter=SRF,result_count=i
similar_replacement_action:action=SRA,is_budget_ready=b
agent_quote_saved:interest=AQI,deal_type=AQD,has_dismiss_reason=b,has_notes=b,is_update=b
agent_quote_cleared:
club_dna_weights_updated:is_default=b
mentoring_plan_saved:group_count=i,applied_count=i,cleared_to_auto=b
mentoring_plan_reset:had_saved_plan=b,group_count=i
mentoring_plan_copied:succeeded=b,group_count=i
mentoring_plan_analyst_handoff:group_count=i,has_custom_plan=b
mentoring_plan_edited:action=MPE,group_count=i
training_audit_filtered:control=TAC,unit=TAU,flagged_only=b,has_search=b,result_count=i
onboarding_help_interacted:action=OHA,surface=O,viewport_class=V,decode_target=L,enabled=b
upload_friction_event:action=UFA,device_class=V,transport=UFT,pause_reason=UFP,progress_bucket=UFB
player_detail_tab_changed:tab=PDT
recruitment_shortlist_players_added:added_count=i,shortlist_size_after=i,is_bulk=b
recruitment_shortlist_players_removed:removed_count=i,shortlist_size_after=i,is_bulk=b
compare_sheet_opened:surface=CSURF,player_count=i
compare_view_tab_changed:surface=CVSRF,tab=CVTAB
compare_third_slot_changed:action=CTSA,has_compare_tray=b
compare_analyst_handoff:surface=CHSRF,player_count=i
knowledge_base_tab_changed:tab=KBT,source=KBTS
knowledge_base_filtered:tab=KBFT,control=KBFC,category=KBC,tier=KBTF,status=KBSF,phase=KBRP,position_group=KBRG,has_search=b,result_count=i
knowledge_base_replacement_jumped:category=KBC
personal_playbook_activated:source=PPBS,custom_count=i
personal_playbook_editor_opened:mode=PPEM,custom_count=i
personal_playbook_saved:is_update=b,rule_count=i,custom_count=i
personal_playbook_deleted:remaining_count=i,was_active=b
shortlist_market_lens_changed:lens=SML,source=SMLS,result_count=i
staff_hire_targets_filtered:control=SHFC,availability=SHA,role_filter=SHR,unit_filter=SHU,min_stars=SHMS,affinity=SHAF,has_search=b,result_count=i
job_market_filtered:control=JMFC,filter=JMF,sort_by=JMS,has_search=b,result_count=i
job_market_vacancy_selected:realism_tier=JMRT,surface=JMV,is_step_up=b
tactics_formation_preset_changed:shape=FPS,has_saved_slots=b
client_crash_boundary_hit:error_kind=CEK,boundary_mode=CBM,section=S
client_runtime_error_captured:error_kind=CEK,source=CRS,section=S
client_crash_recovery_action:action=CRA,boundary_mode=CBM,is_demo_mode=b,copy_succeeded=b,section=S
inline_error_banner_action:action=IEBA,surface=IEBS,has_technical_details=b,expanded=b,section=S
squad_list_controls_changed:control=SLC,preset=SLP,unit_bucket=SLU,display_mode=SLD,sort_category=SLS2,direction=SD,has_search=b,active_filter_count=i,result_count=i,expanded=b
squad_list_filtered:control=SLFC,position_group=YIP,status_filter=SLSF,availability=SLAF,has_expiry_year=b,has_numeric_range=b,has_role_filter=b,attribute_rule_count=i,active_filter_count=i,result_count=i
squad_list_columns_changed:action=SLCA,preset=SLP,column_count=i,is_custom=b
squad_scatter_interacted:control=SSC,view_mode=MV,preset=SSP,position_group=YIP,x_group=SSMG,y_group=SSMG,benchmark_mode=SSBM,overlay_enabled=b,target_kind=SSTK,result_count=i
squad_planner_interacted:control=SPNC,scope=SPNS,season_offset=i,slot_count=i
player_chart_inspected:chart_kind=PCK,action=PCIA,slice_category=PCSC,has_compare=b,baseline=OPB,output_domain=OPD
league_trajectory_chart_interacted:mode=LTCM,action=LTCA,input_method=LTCI
season_recap_chart_interacted:chart_kind=SRCK,action=SRCA,input_method=SRCI,axis_id=MFA
entity_detail_modal_opened:entity_kind=EDMK,viewport_class=V,has_switcher=b,is_managed_club=b,has_shortlist_upgrades=b,has_verified_quote=b,is_tracked=b
detail_entity_switched:entity_kind=DESK,method=DESM,has_search=b,compact=b
player_detail_role_fit_changed:phase=PDRP,is_assigned_default=b,has_custom_weight=b
player_detail_attr_filter_changed:group=PDAF,is_goalkeeper=b
player_detail_compare_changed:mode=PDCM,candidate_count=i
player_detail_shortlist_upgrade_opened:upgrade_count=i,has_multiple_upgrades=b
player_detail_quick_action_clicked:action=PDQA,surface=PDQS,is_managed_club=b
calibration_tab_viewed:tab=CLT,has_decoded_save=b
calibration_rule_bound:kind=CRK,provenance=CRP
calibration_comparison_save_loaded:tactic_count=i,has_forensics=b
calibration_diagnostic_copied:kind=CLDK,succeeded=b
calibration_dictionary_imported:outcome=CLDO,new_rule_count=i,conflict_count=i,overwrite_conflicts=b
calibration_dictionary_mutated:action=CLMA,rule_kind=CLRK,remaining_count=i
analyst_handoff_clicked:surface=AHS
squad_medical_scope_changed:scope=SMS,is_partial_save=b
squad_medical_player_selected:card=SMC,scope=SMS
transfer_decision_queue_toggled:queue=TDQ,expanded=b,item_count=i
transfer_decision_action_clicked:queue=TDAQ,action=TDA,has_multi_save_history=b,visible_count=i
positional_depth_item_clicked:item_kind=PDIK,need_status=PDNS,is_actionable=b
rival_squad_filtered:control=RSFC,position_group=YIP,has_search=b,result_count=i
rival_squad_action_clicked:action=RSA,is_next_opponent=b,tracked=b,relegated_clubs_count=i
tactics_sandbox_toggled:enabled=b,draft_edit_count=i
tactics_sandbox_draft_committed:edit_count=i
tactics_sandbox_draft_discarded:source=TSDS,edit_count=i
tactics_preset_renamed:preset_count=i,is_sandbox_mode=b
tactics_preset_duplicated:preset_count=i,is_sandbox_mode=b
tactics_cover_sheet_opened:has_starter=b,cover_candidate_count=i,is_read_only=b
tactics_cover_sheet_action:action=TCSA,is_natural_position=b,shortlist_candidate_count=i
tactics_export_opened:surface=TES
squad_advice_filtered:control=SAFC,verdict=SAV,sort_key=SASK,direction=SD,has_search=b,result_count=i
squad_advice_action_clicked:action=SAA2,verdict=SAV,has_shortlist_upgrade=b
contract_expiry_filtered:control=CEFC,kind_filter=CEKF,sort_key=CESK,direction=SD,has_search=b,expanded=b,result_count=i
contract_expiry_action_clicked:action=CEAC,urgency=CEUR
relegated_raids_action_clicked:action=RRAC,tracked=b,expanded=b,target_count=i
shortlist_controls_changed:control=SHLC,list_scope=SHLS,sort_key=SHSK,direction=SD,tier_filter=SHTF,has_search=b
shortlist_near_miss_action:action=SNMA,relax_kind=SNMR
bulk_selection_action:surface=BSS,action=BSA,selected_count=i`;

export type AnalyticsEventProperties = {
  section_viewed: { section: UsageSection; app_version?: string };
  feature_opened: { feature: UsageFeature; transport?: UsageTransport; app_version?: string };
  onboarding_viewed: {
    surface: OnboardingSurfaceValue;
    viewport_class: ViewportClassValue;
    decode_target?: DecodeTargetValue;
  };
  import_started: {
    entry_point: ImportEntryPointValue;
    file_kind: ImportFileKindValue;
    is_retry: boolean;
  };
  import_file_rejected: {
    file_kind: RejectedImportFileKindValue;
    entry_point: ImportEntryPointValue;
  };
  session_started: {
    is_returning_user: boolean;
    has_existing_save: boolean;
    days_since_last_visit_bucket: DaysSinceVisitBucketValue;
    days_since_first_visit_bucket: DaysSinceVisitBucketValue;
    save_sync_count_bucket: SaveSyncCountBucketValue;
    is_pwa_standalone?: boolean;
  };
  fm_save_imported: {
    transport: UsageTransport;
    warning_count?: number;
    is_repeat_sync?: boolean;
    is_cache_hit?: boolean;
    from_demo?: boolean;
  };
  fm_save_import_failed: {
    transport: UsageTransport;
    reason?: FmSaveFailureReasonValue;
  };
  partial_recovery_previewed: Record<string, never>;
  partial_recovery_resolved: {
    outcome: PartialRecoveryOutcomeValue;
  };
  full_sync_cta_clicked: {
    source: FullSyncCtaSourceValue;
  };
  squad_view_imported: {
    file_format: SquadViewFormatValue;
    player_count: number;
    attribute_coverage_count: number;
    has_wages: boolean;
    is_repeat_sync?: boolean;
    from_demo?: boolean;
    destination?: SquadViewDestinationValue;
  };
  squad_view_import_failed: {
    file_format: SquadViewFormatValue;
    failure_reason: SquadViewFailureReasonValue;
  };
  all_data_cleared: Record<string, never>;
  campaign_backup_exported: Record<string, never>;
  campaign_backup_export_failed: { reason?: BackupExportFailureReasonValue };
  campaign_backup_restored: { player_count: number };
  campaign_backup_restore_failed: { reason?: BackupImportFailureReasonValue };
  match_logged: { source: MatchSourceValue };
  report_exported: {
    report_kind: ReportKindValue;
    format: ReportFormatValue;
    chronicle_scope?: ChronicleScopeValue;
  };
  report_export_failed: {
    report_kind: ReportKindValue;
    format: ReportFormatValue;
    stage?: ReportExportFailureStageValue;
    chronicle_scope?: ChronicleScopeValue;
  };
  club_summary_link_shared: { method: ShareLinkMethodValue; mode: ShareLinkModeValue };
  share_link_failed: { mode: ShareLinkModeValue; reason: ShareLinkFailureReasonValue };
  share_link_converted: { mode: ShareLinkModeValue; action: ShareLinkConversionActionValue };
  storage_write_failed: { store: StorageWriteStoreValue; operation: StorageWriteOperationValue };
  save_library_opened: { entry_count: number };
  save_library_load_failed: Record<string, never>;
  save_library_switched: Record<string, never>;
  save_library_switch_failed: { stage?: SaveLibrarySwitchFailureStageValue };
  save_library_deleted: Record<string, never>;
  training_schedule_imported: { day_count: number };
  training_schedule_import_failed: { reason: TrainingScheduleFailureReasonValue };
  hub_panel_viewed: { panel: HubPanelValue };
  workspace_subtab_viewed: {
    workspace: WorkspaceSubtabWorkspaceValue;
    subtab: WorkspaceSubtabValue;
  };
  command_palette_item_selected: {
    category: CommandPaletteCategoryValue;
    input_method: CommandPaletteInputMethodValue;
    used_search: boolean;
    result_index: number;
    destination_override?: CommandPaletteDestinationOverrideValue;
  };
  command_palette_dismissed: {
    dismiss_method: ModalDismissMethodValue;
    used_search: boolean;
    query_length_bucket: QueryLengthBucketValue;
    had_zero_results: boolean;
  };
  command_palette_zero_results: {
    query_length_bucket: QueryLengthBucketValue;
    has_loaded_save: boolean;
  };
  mobile_more_item_selected: {
    item_group: MobileMoreItemGroupValue;
    item_id: MobileMoreItemIdValue;
    is_active_section?: boolean;
  };
  mobile_more_dismissed: {
    dismiss_method: ModalDismissMethodValue;
    had_interaction: boolean;
  };
  journey_diff_cta_shown: { source: JourneyDiffCtaSourceValue };
  journey_diff_cta_clicked: { source: JourneyDiffCtaSourceValue };
  journey_snapshot_pair_changed: {
    selector: JourneySnapshotSelectorValue;
    snapshot_count: number;
  };
  journey_timeline_metric_changed: { metric: JourneyTimelineMetricValue };
  journey_diff_tab_changed: { tab: JourneyDiffTabValue };
  journey_analyst_handoff: { kind: JourneyAnalystHandoffKindValue };
  journey_reopened_targets_shown: { reopened_count: number; signed_count: number };
  journey_snapshot_deleted: { remaining_count: number };
  journey_snapshots_cleared: { cleared_count: number };
  chronicle_chapter_created: { chapter_count: number };
  chronicle_chapter_saved: { has_notes: boolean; has_date_range: boolean };
  chronicle_chapter_deleted: { remaining_count: number };
  chronicle_chapter_restored: { chapter_count: number };
  chronicle_chapter_reordered: {
    direction: ChronicleReorderDirectionValue;
    chapter_count: number;
  };
  chronicle_scope_changed: {
    scope: ChronicleScopeValue;
    spell_count: number;
  };
  chronicle_spell_filter_changed: {
    action: ChronicleSpellFilterActionValue;
    source: ChronicleSpellFilterSourceValue;
    is_current_club: boolean;
    spell_count: number;
  };
  league_report_scope_changed: { scope: LeagueReportScopeValue };
  league_report_view_changed: { view_mode: LeagueReportViewModeValue };
  league_rival_drawer_opened: { is_next_opponent: boolean };
  league_report_table_sorted: {
    sort_key: LeagueReportSortKeyValue;
    direction: SortDirectionValue;
  };
  league_report_analyst_handoff: { kind: LeagueReportAnalystHandoffKindValue };
  league_match_evidence_interacted: {
    action: LeagueMatchEvidenceActionValue;
    filter: LeagueMatchEvidenceFilterValue;
    club_role: LeagueMatchEvidenceClubRoleValue;
    source: LeagueMatchEvidenceSourceValue;
  };
  mentoring_map_interacted: {
    action: MentoringMapActionValue;
    view_mode: MentoringMapViewModeValue;
    group_scope: MentoringMapGroupScopeValue;
  };
  mentoring_market_action: {
    action: MentoringMarketActionValue;
    tracked?: boolean;
  };
  captaincy_audit_analyst_handoff: {
    has_concerns: boolean;
    candidate_count: number;
  };
  staff_view_changed: { view: StaffDirectoryViewValue };
  staff_filter_changed: { filter: StaffDirectoryFilterValue };
  staff_analyst_handoff: { view: StaffDirectoryViewValue };
  staff_audit_action_clicked: {
    surface: StaffAuditSurfaceValue;
    action: StaffAuditActionValue;
    target_view: StaffDirectoryViewValue;
  };
  contract_decision_saved: {
    decision: ContractDecisionTelemetryValue;
    target_kind: ContractTargetKindValue;
  };
  contract_plan_cleared: { cleared_count: number };
  analyst_prompt_submitted: {
    reasoning_mode: AnalystReasoningModeValue;
    image_count: number;
    fm_file_count: number;
    is_fm_save_import: boolean;
    is_journey_comparison: boolean;
    is_retry?: boolean;
    prompt_source?: AnalystPromptSourceValue;
  };
  analyst_response_received: {
    reasoning_mode: AnalystReasoningModeValue;
    player_updates_applied: number;
    is_match_result: boolean;
    duration_ms: number;
    fallback_used: boolean;
  };
  analyst_request_aborted: {
    reasoning_mode: AnalystReasoningModeValue;
    stage: AnalystAbortStageValue;
  };
  analyst_mode_downgraded: {
    from_mode: DeepReasoningModeValue;
    to_mode: FastReasoningModeValue;
    reason: AiFailureReason;
    http_status: number;
    succeeded: boolean;
  };
  analyst_offline_fallback: {
    reasoning_mode: AnalystReasoningModeValue;
    reason: AiFailureReason;
    http_status: number;
    after_fast_retry: boolean;
  };
  analyst_request_failed: {
    reasoning_mode: AnalystReasoningModeValue;
    reason: AiFailureReason;
    http_status: number;
    after_fast_retry: boolean;
  };
  ai_match_debrief_requested: { has_tactic_summary: boolean };
  ai_match_debrief_completed: {
    flaw_count: number;
    recommendation_count: number;
    citation_count: number;
  };
  ai_match_debrief_incomplete: Record<string, never>;
  ai_match_debrief_failed: { reason: AiFailureReason; http_status: number };
  ai_journey_briefing_requested: { trigger: AiBriefingTriggerValue; force_refresh: boolean };
  ai_journey_briefing_completed: {
    trigger: AiBriefingTriggerValue;
    citation_count: number;
    action_count: number;
  };
  ai_journey_briefing_failed: {
    trigger: AiBriefingTriggerValue;
    reason: AiFailureReason;
    http_status: number;
  };
  sample_club_load_started: Record<string, never>;
  sample_club_loaded: { player_count: number };
  sample_club_load_failed: Record<string, never>;
  sample_club_exited: { reason: SampleClubExitReasonValue };
  tactics_slot_updated: { has_player_change: boolean; has_role_change: boolean };
  tactics_slots_swapped: Record<string, never>;
  tactics_best_xi_previewed: Record<string, never>;
  tactics_best_xi_applied: { filled_slot_count: number };
  tactics_slots_reset: { cleared_slot_count: number };
  tactics_ball_sim_toggled: { enabled: boolean };
  tactics_zone_grid_toggled: { enabled: boolean };
  tactics_blueprint_toggled: {
    expanded: boolean;
    has_last_match: boolean;
    saved_tactic_count: number;
  };
  tactics_blueprint_action: {
    action: TacticsBlueprintActionValue;
    phase?: TacticsBlueprintPhaseValue;
  };
  tactics_blueprint_overrides_reset: { cleared_count: number };
  tactics_companion_mode_toggled: { enabled: boolean };
  tactics_companion_wake_lock_toggled: { enabled: boolean; supported: boolean };
  tactics_companion_checklist_toggled: { checked: boolean; checked_count: number };
  tactics_companion_checklist_reset: { cleared_count: number };
  tactics_fit_drawer_toggled: { expanded: boolean };
  tactics_fit_view_changed: { view: TacticsFitViewValue; candidate_count: number };
  tactics_fit_shape_applied: {
    rank: number;
    is_top_ranked: boolean;
    sharpness_filter_active: boolean;
  };
  tactics_preset_instructions_updated: {
    action: TacticsPresetInstructionsActionValue;
    phase?: TacticsPresetInstructionPhaseValue;
    active_instruction_count: number;
  };
  tactics_preset_instructions_reset: Record<string, never>;
  role_weight_editor_opened: {
    source: RoleWeightEditorSourceValue;
    has_custom_weights: boolean;
  };
  role_weight_profile_selected: {
    is_default: boolean;
    profile_count: number;
  };
  role_weight_profile_created: {
    profile_count: number;
  };
  role_weight_profile_saved: {
    phase: RoleWeightPhaseValue;
    modified_attribute_count: number;
    auto_created_profile: boolean;
  };
  role_weight_profile_reset: {
    scope: RoleWeightResetScopeValue;
    phase?: RoleWeightPhaseValue;
  };
  role_weight_profile_deleted: {
    remaining_count: number;
  };
  role_weight_profile_exported: {
    is_default: boolean;
    role_count: number;
  };
  role_weight_profile_export_failed: Record<string, never>;
  role_weight_profile_imported: {
    source: RoleWeightImportSourceValue;
    role_count: number;
  };
  role_weight_profile_import_failed: {
    source: RoleWeightImportSourceValue;
    reason: RoleWeightImportFailureReasonValue;
  };
  set_piece_fmf_exported: {
    scope: SetPieceFmfScopeValue;
    category?: SetPieceCategoryTelemetryValue;
    routine_count: number;
  };
  set_piece_fmf_export_failed: {
    scope: SetPieceFmfScopeValue;
    stage: SetPieceFmfExportStageValue;
  };
  set_piece_fmf_imported: {
    scope: SetPieceFmfScopeValue;
    routine_count: number;
    matched_slot_count: number;
    total_slot_count: number;
    entry_error_count: number;
  };
  set_piece_fmf_import_failed: {
    reason: SetPieceFmfImportFailureReasonValue;
  };
  set_piece_audit_routine_switched: {
    category: SetPieceCategoryTelemetryValue;
  };
  set_piece_audit_loaded: {
    category: SetPieceCategoryTelemetryValue;
    mode: SetPieceAuditLoadModeValue;
    from_pack: boolean;
  };
  set_piece_variant_cloned: {
    category: SetPieceCategoryTelemetryValue;
    variant_count: number;
  };
  set_piece_variant_deleted: {
    category: SetPieceCategoryTelemetryValue;
    variant_count: number;
  };
  set_piece_category_reset: {
    category: SetPieceCategoryTelemetryValue;
  };
  set_piece_routine_edited: {
    category: SetPieceCategoryTelemetryValue;
    field_group: SetPieceRoutineFieldGroupValue;
  };
  set_piece_throw_in_style_changed: {
    third: SetPieceThrowInThirdValue;
    style: SetPieceThrowInStyleValue;
  };
  recruitment_case_created: { stage: DealStageValue; interest: InterestStatusValue };
  recruitment_case_updated: {
    updated_stage: boolean;
    updated_interest: boolean;
    updated_notes: boolean;
  };
  recruitment_case_deleted: Record<string, never>;
  recruitment_shortlist_created: { initial_player_count: number };
  recruitment_shortlist_deleted: { player_count: number };
  recruitment_target_toggled: { tracked: boolean; total_tracked_count: number };
  recruitment_targets_bulk_toggled: {
    tracked: boolean;
    changed_count: number;
    total_tracked_count: number;
  };
  shortlist_eligibility_filter_changed: {
    filter_kind: ShortlistEligibilityFilterKindValue;
    passport_filter: ShortlistPassportFilterValue;
    hide_foreign_u18: boolean;
    hide_future_contract?: boolean;
  };
  shortlist_realism_filter_changed: {
    filter_kind: ShortlistRealismFilterKindValue;
    filter_value: ShortlistRealismFilterValue;
    surface: ShortlistRealismSurfaceValue;
  };
  loan_strategy_drilldown_clicked: {
    source: LoanStrategyDrilldownSourceValue;
    has_position_filter: boolean;
  };
  window_transfer_plan_auto_built: {
    filled_slot_count: number;
    total_slot_count: number;
    budget_status: WindowPlanBudgetStatusValue;
    had_overrides: boolean;
  };
  window_transfer_plan_alternative_picked: {
    position_bucket: WindowPlanPositionBucketValue;
    budget_status: WindowPlanBudgetStatusValue;
  };
  window_transfer_plan_exits_toggled: {
    enabled: boolean;
    suggested_exit_count: number;
    included_exit_count: number;
    action: WindowPlanExitToggleActionValue;
    scope: WindowPlanExitToggleScopeValue;
    budget_status: WindowPlanBudgetStatusValue;
  };
  window_transfer_plan_exported: {
    move_count: number;
    filled_slot_count: number;
    included_exit_count: number;
    budget_status: WindowPlanBudgetStatusValue;
    is_demo_mode: boolean;
  };
  window_transfer_plan_finances_opened: {
    move_count: number;
    budget_status: WindowPlanBudgetStatusValue;
    is_demo_mode: boolean;
  };
  wage_audit_tab_changed: {
    tab: WageAuditTabValue;
  };
  wage_audit_player_selected: {
    tab: WageAuditTabValue;
    role_bucket?: WageAuditRoleBucketValue;
    value_tier?: WageAuditValueTierValue;
    is_overpaid?: boolean;
  };
  finance_scenario_projected: {
    has_wage_delta: boolean;
    has_sponsorship_delta: boolean;
    has_fee_out: boolean;
    has_fee_in: boolean;
    active_input_count: number;
    status_after: FinanceScenarioStatusValue;
  };
  finance_scenario_reset: {
    active_input_count: number;
  };
  transfer_plan_move_added: {
    kind: TransferPlanMoveKindValue;
    position_group: TransferPlanPositionGroupValue;
    total_move_count: number;
  };
  transfer_plan_move_removed: {
    kind: TransferPlanMoveKindValue;
    remaining_move_count: number;
  };
  transfer_plan_cleared: {
    cleared_count: number;
  };
  compare_tray_player_added: { tray_count: number };
  compare_tray_player_removed: { tray_count: number };
  compare_tray_full_rejected: { tray_count: number };
  compare_tray_cleared: { cleared_count: number };
  pwa_install_prompt_available: Record<string, never>;
  pwa_install_prompt_outcome: { outcome: PwaInstallPromptOutcomeValue };
  pwa_app_installed: Record<string, never>;
  pwa_install_banner_dismissed: Record<string, never>;
  youth_intake_radar_scope_changed: {
    scope: YouthIntakeRadarScopeValue;
    trigger: YouthIntakeRadarTriggerValue;
    worldwide_available: boolean;
    prospect_count: number;
  };
  youth_intake_radar_filtered: {
    scope: YouthIntakeRadarScopeValue;
    position: YouthIntakeRadarPositionValue;
    result_count: number;
  };
  squad_progression_controls_changed: {
    control: SquadProgressionControlValue;
    direction?: SquadProgressionDirectionValue;
    enabled?: boolean;
    snapshot_count: number;
  };
  squad_progression_snapshots_cleared: {
    cleared_count: number;
  };
  season_recap_tab_changed: {
    tab: SeasonRecapTabValue;
    source: SeasonRecapTabSourceValue;
  };
  best_xi_lab_interacted: {
    action: BestXiLabActionValue;
    view_mode: BestXiViewModeTelemetryValue;
    is_optimal: boolean;
    is_active_tactic: boolean;
  };
  season_recap_grades_filtered: {
    control: SeasonRecapGradesControlValue;
    grade_filter: SeasonRecapGradeFilterValue;
    position_filter: SeasonRecapPositionFilterValue;
    sort_key: SeasonRecapSortKeyValue;
  };
  season_recap_spotlight_interacted: {
    action: SeasonRecapSpotlightActionValue;
    scope: SeasonRecapSpotlightScopeValue;
    input_method?: SeasonRecapSpotlightInputMethodValue;
  };
  season_recap_turning_points_interacted: {
    action: SeasonRecapTurningPointsActionValue;
    active_flip_count: number;
    match_rank?: number;
    zone_changed: boolean;
  };
  match_log_saved_table_action: {
    action: MatchLogSavedTableActionValue;
    saved_count: number;
    has_opponent_filter: boolean;
    has_formation_filter: boolean;
  };
  match_log_manager_note_updated: {
    action: MatchLogManagerNoteActionValue;
    surface: MatchLogManagerNoteSurfaceValue;
    had_existing_note: boolean;
    note_length_bucket: MatchLogManagerNoteLengthBucketValue;
  };
  match_log_match_edited: {
    edited_result_or_score: boolean;
    edited_stats: boolean;
    edited_formation: boolean;
    edited_manager_note: boolean;
  };
  match_log_match_deleted: {
    remaining_count: number;
  };
  match_log_match_restored: {
    match_count: number;
  };
  match_log_debrief_toggled: {
    expanded: boolean;
    has_ai_debrief: boolean;
  };
  match_log_filtered: {
    control: MatchLogFilterControlValue;
    surface: MatchLogFilterSurfaceValue;
    season_scope: MatchLogSeasonScopeValue;
    competition: MatchLogCompetitionFilterValue;
    venue: MatchLogVenueFilterValue;
    has_formation_filter: boolean;
    result_count: number;
  };
  match_log_drawer_toggled: {
    drawer: MatchLogDrawerValue;
    surface: MatchLogDrawerSurfaceValue;
    expanded: boolean;
    item_count: number;
  };
  match_xg_momentum_interacted: {
    control: MatchXgMomentumControlValue;
    view_mode: SquadScatterViewModeValue;
    season_scope: MatchLogSeasonScopeValue;
    competition: MatchLogCompetitionFilterValue;
    pagination_action?: MatchXgMomentumPaginationActionValue;
    match_count: number;
  };
  conquest_dex_controls_changed: {
    control: ConquestDexControlValue;
    status_filter: ConquestDexStatusFilterValue;
    sort_key?: ConquestDexSortKeyValue;
    direction?: SortDirectionValue;
    expanded?: boolean;
    visible_count: number;
  };
  conquest_dex_opponent_filter_changed: {
    action: ConquestDexFilterActionValue;
    source: ConquestDexFilterSourceValue;
    is_nemesis: boolean;
    opponent_status?: ConquestDexOpponentStatusValue;
    visible_count: number;
  };
  action_radar_alert_clicked: {
    surface: ActionRadarSurfaceValue;
    tier: ActionRadarTierValue;
    domain: ActionRadarDomainValue;
    target_tab: ActionRadarTargetTabValue;
  };
  action_radar_analyst_handoff: {
    surface: ActionRadarSurfaceValue;
    tier: ActionRadarTierValue;
    domain: ActionRadarDomainValue;
  };
  action_radar_alert_dismissed: {
    surface: ActionRadarSurfaceValue;
    tier: ActionRadarTierValue;
    domain: ActionRadarDomainValue;
    remaining_count: number;
  };
  action_radar_dismissed_restored: {
    surface: ActionRadarSurfaceValue;
    restored_count: number;
  };
  action_radar_filtered: {
    tier_filter: ActionRadarTierFilterValue;
    result_count: number;
  };
  action_radar_panel_toggled: {
    surface: ActionRadarSurfaceValue;
    control: ActionRadarPanelControlValue;
    expanded: boolean;
  };
  scout_dossier_tab_changed: {
    tab: ScoutDossierTabValue;
  };
  scout_dossier_analyst_handoff: {
    has_verified_quote: boolean;
  };
  similar_replacements_filtered: {
    filter: SimilarReplacementsFilterValue;
    result_count: number;
  };
  similar_replacement_action: {
    action: SimilarReplacementActionValue;
    is_budget_ready: boolean;
  };
  agent_quote_saved: {
    interest: AgentQuoteInterestValue;
    deal_type: AgentQuoteDealTypeValue;
    has_dismiss_reason: boolean;
    has_notes: boolean;
    is_update: boolean;
  };
  agent_quote_cleared: Record<string, never>;
  club_dna_weights_updated: {
    is_default: boolean;
  };
  mentoring_plan_saved: {
    group_count: number;
    applied_count: number;
    cleared_to_auto: boolean;
  };
  mentoring_plan_reset: {
    had_saved_plan: boolean;
    group_count: number;
  };
  mentoring_plan_copied: {
    succeeded: boolean;
    group_count: number;
  };
  mentoring_plan_analyst_handoff: {
    group_count: number;
    has_custom_plan: boolean;
  };
  mentoring_plan_edited: {
    action: MentoringPlanEditActionValue;
    group_count: number;
  };
  training_audit_filtered: {
    control: TrainingAuditFilterControlValue;
    unit: TrainingAuditUnitFilterValue;
    flagged_only: boolean;
    has_search: boolean;
    result_count: number;
  };
  league_player_leaders_filtered: {
    control: LeaguePlayerLeadersFilterControlValue;
    scope: LeaguePlayerLeadersScopeValue;
    position: LeaguePlayerLeadersPositionValue;
    min_minutes: number;
    metric: LeaguePlayerLeadersMetricValue;
    result_count: number;
  };
  league_player_leaders_drilldown: {
    surface: LeaguePlayerLeadersDrilldownSurfaceValue;
    source: LeaguePlayerLeadersDrilldownSourceValue;
    metric: LeaguePlayerLeadersMetricValue;
  };
  onboarding_help_interacted: {
    action: OnboardingHelpActionValue;
    surface: OnboardingSurfaceValue;
    viewport_class: ViewportClassValue;
    decode_target?: DecodeTargetValue;
    enabled?: boolean;
  };
  upload_friction_event: {
    action: UploadFrictionActionValue;
    device_class: ViewportClassValue;
    transport?: UploadFrictionTransportValue;
    pause_reason?: UploadPauseReasonValue;
    progress_bucket?: UploadProgressBucketValue;
  };
  player_detail_tab_changed: {
    tab: PlayerDetailTabValue;
  };
  recruitment_shortlist_players_added: {
    added_count: number;
    shortlist_size_after: number;
    is_bulk: boolean;
  };
  recruitment_shortlist_players_removed: {
    removed_count: number;
    shortlist_size_after: number;
    is_bulk: boolean;
  };
  compare_sheet_opened: {
    surface: CompareSheetSurfaceValue;
    player_count: number;
  };
  compare_view_tab_changed: {
    surface: CompareViewSurfaceValue;
    tab: CompareViewTabValue;
  };
  compare_third_slot_changed: {
    action: CompareThirdSlotActionValue;
    has_compare_tray: boolean;
  };
  compare_analyst_handoff: {
    surface: CompareAnalystHandoffSurfaceValue;
    player_count: number;
  };
  knowledge_base_tab_changed: {
    tab: KnowledgeBaseTabValue;
    source: KnowledgeBaseTabSourceValue;
  };
  knowledge_base_filtered: {
    tab: KnowledgeBaseFilterTabValue;
    control: KnowledgeBaseFilterControlValue;
    category?: KnowledgeBaseCategoryFilterValue;
    tier?: KnowledgeBaseTierFilterValue;
    status?: KnowledgeBaseStatusFilterValue;
    phase?: KnowledgeBaseRolePhaseFilterValue;
    position_group?: KnowledgeBaseRolePositionGroupFilterValue;
    has_search: boolean;
    result_count: number;
  };
  knowledge_base_replacement_jumped: {
    category: KnowledgeBaseCategoryFilterValue;
  };
  personal_playbook_activated: {
    source: PersonalPlaybookSourceValue;
    custom_count: number;
  };
  personal_playbook_editor_opened: {
    mode: PersonalPlaybookEditorModeValue;
    custom_count: number;
  };
  personal_playbook_saved: {
    is_update: boolean;
    rule_count: number;
    custom_count: number;
  };
  personal_playbook_deleted: {
    remaining_count: number;
    was_active: boolean;
  };
  shortlist_market_lens_changed: {
    lens: ShortlistMarketLensValue;
    source: ShortlistMarketLensSourceValue;
    result_count: number;
  };
  staff_hire_targets_filtered: {
    control: StaffHireFilterControlValue;
    availability: StaffHireAvailabilityFilterValue;
    role_filter: StaffHireRoleFilterValue;
    unit_filter: StaffHireUnitFilterValue;
    min_stars: StaffHireMinStarsFilterValue;
    affinity: StaffHireAffinityFilterValue;
    has_search: boolean;
    result_count: number;
  };
  job_market_filtered: {
    control: JobMarketFilterControlValue;
    filter: JobMarketFilterValue;
    sort_by: JobMarketSortKeyValue;
    has_search: boolean;
    result_count: number;
  };
  job_market_vacancy_selected: {
    realism_tier: JobMarketRealismTierValue;
    surface: JobMarketSelectionSurfaceValue;
    is_step_up: boolean;
  };
  tactics_formation_preset_changed: {
    shape: FormationPresetShapeValue;
    has_saved_slots: boolean;
  };
  client_crash_boundary_hit: {
    error_kind: ClientErrorKindValue;
    boundary_mode: CrashBoundaryModeValue;
    section?: UsageSection;
  };
  client_runtime_error_captured: {
    error_kind: ClientErrorKindValue;
    source: ClientRuntimeErrorSourceValue;
    section?: UsageSection;
  };
  client_crash_recovery_action: {
    action: CrashRecoveryActionValue;
    boundary_mode: CrashBoundaryModeValue;
    is_demo_mode: boolean;
    copy_succeeded?: boolean;
    section?: UsageSection;
  };
  inline_error_banner_action: {
    action: InlineErrorBannerActionValue;
    surface: InlineErrorBannerSurfaceValue;
    has_technical_details: boolean;
    expanded?: boolean;
    section?: UsageSection;
  };
  squad_list_controls_changed: {
    control: SquadListControlValue;
    preset: SquadListPresetValue;
    unit_bucket: SquadListUnitBucketValue;
    display_mode: SquadListDisplayModeValue;
    sort_category: SquadListSortCategoryValue;
    direction: SortDirectionValue;
    has_search: boolean;
    active_filter_count: number;
    result_count: number;
    expanded?: boolean;
  };
  squad_list_filtered: {
    control: SquadListFilterControlValue;
    position_group: SquadListPositionGroupValue;
    status_filter: SquadListStatusFilterValue;
    availability: SquadListAvailabilityFilterValue;
    has_expiry_year: boolean;
    has_numeric_range: boolean;
    has_role_filter: boolean;
    attribute_rule_count: number;
    active_filter_count: number;
    result_count: number;
  };
  squad_list_columns_changed: {
    action: SquadListColumnsActionValue;
    preset: SquadListPresetValue;
    column_count: number;
    is_custom: boolean;
  };
  squad_scatter_interacted: {
    control: SquadScatterControlValue;
    view_mode: SquadScatterViewModeValue;
    preset?: SquadScatterPresetValue;
    position_group: SquadListPositionGroupValue;
    x_group: SquadScatterMetricGroupValue;
    y_group: SquadScatterMetricGroupValue;
    benchmark_mode: SquadScatterBenchmarkModeValue;
    overlay_enabled: boolean;
    target_kind?: SquadScatterTargetKindValue;
    result_count: number;
  };
  squad_planner_interacted: {
    control: SquadPlannerControlValue;
    scope: SquadPlannerScopeValue;
    season_offset: number;
    slot_count: number;
  };
  player_chart_inspected: {
    chart_kind: PlayerChartKindValue;
    action: PlayerChartInspectActionValue;
    slice_category?: PlayerChartSliceCategoryValue;
    has_compare: boolean;
    baseline?: OutputPizzaBaselineTelemetryValue;
    output_domain?: OutputPizzaDomainTelemetryValue;
  };
  league_trajectory_chart_interacted: {
    mode: LeagueTrajectoryChartModeValue;
    action: LeagueTrajectoryChartActionValue;
    input_method: LeagueTrajectoryChartInputMethodValue;
  };
  season_recap_chart_interacted: {
    chart_kind: SeasonRecapChartKindValue;
    action: SeasonRecapChartActionValue;
    input_method: SeasonRecapChartInputMethodValue;
    axis_id?: ManagerFingerprintAxisTelemetryValue;
  };
  entity_detail_modal_opened: {
    entity_kind: EntityDetailModalKindValue;
    viewport_class: ViewportClassValue;
    has_switcher?: boolean;
    is_managed_club?: boolean;
    has_shortlist_upgrades?: boolean;
    has_verified_quote?: boolean;
    is_tracked?: boolean;
  };
  detail_entity_switched: {
    entity_kind: DetailEntitySwitchKindValue;
    method: DetailEntitySwitchMethodValue;
    has_search: boolean;
    compact: boolean;
  };
  player_detail_role_fit_changed: {
    phase: PlayerDetailRoleFitPhaseValue;
    is_assigned_default: boolean;
    has_custom_weight: boolean;
  };
  player_detail_attr_filter_changed: {
    group: PlayerDetailAttrFilterGroupValue;
    is_goalkeeper: boolean;
  };
  player_detail_compare_changed: {
    mode: PlayerDetailCompareModeValue;
    candidate_count: number;
  };
  player_detail_shortlist_upgrade_opened: {
    upgrade_count: number;
    has_multiple_upgrades: boolean;
  };
  player_detail_quick_action_clicked: {
    action: PlayerDetailQuickActionValue;
    surface: PlayerDetailQuickActionSurfaceValue;
    is_managed_club: boolean;
  };
  play_vs_instructions_handoff: {
    target: PlayVsInstructionsHandoffTargetValue;
    status: PlayVsInstructionsHandoffStatusValue;
    check_count: number;
  };
  calibration_tab_viewed: {
    tab: CalibrationLabTabValue;
    has_decoded_save: boolean;
  };
  calibration_rule_bound: {
    kind: CalibrationRuleKindValue;
    provenance: CalibrationRuleProvenanceValue;
  };
  calibration_comparison_save_loaded: {
    tactic_count: number;
    has_forensics: boolean;
  };
  calibration_diagnostic_copied: {
    kind: CalibrationDiagnosticKindValue;
    succeeded: boolean;
  };
  calibration_dictionary_imported: {
    outcome: CalibrationDictionaryImportOutcomeValue;
    new_rule_count?: number;
    conflict_count?: number;
    overwrite_conflicts?: boolean;
  };
  calibration_dictionary_mutated: {
    action: CalibrationDictionaryMutationActionValue;
    rule_kind?: CalibrationDictionaryRuleKindValue;
    remaining_count: number;
  };
  analyst_handoff_clicked: {
    surface: AnalystHandoffSurfaceValue;
  };
  squad_medical_scope_changed: {
    scope: SquadMedicalScopeValue;
    is_partial_save: boolean;
  };
  squad_medical_player_selected: {
    card: SquadMedicalCardValue;
    scope: SquadMedicalScopeValue;
  };
  transfer_decision_queue_toggled: {
    queue: TransferDecisionQueueValue;
    expanded: boolean;
    item_count: number;
  };
  transfer_decision_action_clicked: {
    queue: TransferDecisionActionQueueValue;
    action: TransferDecisionActionValue;
    has_multi_save_history?: boolean;
    visible_count?: number;
  };
  positional_depth_item_clicked: {
    item_kind: PositionalDepthItemKindValue;
    need_status: PositionalDepthNeedStatusValue;
    is_actionable?: boolean;
  };
  rival_squad_filtered: {
    control: RivalSquadFilterControlValue;
    position_group: RivalSquadPositionGroupValue;
    has_search: boolean;
    result_count: number;
  };
  rival_squad_action_clicked: {
    action: RivalSquadActionValue;
    is_next_opponent: boolean;
    tracked?: boolean;
    relegated_clubs_count?: number;
  };
  tactics_sandbox_toggled: {
    enabled: boolean;
    draft_edit_count: number;
  };
  tactics_sandbox_draft_committed: {
    edit_count: number;
  };
  tactics_sandbox_draft_discarded: {
    source: TacticsSandboxDiscardSourceValue;
    edit_count: number;
  };
  tactics_preset_renamed: {
    preset_count: number;
    is_sandbox_mode: boolean;
  };
  tactics_preset_duplicated: {
    preset_count: number;
    is_sandbox_mode: boolean;
  };
  tactics_cover_sheet_opened: {
    has_starter: boolean;
    cover_candidate_count: number;
    is_read_only: boolean;
  };
  tactics_cover_sheet_action: {
    action: TacticsCoverSheetActionValue;
    is_natural_position?: boolean;
    shortlist_candidate_count?: number;
  };
  tactics_export_opened: {
    surface: TacticsExportSurfaceValue;
  };
  squad_advice_filtered: {
    control: SquadAdviceFilterControlValue;
    verdict?: SquadAdviceVerdictValue;
    sort_key?: SquadAdviceSortKeyValue;
    direction?: SortDirectionValue;
    has_search?: boolean;
    result_count?: number;
  };
  squad_advice_action_clicked: {
    action: SquadAdviceActionValue;
    verdict?: SquadAdviceVerdictValue;
    has_shortlist_upgrade?: boolean;
  };
  contract_expiry_filtered: {
    control: ContractExpiryFilterControlValue;
    kind_filter?: ContractExpiryKindFilterValue;
    sort_key?: ContractExpirySortKeyValue;
    direction?: SortDirectionValue;
    has_search?: boolean;
    expanded?: boolean;
    result_count?: number;
  };
  contract_expiry_action_clicked: {
    action: ContractExpiryActionValue;
    urgency: ContractExpiryUrgencyValue;
  };
  relegated_raids_action_clicked: {
    action: RelegatedRaidsActionValue;
    tracked?: boolean;
    expanded?: boolean;
    target_count?: number;
  };
  shortlist_controls_changed: {
    control: ShortlistControlValue;
    list_scope: ShortlistListScopeValue;
    sort_key?: ShortlistSortKeyValue;
    direction?: SortDirectionValue;
    tier_filter?: ShortlistTierFilterValue;
    has_search?: boolean;
  };
  shortlist_near_miss_action: {
    action: ShortlistNearMissActionValue;
    relax_kind?: ShortlistRelaxKindValue;
  };
  bulk_selection_action: {
    surface: BulkSelectionSurfaceValue;
    action: BulkSelectionActionValue;
    selected_count: number;
  };
};

export type AnalyticsEventName = keyof AnalyticsEventProperties;

export const ANALYTICS_EVENT_CATALOG: Readonly<Record<AnalyticsEventName, AnalyticsEventSchema>> =
  Object.fromEntries(
    CATALOG_SPEC.split('\n').map((entry) => {
      const [name, fields] = entry.split(':');
      const schema: Record<string, AnalyticsPropertyRule> = { app_version: 'v' };
      if (fields) {
        for (const pair of fields.split(',')) {
          const [key, code] = pair.split('=');
          schema[key] =
            code === 'b' || code === 'i' || code === 'v' ? code : (RULE_ENUMS[code] ?? []);
        }
      }
      return [name, schema];
    }),
  ) as Readonly<Record<AnalyticsEventName, AnalyticsEventSchema>>;

export function isAllowListedAnalyticsEvent(event: string): event is AnalyticsEventName {
  return Object.hasOwn(ANALYTICS_EVENT_CATALOG, event);
}

export function sanitizeAnalyticsProperties(
  event: AnalyticsEventName,
  properties?: Record<string, unknown>,
): Record<string, boolean | number | string> | undefined {
  if (!properties || typeof properties !== 'object') return undefined;
  const schema = ANALYTICS_EVENT_CATALOG[event] as AnalyticsEventSchema;
  const sanitized: Record<string, boolean | number | string> = {};
  let hasAny = false;

  for (const [key, rule] of Object.entries(schema)) {
    const raw = properties[key];
    if (raw === undefined) continue;
    const valid =
      rule === 'b'
        ? typeof raw === 'boolean'
        : rule === 'i'
          ? typeof raw === 'number' &&
            Number.isInteger(raw) &&
            raw >= 0 &&
            raw <= MAX_SAFE_ANALYTICS_INT
          : rule === 'v'
            ? typeof raw === 'string' && SAFE_SENTRY_RELEASE_RE.test(raw)
            : typeof raw === 'string' && rule.includes(raw);
    if (valid) {
      sanitized[key] = raw as boolean | number | string;
      hasAny = true;
    }
  }

  return hasAny ? sanitized : undefined;
}
