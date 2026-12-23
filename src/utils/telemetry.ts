/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Optional third-party client telemetry (Sentry error tracking & cookieless,
 * tab-scoped sessionStorage PostHog analytics). Both SDKs are dynamically imported only when
 * their public VITE_* environment variables are configured and usage signals
 * are enabled, keeping unconfigured or opted-out sessions at zero runtime
 * overhead and zero network calls.
 */

import {
  USAGE_FEATURES,
  USAGE_SECTIONS,
  USAGE_TRANSPORTS,
  type UsageFeature,
  type UsageSection,
  type UsageTransport,
} from '../types/usageSignals';
import { parseShareToken } from '../hooks/useShareSummary';
import { normalizeErrorDetails, redactSensitiveText, sanitizeErrorContext } from './errorRedaction';
import { createLazySubscription } from './preferenceChannel';
import { RESIZE_OBSERVER_LOOP_ERROR_PATTERNS } from './resizeObserverNoise';
import { normalizeSentryRelease, SAFE_SENTRY_RELEASE_RE } from './sentryRelease';
import {
  clearTabAnalyticsStorage,
  isUsageSignalsEnabled,
  registerUsageSignalTelemetrySink,
  subscribeUsageSignalsPreference,
  USAGE_QUEUE_LIMIT,
} from './usageSignals';

export { normalizeSentryRelease };

export const DEFAULT_POSTHOG_HOST = 'https://eu.i.posthog.com';
export const SENTRY_QUEUE_LIMIT = 10;

const MAX_SAFE_ANALYTICS_INT = 1_000_000;

const E = (list: string): readonly string[] => list.split('|');

const DEFAULT_CLIENT_APP_VERSION =
  normalizeSentryRelease(
    (import.meta as ImportMeta & { env?: Record<string, string | undefined> }).env
      ?.VITE_APP_VERSION,
  ) ?? '1.0.0';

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
type StorageWriteStoreValue = 'save_history' | 'save_chronicle' | 'save_library';
type StorageWriteOperationValue = 'put' | 'delete' | 'restore' | 'reorder' | 'clear';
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
  | 'save_chronicle';
type ReportFormatValue = 'html' | 'markdown' | 'csv' | 'png' | 'print';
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
  | 'player_contract_tab';
export type AnalystPromptSourceValue =
  | 'manual'
  | 'follow_up_chip'
  | 'journey_handoff'
  | 'league_report'
  | 'staff_audit'
  | 'mobile_home'
  | 'other';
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
type StaffDirectoryViewValue = 'directory' | 'matrix' | 'chart' | 'jobs' | 'targets';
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
  'standings' | 'finances' | 'all' | 'projections' | 'charts' | 'bargain_markets';
type MentoringMapActionValue = 'view_mode_changed' | 'group_filter_changed';
type MentoringMapViewModeValue = 'chart' | 'list';
type MentoringMapGroupScopeValue = 'all' | 'group';
type MentoringMarketActionValue = 'track_toggled' | 'analyst_handoff';
type ShortlistEligibilityFilterKindValue = 'passport' | 'foreign_u18';
type ShortlistPassportFilterValue = 'ALL' | 'DOMESTIC' | 'EU_EEA' | 'NON_EU' | 'NO_WORK_PERMIT';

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
O:hub_onboarding_card|mobile_club_home|mobile_onboarding_banner|mobile_onboarding_guide|non_hub_empty_state
V:mobile|desktop
L:local|server
P:file_ingest|onboarding|quick_sync|demo_banner|save_library|shortlist_view|finances_empty_state|league_empty_state|journey_empty_state|chat_upload|drag_drop|paste|pwa_launch|partial_recovery_retry
PR:confirmed|restored|retried
K:fm_save|squad_view
RK:fmf_archive|backup_json|image|unsupported
U:not_fm_save|unsupported_game|corrupt_save|out_of_memory|memfs_limit|worker_init_failed|server_unauthorized|server_timeout|server_unreachable|unknown_error|offline_server_route|cancelled_by_user
W:missing_columns|no_player_rows|parse_error|storage_quota|unexpected_error
BF:file_read_error|empty_file|invalid_json|invalid_schema|storage_write_failed|runtime_load_failed
BE:download_failed|export_error|runtime_load_failed
RE:prepare|download|render|print
SL:payload_too_large|copy_failed|share_failed
ST:save_history|save_chronicle|save_library
SO:put|delete|restore|reorder|clear
TS:parse_error|file_read_error
D2:managed_squad|recruitment_shortlist
PO:accepted|dismissed|unavailable
M:MANUAL|FM_SAVE|BASELINE|CHAT
N:squad|staff|matches|finances|contracts|tactics|shortlist|season_recap|save_chronicle
X:html|markdown|csv|png|print
H:shared|copied
C:club|tactics|shortlist
SA:open_hub|try_sample_club
J:initial|retry|fast_fallback
Y:deep_high|max_xhigh
Z:fast_lite
E:manual|real_import
I:Scouted|Shortlisted|Agent Enquiry|Bid Submitted|Contract Talks|Agreed|Rejected
U2:Extremely Interested|Very Interested|Interested|Unsure|Dubious|No Interest
HP:analyst|league|finances|journey|quality
JD:toast|hub_tab|mobile_home_tile
FS:finances_panel|mobile_club_home|baseline_strip|match_prep|market_scan|staff_hire_targets|career_job_market|squad_stats_notice|player_contract_tab
PS:manual|follow_up_chip|journey_handoff|league_report|staff_audit|mobile_home|other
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
SF:all|coaching|scouting|medical|board|expiring
CE:renew|sell|release|cleared
CK:player|staff
WS:squad|training|tactics|recruitment|matches
WT:table|analytics|compare|training|progression|team|individual|pitch|prep|setpieces|decisions|shortlist|audit|raids|matches|trends
CPC:navigation|formation_preset|squad_player|staff|scout_target|recent|settings
CPI:keyboard|pointer
LV:standings|finances|all|projections|charts|bargain_markets
MA:view_mode_changed|group_filter_changed
MV:chart|list
MG:all|group
MM:track_toggled|analyst_handoff
EF:passport|foreign_u18
PF:ALL|DOMESTIC|EU_EEA|NON_EU|NO_WORK_PERMIT`;

const RULE_ENUMS: Record<string, readonly string[]> = {
  S: USAGE_SECTIONS,
  F: USAGE_FEATURES,
  T: USAGE_TRANSPORTS,
  A: AI_FAILURE_REASONS,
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
report_exported:report_kind=N,format=X
report_export_failed:report_kind=N,format=X,stage=RE
club_summary_link_shared:method=H,mode=C
share_link_failed:mode=C,reason=SL
share_link_converted:mode=C,action=SA
storage_write_failed:store=ST,operation=SO
save_library_opened:entry_count=i
save_library_switched:
save_library_switch_failed:
save_library_deleted:
training_schedule_imported:day_count=i
training_schedule_import_failed:reason=TS
hub_panel_viewed:panel=HP
workspace_subtab_viewed:workspace=WS,subtab=WT
command_palette_item_selected:category=CPC,input_method=CPI,used_search=b,result_index=i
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
league_report_scope_changed:scope=LS
league_report_view_changed:view_mode=LV
league_rival_drawer_opened:is_next_opponent=b
league_report_table_sorted:sort_key=LK,direction=SD
league_report_analyst_handoff:kind=LH
mentoring_map_interacted:action=MA,view_mode=MV,group_scope=MG
mentoring_market_action:action=MM,tracked=b
staff_view_changed:view=SV
staff_filter_changed:filter=SF
staff_analyst_handoff:view=SV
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
recruitment_case_created:stage=I,interest=U2
recruitment_case_updated:updated_stage=b,updated_interest=b,updated_notes=b
recruitment_case_deleted:
recruitment_shortlist_created:initial_player_count=i
recruitment_shortlist_deleted:player_count=i
recruitment_target_toggled:tracked=b,total_tracked_count=i
recruitment_targets_bulk_toggled:tracked=b,changed_count=i,total_tracked_count=i
shortlist_eligibility_filter_changed:filter_kind=EF,passport_filter=PF,hide_foreign_u18=b
compare_tray_player_added:tray_count=i
compare_tray_player_removed:tray_count=i
compare_tray_full_rejected:tray_count=i
compare_tray_cleared:cleared_count=i
pwa_install_prompt_available:
pwa_install_prompt_outcome:outcome=PO
pwa_app_installed:
pwa_install_banner_dismissed:`;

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
  report_exported: { report_kind: ReportKindValue; format: ReportFormatValue };
  report_export_failed: {
    report_kind: ReportKindValue;
    format: ReportFormatValue;
    stage?: ReportExportFailureStageValue;
  };
  club_summary_link_shared: { method: ShareLinkMethodValue; mode: ShareLinkModeValue };
  share_link_failed: { mode: ShareLinkModeValue; reason: ShareLinkFailureReasonValue };
  share_link_converted: { mode: ShareLinkModeValue; action: ShareLinkConversionActionValue };
  storage_write_failed: { store: StorageWriteStoreValue; operation: StorageWriteOperationValue };
  save_library_opened: { entry_count: number };
  save_library_switched: Record<string, never>;
  save_library_switch_failed: Record<string, never>;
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
  league_report_scope_changed: { scope: LeagueReportScopeValue };
  league_report_view_changed: { view_mode: LeagueReportViewModeValue };
  league_rival_drawer_opened: { is_next_opponent: boolean };
  league_report_table_sorted: {
    sort_key: LeagueReportSortKeyValue;
    direction: SortDirectionValue;
  };
  league_report_analyst_handoff: { kind: LeagueReportAnalystHandoffKindValue };
  mentoring_map_interacted: {
    action: MentoringMapActionValue;
    view_mode: MentoringMapViewModeValue;
    group_scope: MentoringMapGroupScopeValue;
  };
  mentoring_market_action: {
    action: MentoringMarketActionValue;
    tracked?: boolean;
  };
  staff_view_changed: { view: StaffDirectoryViewValue };
  staff_filter_changed: { filter: StaffDirectoryFilterValue };
  staff_analyst_handoff: { view: StaffDirectoryViewValue };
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
  };
  compare_tray_player_added: { tray_count: number };
  compare_tray_player_removed: { tray_count: number };
  compare_tray_full_rejected: { tray_count: number };
  compare_tray_cleared: { cleared_count: number };
  pwa_install_prompt_available: Record<string, never>;
  pwa_install_prompt_outcome: { outcome: PwaInstallPromptOutcomeValue };
  pwa_app_installed: Record<string, never>;
  pwa_install_banner_dismissed: Record<string, never>;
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

/**
 * Classifies an AI request error into a safe allow-listed reason enum and
 * numeric HTTP status code without ever returning raw error text.
 */
export function classifyAiFailure(err: unknown): { reason: AiFailureReason; httpStatus: number } {
  if (err && typeof err === 'object') {
    const candidate = err as { status?: unknown; kind?: unknown; isHtml?: unknown };
    const status =
      typeof candidate.status === 'number' &&
      Number.isInteger(candidate.status) &&
      candidate.status >= 0 &&
      candidate.status <= 599
        ? candidate.status
        : 0;
    if (status === 404) return { reason: 'endpoint_not_found', httpStatus: 404 };
    if (status === 429) return { reason: 'rate_limit', httpStatus: 429 };
    if (status === 408 || status === 504) return { reason: 'timeout', httpStatus: status };
    if (status >= 500) return { reason: 'server_error', httpStatus: status };
    if (candidate.kind === 'network' || (status === 0 && candidate.kind !== 'non-json')) {
      return { reason: 'network', httpStatus: 0 };
    }
    if (candidate.kind === 'non-json' || candidate.isHtml === true) {
      return { reason: 'non_json', httpStatus: status };
    }
    if (status > 0) return { reason: 'http_error', httpStatus: status };
  }
  return { reason: 'unknown', httpStatus: 0 };
}

export interface TelemetryConfig {
  sentryDsn?: string;
  sentryEnvironment?: string;
  sentryRelease?: string;
  posthogKey?: string;
  posthogHost?: string;
}

export interface SentryInitOptions {
  dsn: string;
  environment?: string;
  release?: string;
  sendDefaultPii?: boolean;
  tracesSampleRate?: number;
  ignoreErrors?: Array<string | RegExp>;
  beforeSend?: <T>(event: T) => T | null;
  beforeSendTransaction?: <T>(event: T) => T | null;
  beforeSendSpan?: <T>(span: T) => T;
}

export interface SentryCaptureContext {
  tags?: Record<string, string>;
  extra?: Record<string, unknown>;
}

export interface CaptureExceptionContext {
  scope?: string;
  mode?: string;
  component?: string;
  componentStack?: string;
  transport?: string;
  stage?: string;
  fileType?: string;
  [key: string]: unknown;
}

export interface SentryClientHandleLike {
  getOptions?: () => { enabled?: boolean };
}

export interface SentryModuleLike {
  init: (options: SentryInitOptions) => unknown;
  captureException?: (exception: unknown, context?: SentryCaptureContext) => unknown;
  getClient?: () => SentryClientHandleLike | undefined;
}

export interface PostHogEventLike {
  event?: string;
  properties?: Record<string, unknown>;
}

export interface PostHogInitOptions {
  api_host: string;
  autocapture: boolean;
  capture_pageview: boolean;
  capture_pageleave: boolean;
  capture_performance?: boolean;
  enable_heatmaps: boolean;
  disable_session_recording: boolean;
  disable_external_dependency_loading?: boolean;
  persistence: 'sessionStorage';
  person_profiles: 'never';
  capture_exceptions: boolean;
  property_denylist?: string[];
  before_send?: <T extends PostHogEventLike>(event: T) => T | null;
}

export interface PostHogClientLike {
  init: (apiKey: string, options?: PostHogInitOptions) => unknown;
  capture?: (event: string, properties?: Record<string, unknown>) => unknown;
  opt_out_capturing?: () => unknown;
  opt_in_capturing?: () => unknown;
}

export interface TelemetryLoaders {
  loadSentry?: () => Promise<SentryModuleLike>;
  loadPostHog?: () => Promise<PostHogClientLike>;
}

export interface TelemetryInitResult {
  sentry: boolean;
  posthog: boolean;
}

interface QueuedTelemetryEvent {
  event: string;
  properties?: Record<string, unknown>;
}

interface QueuedSentryException {
  error: Error;
  context?: SentryCaptureContext;
}

let sentryInitialized = false;
let sentryInitializing = false;
let sentryUnavailable = false;
let sentryClient: SentryModuleLike | null = null;
let sentryActiveClient: SentryClientHandleLike | null = null;
let posthogInitialized = false;
let posthogInitializing = false;
let posthogUnavailable = false;
let posthogClient: PostHogClientLike | null = null;
let queuedEvents: QueuedTelemetryEvent[] = [];
let queuedExceptions: QueuedSentryException[] = [];
let pendingSentryInit: (() => void) | null = null;
let pendingPostHogInit: (() => void) | null = null;
let unregisterUsageSignalBridge: (() => void) | null = null;

function pushBounded<T>(queue: T[], item: T, limit: number): void {
  queue.push(item);
  if (queue.length > limit) queue.splice(0, queue.length - limit);
}

function isShareLinkSession(): boolean {
  return typeof window !== 'undefined' && Boolean(parseShareToken(window.location?.search ?? ''));
}

function isTelemetryBlocked(): boolean {
  return !isUsageSignalsEnabled() || isShareLinkSession();
}

function buildSanitizedSentryPayload(
  error: unknown,
  context?: CaptureExceptionContext,
): QueuedSentryException {
  const details = normalizeErrorDetails(error);
  const sanitizedError = new Error(details.message);
  sanitizedError.name = details.name;
  if (details.stack) sanitizedError.stack = details.stack;
  else delete sanitizedError.stack;

  const safeContext = sanitizeErrorContext(context);
  const tags: Record<string, string> = {};
  for (const [key, value] of Object.entries(safeContext)) {
    if (value !== null && value !== undefined) tags[key] = String(value);
  }

  const redactedStack =
    context && typeof context.componentStack === 'string'
      ? redactSensitiveText(context.componentStack, 4000).trim()
      : '';
  const extra = redactedStack ? { componentStack: redactedStack } : undefined;
  const hasTags = Object.keys(tags).length > 0;
  return {
    error: sanitizedError,
    context:
      hasTags || extra ? { ...(hasTags ? { tags } : {}), ...(extra ? { extra } : {}) } : undefined,
  };
}

function drainQueue<T>(items: T[], send: (item: T) => void, onOptOut: () => void): void {
  for (const item of items) {
    if (!isUsageSignalsEnabled()) {
      onOptOut();
      return;
    }
    try {
      send(item);
    } catch {
      // A single failing telemetry call must not block later items or init.
    }
  }
}

function flushQueuedExceptions(): void {
  const send = sentryClient?.captureException;
  if (!sentryInitialized || !send || queuedExceptions.length === 0) return;
  const pending = queuedExceptions;
  queuedExceptions = [];
  drainQueue(
    pending,
    (item) => send(item.error, item.context),
    () => {
      queuedExceptions = [];
    },
  );
}

function flushQueuedEvents(): void {
  const send = posthogClient?.capture;
  if (!posthogInitialized || !send || queuedEvents.length === 0) return;
  const pending = queuedEvents;
  queuedEvents = [];
  drainQueue(
    pending,
    (item) => send(item.event, item.properties),
    () => {
      queuedEvents = [];
    },
  );
}

function setActiveSentryClientEnabled(enabled: boolean): void {
  try {
    const opts = (sentryClient?.getClient?.() ?? sentryActiveClient)?.getOptions?.();
    if (opts) opts.enabled = enabled;
  } catch {
    // Sentry client toggle must never interrupt the user's preference change.
  }
}

function syncPrivacyPreference(): void {
  if (!isUsageSignalsEnabled()) {
    queuedEvents = [];
    queuedExceptions = [];
    setActiveSentryClientEnabled(false);
    try {
      posthogClient?.opt_out_capturing?.();
    } catch {
      // Opt-out sync must never interrupt the user's preference change.
    }
    clearTabAnalyticsStorage();
    return;
  }

  if (sentryInitialized && sentryClient) {
    setActiveSentryClientEnabled(true);
  } else {
    pendingSentryInit?.();
  }
  if (posthogInitialized && posthogClient) {
    try {
      posthogClient.opt_in_capturing?.();
    } catch {
      // Opt-in sync must never interrupt the user's preference change.
    }
    return;
  }
  pendingPostHogInit?.();
}

const preferenceSubscription = createLazySubscription(() =>
  subscribeUsageSignalsPreference(() => {
    syncPrivacyPreference();
  }),
);

/**
 * Bridge first-party usage signals (`section_view` / `feature_open`) into the
 * PostHog event stream via a one-way registered sink, avoiding a circular
 * import between `telemetry.ts` and `usageSignals.ts`.
 */
export function installUsageSignalTelemetryBridge(): () => void {
  if (!unregisterUsageSignalBridge) {
    unregisterUsageSignalBridge = registerUsageSignalTelemetrySink((event, properties) => {
      if (event === 'section_viewed' && properties.section) {
        captureEvent('section_viewed', {
          section: properties.section,
          app_version: properties.app_version,
        });
      } else if (event === 'feature_opened' && properties.feature) {
        captureEvent('feature_opened', {
          feature: properties.feature,
          ...(properties.transport ? { transport: properties.transport } : {}),
          app_version: properties.app_version,
        });
      }
    });
  }
  return () => {
    unregisterUsageSignalBridge?.();
    unregisterUsageSignalBridge = null;
  };
}

/**
 * Capture a sanitized client exception in Sentry. Gated on
 * `isUsageSignalsEnabled()`, buffers up to SENTRY_QUEUE_LIMIT exceptions in
 * memory while deferred Sentry initialization completes, and discards buffered
 * items immediately on opt-out or when Sentry is unconfigured.
 */
export function captureException(error: unknown, context?: CaptureExceptionContext): void {
  if (isTelemetryBlocked()) return;
  if (!sentryInitialized) {
    if (sentryUnavailable) return;
    preferenceSubscription.ensure();
    pushBounded(queuedExceptions, buildSanitizedSentryPayload(error, context), SENTRY_QUEUE_LIMIT);
    return;
  }
  if (!sentryClient?.captureException) return;
  try {
    const payload = buildSanitizedSentryPayload(error, context);
    sentryClient.captureException(payload.error, payload.context);
  } catch {
    // Error reporting must never interrupt error boundary recovery or file import fallbacks.
  }
}

export function captureEvent<E extends AnalyticsEventName>(
  event: E,
  properties?: AnalyticsEventProperties[E],
): void {
  if (isTelemetryBlocked() || !isAllowListedAnalyticsEvent(event)) return;
  const rawProperties: Record<string, unknown> = {
    app_version: DEFAULT_CLIENT_APP_VERSION,
    ...(properties && typeof properties === 'object' ? properties : undefined),
  };
  if (rawProperties.app_version === undefined) {
    rawProperties.app_version = DEFAULT_CLIENT_APP_VERSION;
  }
  const sanitizedProperties = sanitizeAnalyticsProperties(event, rawProperties);
  if (!posthogInitialized) {
    if (posthogUnavailable) return;
    preferenceSubscription.ensure();
    pushBounded(queuedEvents, { event, properties: sanitizedProperties }, USAGE_QUEUE_LIMIT);
    return;
  }
  try {
    posthogClient?.capture?.(event, sanitizedProperties);
  } catch {
    // Analytics must never interrupt the user's action.
  }
}

export interface WorkflowFailureEventSpec<E extends AnalyticsEventName = AnalyticsEventName> {
  name: E;
  properties?: AnalyticsEventProperties[E];
}

export interface ReportWorkflowFailureOptions<E extends AnalyticsEventName = AnalyticsEventName> {
  scope: string;
  stage: string;
  error?: unknown;
  message?: string;
  context?: Omit<CaptureExceptionContext, 'scope' | 'stage'>;
  event?: WorkflowFailureEventSpec<E>;
  captureExceptionFn?: typeof captureException;
  captureEventFn?: typeof captureEvent;
}

/**
 * Shared privacy-safe workflow error-reporting helper on top of
 * `captureException` and `captureEvent`. Accepts either a caught error or a
 * synthetic failure descriptor (for boolean-return storage/export adapters)
 * with explicit `scope` and `stage` tags. Respects usage-signal opt-out,
 * share-link suppression, and `errorRedaction.ts` sanitization, and never
 * throws or blocks UI recovery.
 */
export function reportWorkflowFailure<E extends AnalyticsEventName = AnalyticsEventName>({
  scope,
  stage,
  error,
  message,
  context,
  event,
  captureExceptionFn = captureException,
  captureEventFn = captureEvent,
}: ReportWorkflowFailureOptions<E>): void {
  const usingDefaultExceptionSink = captureExceptionFn === captureException;
  const usingDefaultEventSink = captureEventFn === captureEvent;
  const privacyBlocked = isTelemetryBlocked();
  if (!usingDefaultExceptionSink || !privacyBlocked) {
    try {
      const exception =
        error !== undefined ? error : new Error(message || `${scope} failed (${stage})`);
      captureExceptionFn(exception, { ...context, scope, stage });
    } catch {
      // Error reporting must never throw or block UI recovery.
    }
  }
  if (!event) return;
  if (usingDefaultEventSink && privacyBlocked) return;
  try {
    captureEventFn(event.name, event.properties);
  } catch {
    // Analytics must never throw or block UI recovery.
  }
}

export function normalizeEnvValue(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

export function resolveSentryTracesSampleRate(environment?: string): number {
  return environment === 'production' ? 0.1 : 1.0;
}

async function initSentryIfConfigured(
  config: TelemetryConfig,
  loadSentry?: () => Promise<SentryModuleLike>,
): Promise<boolean> {
  if (sentryInitialized || sentryInitializing) return false;
  const dsn = normalizeEnvValue(config.sentryDsn);
  if (!dsn) {
    sentryUnavailable = true;
    queuedExceptions = [];
    return false;
  }
  if (!loadSentry) return false;
  preferenceSubscription.ensure();
  const defer = () => {
    queuedExceptions = [];
    pendingSentryInit = () => void initSentryIfConfigured(config, loadSentry);
    return false;
  };
  if (!isUsageSignalsEnabled()) return defer();
  sentryInitializing = true;
  try {
    const [{ scrubSentryEventForPrivacy, scrubSentrySpanForPrivacy }, sentry] = await Promise.all([
      import('./sentryScrubber'),
      loadSentry(),
    ]);
    if (!isUsageSignalsEnabled()) return defer();
    const environment = normalizeEnvValue(config.sentryEnvironment);
    const release = normalizeSentryRelease(config.sentryRelease);
    const initResult = sentry.init({
      dsn,
      ...(environment ? { environment } : {}),
      ...(release ? { release } : {}),
      tracesSampleRate: resolveSentryTracesSampleRate(environment),
      sendDefaultPii: false,
      ignoreErrors: [...RESIZE_OBSERVER_LOOP_ERROR_PATTERNS],
      beforeSend: scrubSentryEventForPrivacy,
      beforeSendTransaction: scrubSentryEventForPrivacy,
      beforeSendSpan: scrubSentrySpanForPrivacy,
    });
    sentryClient = sentry;
    sentryActiveClient =
      sentry.getClient?.() ??
      (initResult && typeof (initResult as SentryClientHandleLike).getOptions === 'function'
        ? (initResult as SentryClientHandleLike)
        : null);
    sentryInitialized = true;
    pendingSentryInit = null;
    flushQueuedExceptions();
    return true;
  } catch {
    queuedExceptions = [];
    return false;
  } finally {
    sentryInitializing = false;
  }
}

async function initPostHogIfConfigured(
  config: TelemetryConfig,
  loadPostHog?: () => Promise<PostHogClientLike>,
): Promise<boolean> {
  if (posthogInitialized || posthogInitializing) return false;
  const key = normalizeEnvValue(config.posthogKey);
  if (!key) {
    posthogUnavailable = true;
    queuedEvents = [];
    return false;
  }
  if (!loadPostHog) return false;
  preferenceSubscription.ensure();
  const defer = () => {
    queuedEvents = [];
    clearTabAnalyticsStorage();
    pendingPostHogInit = () => void initPostHogIfConfigured(config, loadPostHog);
    return false;
  };
  if (!isUsageSignalsEnabled()) return defer();
  posthogInitializing = true;
  try {
    const [{ buildPostHogPrivacyInitOptions }, posthog] = await Promise.all([
      import('./posthogPrivacy'),
      loadPostHog(),
    ]);
    if (!isUsageSignalsEnabled()) return defer();
    const apiHost = normalizeEnvValue(config.posthogHost) ?? DEFAULT_POSTHOG_HOST;
    posthog.init(key, {
      api_host: apiHost,
      autocapture: false,
      capture_pageview: false,
      capture_pageleave: false,
      persistence: 'sessionStorage',
      person_profiles: 'never',
      ...buildPostHogPrivacyInitOptions(isTelemetryBlocked),
    });
    posthogClient = posthog;
    posthogInitialized = true;
    pendingPostHogInit = null;
    flushQueuedEvents();
    return true;
  } catch {
    queuedEvents = [];
    return false;
  } finally {
    posthogInitializing = false;
  }
}

export async function initTelemetry(
  config: TelemetryConfig,
  loaders: TelemetryLoaders,
): Promise<TelemetryInitResult> {
  const [sentry, posthog] = await Promise.all([
    initSentryIfConfigured(config, loaders.loadSentry),
    initPostHogIfConfigured(config, loaders.loadPostHog),
  ]);
  return { sentry, posthog };
}

export async function initClientTelemetry(): Promise<TelemetryInitResult> {
  const hasEnv = typeof import.meta.env !== 'undefined';
  const sentryDsn =
    hasEnv && import.meta.env.VITE_SENTRY_DSN
      ? normalizeEnvValue(import.meta.env.VITE_SENTRY_DSN)
      : undefined;
  const posthogKey =
    hasEnv && import.meta.env.VITE_POSTHOG_KEY
      ? normalizeEnvValue(import.meta.env.VITE_POSTHOG_KEY)
      : undefined;

  if (!sentryDsn) {
    sentryUnavailable = true;
    queuedExceptions = [];
  }
  if (!posthogKey) {
    posthogUnavailable = true;
    queuedEvents = [];
  }
  if (!sentryDsn && !posthogKey) return { sentry: false, posthog: false };

  const config: TelemetryConfig = {
    sentryDsn,
    sentryEnvironment: hasEnv ? normalizeEnvValue(import.meta.env.MODE) : undefined,
    sentryRelease: hasEnv
      ? normalizeSentryRelease(
          import.meta.env.VITE_SENTRY_RELEASE || import.meta.env.VITE_APP_VERSION,
        )
      : undefined,
    posthogKey,
    posthogHost: hasEnv ? normalizeEnvValue(import.meta.env.VITE_POSTHOG_HOST) : undefined,
  };

  const loaders: TelemetryLoaders = {};
  if (hasEnv && import.meta.env.VITE_SENTRY_DSN) {
    loaders.loadSentry = async () => {
      const {
        init,
        browserTracingIntegration,
        captureException: sentryCaptureException,
        getClient,
      } = await import('@sentry/react');
      return {
        init: (options) => init({ ...options, integrations: [browserTracingIntegration()] }),
        captureException: (exception, context) => sentryCaptureException(exception, context),
        getClient: () => getClient(),
      };
    };
  }
  if (hasEnv && import.meta.env.VITE_POSTHOG_KEY) {
    loaders.loadPostHog = async () => (await import('posthog-js/dist/module.no-external')).default;
  }

  return initTelemetry(config, loaders);
}

export function resetTelemetryStateForTests(): void {
  sentryInitialized =
    sentryInitializing =
    sentryUnavailable =
    posthogInitialized =
    posthogInitializing =
    posthogUnavailable =
      false;
  sentryClient = sentryActiveClient = posthogClient = pendingSentryInit = pendingPostHogInit = null;
  queuedEvents = [];
  queuedExceptions = [];
  preferenceSubscription.reset();
  unregisterUsageSignalBridge?.();
  unregisterUsageSignalBridge = null;
}
