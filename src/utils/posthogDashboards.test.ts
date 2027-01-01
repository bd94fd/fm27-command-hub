import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, test } from 'node:test';
import { ANALYTICS_EVENT_CATALOG } from './telemetryCatalog.ts';
import {
  DEFAULT_POSTHOG_SPEC_PATH,
  extractTileQueryReferences,
  loadDashboardSpec,
  validateDashboardSpecAgainstCatalog,
} from '../../scripts/lib/posthog-dashboard-spec.mjs';
import {
  normalizePostHogAppHost,
  parseSyncArgs,
  syncPostHogDashboards,
} from '../../scripts/sync-posthog-dashboards.mjs';

const REPO_ROOT = process.cwd();

interface ManagedTile {
  slug: string;
  name: string;
  description?: string;
  tags: string[];
  query: {
    kind: string;
    source: Record<string, unknown>;
  };
}

interface ManagedDashboard {
  slug: string;
  name: string;
  pinned?: boolean;
  tags: string[];
  tiles: ManagedTile[];
}

interface DashboardSpec {
  schemaVersion: number;
  host: string;
  projectId: number;
  managedTag?: string;
  preservedDashboardIds?: number[];
  legacyDashboards?: Array<{ id: number; name?: string; action: string }>;
  unplottedEvents?: Record<string, string>;
  dashboards: ManagedDashboard[];
}

function cloneSpec(spec: DashboardSpec): DashboardSpec {
  return JSON.parse(JSON.stringify(spec)) as DashboardSpec;
}

describe('PostHog dashboard specification (R494)', () => {
  test('config/posthog-dashboards.json validates cleanly against ANALYTICS_EVENT_CATALOG', () => {
    const spec = loadDashboardSpec(DEFAULT_POSTHOG_SPEC_PATH, REPO_ROOT) as DashboardSpec;
    const result = validateDashboardSpecAgainstCatalog(spec, ANALYTICS_EVENT_CATALOG);
    assert.equal(result.valid, true, `Spec validation errors:\n${result.errors.join('\n')}`);
    assert.equal(spec.host, 'https://eu.posthog.com');
    assert.equal(spec.projectId, 401618);
    assert.ok(spec.preservedDashboardIds?.includes(1215047));
    assert.ok(spec.legacyDashboards?.some((entry) => entry.id === 1215017));
  });

  test('spec covers all required activation, import reliability, demo, cookieless return, repeat sync, and navigation tiles', () => {
    const spec = loadDashboardSpec(DEFAULT_POSTHOG_SPEC_PATH, REPO_ROOT) as DashboardSpec;
    const primary = spec.dashboards.find((d) => d.slug === 'fm27-activation-retention');
    assert.ok(primary, 'Expected managed Activation & Retention dashboard');
    assert.equal(primary.pinned, true);

    const tileRefs = primary.tiles.map((tile) => ({
      slug: tile.slug,
      ...extractTileQueryReferences(tile.query),
    }));

    // Activation funnels: onboarding_viewed -> import_started (filtered by file_kind) -> fm_save_imported / squad_view_imported
    const assertSplitFunnelFileKindFilter = (
      slug: string,
      expectedFileKind: 'fm_save' | 'squad_view',
      expectedCompletionEvent: 'fm_save_imported' | 'squad_view_imported',
    ) => {
      const tile = primary.tiles.find((t) => t.slug === slug);
      assert.ok(tile, `Missing activation funnel tile "${slug}"`);
      const refs = extractTileQueryReferences(tile.query);
      assert.equal(refs.sourceKind, 'FunnelsQuery');
      assert.deepEqual(refs.events, [
        'onboarding_viewed',
        'import_started',
        expectedCompletionEvent,
      ]);

      const series = tile.query.source.series as Array<Record<string, unknown>>;
      const step2 = series[1];
      assert.equal(step2?.event, 'import_started');
      const step2Props = Array.isArray(step2?.properties)
        ? (step2.properties as Array<Record<string, unknown>>)
        : [];
      const hasFileKindFilter = step2Props.some(
        (prop) =>
          prop.key === 'file_kind' &&
          prop.type === 'event' &&
          prop.operator === 'exact' &&
          (prop.value === expectedFileKind ||
            (Array.isArray(prop.value) &&
              prop.value.length === 1 &&
              prop.value[0] === expectedFileKind)),
      );
      assert.equal(
        hasFileKindFilter,
        true,
        `Funnel "${slug}" Step 2 (import_started) must filter file_kind = "${expectedFileKind}" (type: "event", operator: "exact")`,
      );
    };

    assertSplitFunnelFileKindFilter(
      'fm27-activation-funnel-fm-save',
      'fm_save',
      'fm_save_imported',
    );
    assertSplitFunnelFileKindFilter(
      'fm27-activation-funnel-squad-view',
      'squad_view',
      'squad_view_imported',
    );

    // R668: Non-onboarding import completion funnels (import_started -> fm_save_imported / squad_view_imported) broken down by entry_point
    const assertCompletionFunnel = (
      slug: string,
      expectedFileKind: 'fm_save' | 'squad_view',
      expectedCompletionEvent: 'fm_save_imported' | 'squad_view_imported',
    ) => {
      const tile = primary.tiles.find((t) => t.slug === slug);
      assert.ok(tile, `Missing completion funnel tile "${slug}"`);
      const refs = extractTileQueryReferences(tile.query);
      assert.equal(refs.sourceKind, 'FunnelsQuery');
      assert.deepEqual(refs.events, ['import_started', expectedCompletionEvent]);
      assert.ok(
        refs.breakdowns.includes('entry_point'),
        `Completion funnel "${slug}" must break down by entry_point`,
      );
      const series = tile.query.source.series as Array<Record<string, unknown>>;
      const step1Props = Array.isArray(series[0]?.properties)
        ? (series[0].properties as Array<Record<string, unknown>>)
        : [];
      assert.equal(
        step1Props.some(
          (prop) =>
            prop.key === 'file_kind' &&
            prop.type === 'event' &&
            prop.operator === 'exact' &&
            prop.value === expectedFileKind,
        ),
        true,
        `Completion funnel "${slug}" Step 1 (import_started) must filter file_kind = "${expectedFileKind}"`,
      );
    };
    assertCompletionFunnel('fm27-import-completion-funnel-fm-save', 'fm_save', 'fm_save_imported');
    assertCompletionFunnel(
      'fm27-import-completion-funnel-squad-view',
      'squad_view',
      'squad_view_imported',
    );

    // R668: Rejected import files broken down by file_kind
    assert.ok(
      tileRefs.some(
        (t) =>
          t.slug === 'fm27-import-file-rejected-by-kind' &&
          t.sourceKind === 'TrendsQuery' &&
          t.events.includes('import_file_rejected') &&
          t.breakdowns.includes('file_kind'),
      ),
      'Missing import_file_rejected by file_kind tile',
    );

    // Import reliability
    assert.ok(
      tileRefs.some(
        (t) => t.events.includes('fm_save_imported') && t.events.includes('fm_save_import_failed'),
      ),
      'Missing FM save import reliability tile',
    );
    assert.ok(
      tileRefs.some(
        (t) =>
          t.events.includes('squad_view_imported') && t.events.includes('squad_view_import_failed'),
      ),
      'Missing Squad view import reliability tile',
    );

    // Demo club conversion + exit reason (R714 adds sample_club_load_failed)
    assert.ok(
      tileRefs.some(
        (t) =>
          t.slug === 'fm27-demo-club-lifecycle' &&
          t.sourceKind === 'TrendsQuery' &&
          t.events.includes('sample_club_load_started') &&
          t.events.includes('sample_club_loaded') &&
          t.events.includes('sample_club_load_failed') &&
          t.events.includes('sample_club_exited'),
      ),
      'Missing demo club lifecycle tile with sample_club_load_failed',
    );
    assert.ok(
      tileRefs.some(
        (t) => t.events.includes('sample_club_exited') && t.breakdowns.includes('reason'),
      ),
      'Missing sample_club_exited by reason tile',
    );

    // Cookieless return signals on session_started
    for (const prop of [
      'is_returning_user',
      'has_existing_save',
      'days_since_last_visit_bucket',
      'days_since_first_visit_bucket',
      'save_sync_count_bucket',
    ]) {
      assert.ok(
        tileRefs.some((t) => t.events.includes('session_started') && t.breakdowns.includes(prop)),
        `Missing session_started breakdown tile for "${prop}"`,
      );
    }

    // Repeat syncs on fm_save_imported
    for (const prop of ['is_repeat_sync', 'from_demo']) {
      assert.ok(
        tileRefs.some((t) => t.events.includes('fm_save_imported') && t.breakdowns.includes(prop)),
        `Missing fm_save_imported breakdown tile for "${prop}"`,
      );
    }

    // Core navigation
    assert.ok(
      tileRefs.some((t) => t.events.includes('section_viewed') && t.breakdowns.includes('section')),
      'Missing section_viewed by section tile',
    );
    assert.ok(
      tileRefs.some((t) => t.events.includes('feature_opened') && t.breakdowns.includes('feature')),
      'Missing feature_opened by feature tile',
    );

    // Import failure reasons (R495 / R562)
    assert.ok(
      tileRefs.some(
        (t) =>
          t.sourceKind === 'TrendsQuery' &&
          t.events.includes('fm_save_import_failed') &&
          t.breakdowns.includes('reason'),
      ),
      'Missing fm_save_import_failed by reason tile',
    );
    assert.ok(
      tileRefs.some(
        (t) =>
          t.sourceKind === 'TrendsQuery' &&
          t.events.includes('squad_view_import_failed') &&
          t.breakdowns.includes('failure_reason'),
      ),
      'Missing squad_view_import_failed by failure_reason tile',
    );

    // Squad view activation breakdowns (R495 / R562)
    for (const prop of ['from_demo', 'destination']) {
      assert.ok(
        tileRefs.some(
          (t) =>
            t.sourceKind === 'TrendsQuery' &&
            t.events.includes('squad_view_imported') &&
            t.breakdowns.includes(prop),
        ),
        `Missing squad_view_imported breakdown tile for "${prop}"`,
      );
    }

    // PWA adoption (R495 / R562)
    assert.ok(
      tileRefs.some(
        (t) =>
          t.sourceKind === 'TrendsQuery' &&
          t.events.includes('pwa_install_prompt_available') &&
          t.events.includes('pwa_app_installed') &&
          t.events.includes('pwa_install_banner_dismissed'),
      ),
      'Missing PWA install lifecycle tile',
    );
    assert.ok(
      tileRefs.some(
        (t) =>
          t.sourceKind === 'TrendsQuery' &&
          t.events.includes('pwa_install_prompt_outcome') &&
          t.breakdowns.includes('outcome'),
      ),
      'Missing pwa_install_prompt_outcome by outcome tile',
    );
    assert.ok(
      tileRefs.some(
        (t) =>
          t.sourceKind === 'TrendsQuery' &&
          t.events.includes('session_started') &&
          t.breakdowns.includes('is_pwa_standalone'),
      ),
      'Missing session_started by is_pwa_standalone tile',
    );

    // Share conversions (R497 / R562)
    assert.ok(
      tileRefs.some(
        (t) =>
          t.sourceKind === 'TrendsQuery' &&
          t.events.includes('club_summary_link_shared') &&
          t.events.includes('share_link_converted'),
      ),
      'Missing club_summary_link_shared vs share_link_converted tile',
    );
    for (const prop of ['mode', 'action']) {
      assert.ok(
        tileRefs.some(
          (t) =>
            t.sourceKind === 'TrendsQuery' &&
            t.events.includes('share_link_converted') &&
            t.breakdowns.includes(prop),
        ),
        `Missing share_link_converted breakdown tile for "${prop}"`,
      );
    }

    // Hub navigation & Save Journey CTA funnel (R633)
    assert.ok(
      tileRefs.some(
        (t) =>
          t.sourceKind === 'TrendsQuery' &&
          t.events.includes('hub_panel_viewed') &&
          t.breakdowns.includes('panel'),
      ),
      'Missing hub_panel_viewed by panel tile',
    );
    assert.ok(
      tileRefs.some(
        (t) =>
          t.sourceKind === 'TrendsQuery' &&
          t.events.includes('journey_diff_cta_shown') &&
          t.events.includes('journey_diff_cta_clicked') &&
          t.breakdowns.includes('source'),
      ),
      'Missing journey_diff_cta_shown vs journey_diff_cta_clicked by source tile',
    );
    assert.ok(
      tileRefs.some(
        (t) =>
          t.sourceKind === 'TrendsQuery' &&
          t.events.includes('journey_analyst_handoff') &&
          t.events.includes('journey_diff_tab_changed'),
      ),
      'Missing Save Journey engagement tile',
    );

    // AI analyst, debrief, and briefing reliability (R633)
    assert.ok(
      tileRefs.some(
        (t) =>
          t.sourceKind === 'TrendsQuery' &&
          t.events.includes('analyst_prompt_submitted') &&
          t.events.includes('analyst_response_received') &&
          t.events.includes('analyst_mode_downgraded') &&
          t.events.includes('analyst_offline_fallback') &&
          t.events.includes('analyst_request_failed'),
      ),
      'Missing AI Analyst reliability tile',
    );
    assert.ok(
      tileRefs.some(
        (t) =>
          t.sourceKind === 'TrendsQuery' &&
          t.events.includes('analyst_request_failed') &&
          t.breakdowns.includes('reason'),
      ),
      'Missing analyst_request_failed by reason tile',
    );
    assert.ok(
      tileRefs.some(
        (t) =>
          t.sourceKind === 'TrendsQuery' &&
          t.events.includes('ai_match_debrief_requested') &&
          t.events.includes('ai_match_debrief_completed') &&
          t.events.includes('ai_match_debrief_failed'),
      ),
      'Missing AI Match Debrief reliability tile',
    );
    assert.ok(
      tileRefs.some(
        (t) =>
          t.sourceKind === 'TrendsQuery' &&
          t.events.includes('ai_journey_briefing_requested') &&
          t.events.includes('ai_journey_briefing_completed') &&
          t.events.includes('ai_journey_briefing_failed'),
      ),
      'Missing AI Journey Briefing reliability tile',
    );

    // Core workflow adoption (R633)
    assert.ok(
      tileRefs.some(
        (t) =>
          t.sourceKind === 'TrendsQuery' &&
          t.events.includes('tactics_slot_updated') &&
          t.events.includes('tactics_best_xi_applied'),
      ),
      'Missing tactics workflow tile',
    );
    assert.ok(
      tileRefs.some(
        (t) =>
          t.sourceKind === 'TrendsQuery' &&
          t.events.includes('recruitment_case_created') &&
          t.events.includes('recruitment_shortlist_created') &&
          t.events.includes('recruitment_target_toggled'),
      ),
      'Missing recruitment workflow tile',
    );
    assert.ok(
      tileRefs.some(
        (t) =>
          t.sourceKind === 'TrendsQuery' &&
          t.events.includes('chronicle_chapter_created') &&
          t.events.includes('chronicle_chapter_saved'),
      ),
      'Missing chronicle workflow tile',
    );
    assert.ok(
      tileRefs.some(
        (t) =>
          t.sourceKind === 'TrendsQuery' &&
          t.events.includes('league_report_scope_changed') &&
          t.events.includes('league_report_analyst_handoff'),
      ),
      'Missing league report workflow tile',
    );
    assert.ok(
      tileRefs.some(
        (t) =>
          t.sourceKind === 'TrendsQuery' &&
          t.events.includes('staff_view_changed') &&
          t.events.includes('staff_analyst_handoff') &&
          t.events.includes('staff_audit_action_clicked') &&
          t.events.includes('contract_decision_saved'),
      ),
      'Missing staff & contracts workflow tile',
    );
    assert.ok(
      tileRefs.some(
        (t) =>
          t.sourceKind === 'TrendsQuery' &&
          t.events.includes('full_sync_cta_clicked') &&
          t.breakdowns.includes('source'),
      ),
      'Missing full_sync_cta_clicked by source tile',
    );

    // R672: Workspace sub-tab breakdowns and retention feature adoption
    assert.ok(
      tileRefs.some(
        (t) =>
          t.slug === 'fm27-navigation-subtabs-by-workspace' &&
          t.sourceKind === 'TrendsQuery' &&
          t.events.includes('workspace_subtab_viewed') &&
          t.breakdowns.includes('workspace'),
      ),
      'Missing workspace_subtab_viewed by workspace tile',
    );
    assert.ok(
      tileRefs.some(
        (t) =>
          t.slug === 'fm27-navigation-subtabs-by-subtab' &&
          t.sourceKind === 'TrendsQuery' &&
          t.events.includes('workspace_subtab_viewed') &&
          t.breakdowns.includes('subtab'),
      ),
      'Missing workspace_subtab_viewed by subtab tile',
    );
    assert.ok(
      tileRefs.some(
        (t) =>
          t.slug === 'fm27-retention-league-views-by-mode' &&
          t.sourceKind === 'TrendsQuery' &&
          t.events.includes('league_report_view_changed') &&
          t.breakdowns.includes('view_mode'),
      ),
      'Missing league_report_view_changed by view_mode tile',
    );
    assert.ok(
      tileRefs.some(
        (t) =>
          t.slug === 'fm27-retention-feature-adoption' &&
          t.sourceKind === 'TrendsQuery' &&
          t.events.includes('league_rival_drawer_opened') &&
          t.events.includes('mentoring_map_interacted') &&
          t.events.includes('mentoring_market_action') &&
          t.events.includes('journey_reopened_targets_shown') &&
          t.events.includes('shortlist_eligibility_filter_changed'),
      ),
      'Missing retention feature adoption tile',
    );

    // R714: Save Library, partial recovery, campaign backup, report export, storage failure, and compare tray tiles
    const assertR714TrendsTile = (
      slug: string,
      expectedEvents: string[],
      expectedBreakdowns: string[] = [],
    ) => {
      const tile = primary.tiles.find((t) => t.slug === slug);
      assert.ok(tile, `Missing R714 tile "${slug}"`);
      assert.deepEqual(
        tile.tags,
        ['fm27-managed', `fm27-tile:${slug}`],
        `Tile "${slug}" must carry managed and slug tags`,
      );
      assert.equal(tile.query.kind, 'InsightVizNode');
      const source = tile.query.source as {
        kind?: string;
        dateRange?: { date_from?: string };
        filterTestAccounts?: boolean;
      };
      assert.equal(source.kind, 'TrendsQuery');
      assert.equal(source.dateRange?.date_from, '-30d');
      assert.equal(source.filterTestAccounts, false);
      const refs = extractTileQueryReferences(tile.query);
      assert.equal(refs.sourceKind, 'TrendsQuery');
      assert.deepEqual(refs.events, expectedEvents);
      assert.deepEqual(refs.breakdowns, expectedBreakdowns);
    };

    assertR714TrendsTile('fm27-demo-club-lifecycle', [
      'sample_club_load_started',
      'sample_club_loaded',
      'sample_club_load_failed',
      'sample_club_exited',
    ]);
    assertR714TrendsTile('fm27-save-library-lifecycle', [
      'save_library_opened',
      'save_library_load_failed',
      'save_library_switched',
      'save_library_switch_failed',
      'save_library_deleted',
    ]);
    assertR714TrendsTile('fm27-partial-recovery-lifecycle', [
      'partial_recovery_previewed',
      'partial_recovery_resolved',
    ]);
    assertR714TrendsTile(
      'fm27-partial-recovery-outcomes',
      ['partial_recovery_resolved'],
      ['outcome'],
    );
    assertR714TrendsTile('fm27-campaign-backup-lifecycle', [
      'campaign_backup_exported',
      'campaign_backup_export_failed',
      'campaign_backup_restored',
      'campaign_backup_restore_failed',
    ]);
    assertR714TrendsTile('fm27-report-export-lifecycle', [
      'report_exported',
      'report_export_failed',
    ]);
    assertR714TrendsTile(
      'fm27-storage-write-failures-by-store',
      ['storage_write_failed'],
      ['store'],
    );
    assertR714TrendsTile('fm27-compare-tray-adoption', [
      'compare_tray_player_added',
      'compare_tray_player_removed',
      'compare_tray_full_rejected',
      'compare_tray_cleared',
    ]);

    // R740: New set-piece, tactical war room, role weight, command palette, training schedule, and league report handoff tiles
    assertR714TrendsTile(
      'fm27-command-palette-by-category',
      ['command_palette_item_selected'],
      ['category'],
    );
    assertR714TrendsTile('fm27-training-schedule-import-reliability', [
      'training_schedule_imported',
      'training_schedule_import_failed',
    ]);
    assertR714TrendsTile(
      'fm27-league-report-analyst-handoffs-by-kind',
      ['league_report_analyst_handoff'],
      ['kind'],
    );
    assertR714TrendsTile('fm27-set-piece-fmf-roundtrip', [
      'set_piece_fmf_exported',
      'set_piece_fmf_export_failed',
      'set_piece_fmf_imported',
      'set_piece_fmf_import_failed',
    ]);
    assertR714TrendsTile(
      'fm27-set-piece-fmf-import-failures-by-reason',
      ['set_piece_fmf_import_failed'],
      ['reason'],
    );
    assertR714TrendsTile('fm27-set-piece-editor-adoption', [
      'set_piece_audit_routine_switched',
      'set_piece_audit_loaded',
      'set_piece_variant_cloned',
      'set_piece_variant_deleted',
      'set_piece_category_reset',
      'set_piece_routine_edited',
      'set_piece_throw_in_style_changed',
    ]);
    assertR714TrendsTile('fm27-tactics-war-room-r717-adoption', [
      'tactics_ball_sim_toggled',
      'tactics_zone_grid_toggled',
      'role_weight_editor_opened',
      'role_weight_profile_selected',
      'role_weight_profile_created',
      'role_weight_profile_saved',
      'role_weight_profile_reset',
      'role_weight_profile_deleted',
    ]);
    assertR714TrendsTile('fm27-role-weight-profile-json-reliability', [
      'role_weight_profile_exported',
      'role_weight_profile_export_failed',
      'role_weight_profile_imported',
      'role_weight_profile_import_failed',
    ]);

    // R740: Updated existing tiles include new failure/adoption series & descriptions
    const shareTile = tileRefs.find((t) => t.slug === 'fm27-share-links-shared-vs-converted');
    assert.ok(shareTile?.events.includes('share_link_failed'));
    const analystTile = tileRefs.find((t) => t.slug === 'fm27-ai-analyst-reliability');
    assert.ok(analystTile?.events.includes('analyst_request_aborted'));
    const debriefTile = tileRefs.find((t) => t.slug === 'fm27-ai-match-debrief-reliability');
    assert.ok(debriefTile?.events.includes('ai_match_debrief_incomplete'));
    const retentionTile = tileRefs.find((t) => t.slug === 'fm27-retention-feature-adoption');
    assert.ok(retentionTile?.events.includes('captaincy_audit_analyst_handoff'));
    const leagueViewsTile = primary.tiles.find(
      (t) => t.slug === 'fm27-retention-league-views-by-mode',
    );
    assert.match(leagueViewsTile?.description ?? '', /bargain_markets/);
    assert.match(leagueViewsTile?.description ?? '', /player_leaders/);
    assertR714TrendsTile('fm27-retention-player-leaders-engagement', [
      'league_player_leaders_filtered',
      'league_player_leaders_drilldown',
    ]);
    const fullSyncTile = primary.tiles.find((t) => t.slug === 'fm27-full-sync-cta-by-source');
    assert.match(fullSyncTile?.description ?? '', /club_governance/);
    const storageTile = primary.tiles.find(
      (t) => t.slug === 'fm27-storage-write-failures-by-store',
    );
    assert.match(storageTile?.description ?? '', /role_weight_profiles/);
    assert.match(storageTile?.description ?? '', /transfer_plan/);

    // R797/R905: Window Transfer Planner, Finance Sandbox, Shortlist Realism, Future Contracts, and Loan Strategy drill-downs
    assertR714TrendsTile('fm27-window-transfer-planner-adoption', [
      'window_transfer_plan_auto_built',
      'window_transfer_plan_alternative_picked',
      'window_transfer_plan_exits_toggled',
      'window_transfer_plan_exported',
      'window_transfer_plan_finances_opened',
      'transfer_plan_move_added',
    ]);
    assertR714TrendsTile('fm27-wage-audit-and-finance-scenarios', [
      'wage_audit_tab_changed',
      'wage_audit_player_selected',
      'finance_scenario_projected',
    ]);
    assert.ok(
      typeof spec.unplottedEvents?.finance_scenario_reset === 'string' &&
        spec.unplottedEvents.finance_scenario_reset.length > 0,
      'Expected finance_scenario_reset to be registered in unplottedEvents',
    );
    assertR714TrendsTile('fm27-shortlist-realism-and-loan-drilldowns', [
      'shortlist_realism_filter_changed',
      'loan_strategy_drilldown_clicked',
    ]);
    const retentionFeatureTile = primary.tiles.find(
      (t) => t.slug === 'fm27-retention-feature-adoption',
    );
    assert.match(retentionFeatureTile?.description ?? '', /future_contract/);
    assert.match(retentionFeatureTile?.description ?? '', /youth_intake_radar_scope_changed/);
    assert.match(retentionFeatureTile?.description ?? '', /youth_intake_radar_filtered/);

    // R798: Youth Intake Radar, Squad Progression controls, and Season Recap workflow tiles
    assertR714TrendsTile(
      'fm27-youth-intake-radar-by-scope',
      ['youth_intake_radar_scope_changed'],
      ['scope'],
    );
    assertR714TrendsTile(
      'fm27-youth-intake-radar-availability',
      ['youth_intake_radar_scope_changed'],
      ['worldwide_available'],
    );
    assertR714TrendsTile(
      'fm27-squad-progression-controls',
      ['squad_progression_controls_changed'],
      ['control'],
    );
    assertR714TrendsTile('fm27-workflow-chronicle', [
      'chronicle_chapter_created',
      'chronicle_chapter_saved',
      'chronicle_scope_changed',
      'chronicle_spell_filter_changed',
    ]);
    assertR714TrendsTile(
      'fm27-chronicle-exports-by-scope',
      ['report_exported'],
      ['chronicle_scope'],
    );
    assertR714TrendsTile('fm27-workflow-season-recap', [
      'season_recap_tab_changed',
      'best_xi_lab_interacted',
      'season_recap_grades_filtered',
      'season_recap_spotlight_interacted',
      'season_recap_turning_points_interacted',
      'season_recap_chart_interacted',
    ]);
    assert.ok(
      typeof spec.unplottedEvents?.squad_progression_snapshots_cleared === 'string' &&
        spec.unplottedEvents.squad_progression_snapshots_cleared.length > 0,
      'Expected squad_progression_snapshots_cleared to be registered in unplottedEvents',
    );

    // R796: Release-cohort app_version breakdown tiles, server $ai_generation tile, and distinct_id server exclusion
    assertR714TrendsTile('fm27-sessions-by-app-version', ['session_started'], ['app_version']);
    assertR714TrendsTile(
      'fm27-activation-imports-by-app-version',
      ['fm_save_imported', 'squad_view_imported'],
      ['app_version'],
    );
    assertR714TrendsTile(
      'fm27-server-ai-generation-by-app-version',
      ['$ai_generation', '$ai_generation'],
      ['app_version'],
    );

    // R837: Opponent Conquest Dex & Manager Action Radar managed tiles + low-signal unplotted events
    assertR714TrendsTile('fm27-opponent-conquest-dex-adoption', [
      'conquest_dex_controls_changed',
      'conquest_dex_opponent_filter_changed',
    ]);
    assertR714TrendsTile('fm27-match-log-personalization-adoption', [
      'match_log_saved_table_action',
      'match_log_manager_note_updated',
    ]);
    assertR714TrendsTile('fm27-manager-action-radar-adoption', [
      'action_radar_alert_clicked',
      'action_radar_analyst_handoff',
      'action_radar_alert_dismissed',
    ]);
    for (const unplotted of [
      'action_radar_filtered',
      'action_radar_panel_toggled',
      'action_radar_dismissed_restored',
    ] as const) {
      assert.ok(
        typeof spec.unplottedEvents?.[unplotted] === 'string' &&
          spec.unplottedEvents[unplotted].length > 0,
        `Expected ${unplotted} to be registered in unplottedEvents`,
      );
    }

    // R848: Tactics Blueprint, Matchday Companion, Formation Fit & Preset Instructions managed tiles + destructive reset unplotted events
    assertR714TrendsTile('fm27-tactics-blueprint-adoption', [
      'tactics_blueprint_toggled',
      'tactics_blueprint_action',
      'play_vs_instructions_handoff',
    ]);
    assertR714TrendsTile('fm27-tactics-matchday-companion-adoption', [
      'tactics_companion_mode_toggled',
      'tactics_companion_wake_lock_toggled',
      'tactics_companion_checklist_toggled',
    ]);
    assertR714TrendsTile('fm27-tactics-fit-and-preset-instructions-adoption', [
      'tactics_fit_drawer_toggled',
      'tactics_fit_view_changed',
      'tactics_fit_shape_applied',
      'tactics_preset_instructions_updated',
    ]);
    for (const unplotted of [
      'tactics_blueprint_overrides_reset',
      'tactics_companion_checklist_reset',
      'tactics_preset_instructions_reset',
    ] as const) {
      assert.ok(
        typeof spec.unplottedEvents?.[unplotted] === 'string' &&
          spec.unplottedEvents[unplotted].length > 0,
        `Expected ${unplotted} to be registered in unplottedEvents`,
      );
    }

    // Squad List & Charts interaction telemetry tiles
    assertR714TrendsTile('fm27-squad-list-engagement', [
      'squad_list_controls_changed',
      'squad_list_filtered',
      'squad_list_columns_changed',
    ]);
    assertR714TrendsTile('fm27-squad-charts-engagement', [
      'squad_scatter_interacted',
      'squad_planner_interacted',
      'player_chart_inspected',
    ]);

    const aiGenTile = primary.tiles.find(
      (t) => t.slug === 'fm27-server-ai-generation-by-app-version',
    );
    assert.ok(aiGenTile, 'Missing fm27-server-ai-generation-by-app-version tile');
    const aiGenSeries = aiGenTile.query.source.series as Array<Record<string, unknown>>;
    assert.equal(aiGenSeries.length, 2);
    assert.equal(aiGenSeries[0]?.event, '$ai_generation');
    assert.equal(aiGenSeries[1]?.event, '$ai_generation');
    const aiErrorProps = Array.isArray(aiGenSeries[1]?.properties)
      ? (aiGenSeries[1].properties as Array<Record<string, unknown>>)
      : [];
    assert.equal(
      aiErrorProps.some(
        (prop) =>
          prop.key === '$ai_is_error' &&
          prop.value === true &&
          prop.operator === 'exact' &&
          prop.type === 'event',
      ),
      true,
      'Server AI error series must filter $ai_is_error = true',
    );

    // Every user-facing tile excludes distinct_id = fm27-command-hub-server
    for (const tile of primary.tiles) {
      if (tile.slug === 'fm27-server-ai-generation-by-app-version') continue;
      const sourceProps = Array.isArray(tile.query.source.properties)
        ? (tile.query.source.properties as Array<Record<string, unknown>>)
        : [];
      const excludesServer = sourceProps.some(
        (prop) =>
          prop.key === 'distinct_id' &&
          prop.value === 'fm27-command-hub-server' &&
          prop.operator === 'is_not' &&
          prop.type === 'event',
      );
      assert.equal(
        excludesServer,
        true,
        `User-facing tile "${tile.slug}" must exclude distinct_id = fm27-command-hub-server`,
      );
    }
  });

  test('rejects unknown events and unknown breakdown properties', () => {
    const base = loadDashboardSpec(DEFAULT_POSTHOG_SPEC_PATH, REPO_ROOT) as DashboardSpec;

    const unknownEventSpec = cloneSpec(base);
    const tile0 = unknownEventSpec.dashboards[0].tiles[2];
    (tile0.query.source.series as Array<Record<string, unknown>>)[0].event =
      'nonexistent_custom_event';
    const unknownEventResult = validateDashboardSpecAgainstCatalog(
      unknownEventSpec,
      ANALYTICS_EVENT_CATALOG,
    );
    assert.equal(unknownEventResult.valid, false);
    assert.ok(
      unknownEventResult.errors.some((msg) => msg.includes('nonexistent_custom_event')),
      `Expected unknown event error, got: ${unknownEventResult.errors.join('; ')}`,
    );

    const unknownPropSpec = cloneSpec(base);
    const navTile = unknownPropSpec.dashboards[0].tiles.find(
      (t) => t.slug === 'fm27-navigation-sections-viewed',
    );
    assert.ok(navTile);
    (
      navTile.query.source.breakdownFilter as { breakdowns: Array<{ property: string }> }
    ).breakdowns[0].property = 'not_in_catalog';
    const unknownPropResult = validateDashboardSpecAgainstCatalog(
      unknownPropSpec,
      ANALYTICS_EVENT_CATALOG,
    );
    assert.equal(unknownPropResult.valid, false);
    assert.ok(
      unknownPropResult.errors.some((msg) => msg.includes('not_in_catalog')),
      `Expected unknown breakdown property error, got: ${unknownPropResult.errors.join('; ')}`,
    );

    // R796: Unknown server $ai_generation breakdown and filter properties are still rejected
    const unknownServerBreakdownSpec = cloneSpec(base);
    const aiTileA = unknownServerBreakdownSpec.dashboards[0].tiles.find(
      (t) => t.slug === 'fm27-server-ai-generation-by-app-version',
    );
    assert.ok(aiTileA);
    (
      aiTileA.query.source.breakdownFilter as { breakdowns: Array<{ property: string }> }
    ).breakdowns[0].property = '$ai_input';
    const unknownServerBreakdownResult = validateDashboardSpecAgainstCatalog(
      unknownServerBreakdownSpec,
      ANALYTICS_EVENT_CATALOG,
    );
    assert.equal(unknownServerBreakdownResult.valid, false);
    assert.ok(
      unknownServerBreakdownResult.errors.some((msg) => msg.includes('$ai_input')),
      `Expected unknown server breakdown property error, got: ${unknownServerBreakdownResult.errors.join('; ')}`,
    );

    const unknownServerFilterSpec = cloneSpec(base);
    const aiTileB = unknownServerFilterSpec.dashboards[0].tiles.find(
      (t) => t.slug === 'fm27-server-ai-generation-by-app-version',
    );
    assert.ok(aiTileB);
    (
      (aiTileB.query.source.series as Array<Record<string, unknown>>)[1].properties as Array<
        Record<string, unknown>
      >
    )[0].key = '$ai_output_choices';
    const unknownServerFilterResult = validateDashboardSpecAgainstCatalog(
      unknownServerFilterSpec,
      ANALYTICS_EVENT_CATALOG,
    );
    assert.equal(unknownServerFilterResult.valid, false);
    assert.ok(
      unknownServerFilterResult.errors.some((msg) => msg.includes('$ai_output_choices')),
      `Expected unknown server filter property error, got: ${unknownServerFilterResult.errors.join('; ')}`,
    );
  });

  test('rejects disabled cookieless events ($pageview, $autocapture, $screen) and person-based RetentionQuery', () => {
    const base = loadDashboardSpec(DEFAULT_POSTHOG_SPEC_PATH, REPO_ROOT) as DashboardSpec;

    for (const forbiddenEvent of ['$pageview', '$autocapture', '$screen']) {
      const badSpec = cloneSpec(base);
      const tile = badSpec.dashboards[0].tiles[2];
      (tile.query.source.series as Array<Record<string, unknown>>)[0].event = forbiddenEvent;
      const result = validateDashboardSpecAgainstCatalog(badSpec, ANALYTICS_EVENT_CATALOG);
      assert.equal(result.valid, false, `Expected ${forbiddenEvent} to be rejected`);
      assert.ok(
        result.errors.some((msg) => msg.includes(forbiddenEvent)),
        `Expected error mentioning ${forbiddenEvent}, got: ${result.errors.join('; ')}`,
      );
    }

    const retentionSpec = cloneSpec(base);
    retentionSpec.dashboards[0].tiles[6].query = {
      kind: 'InsightVizNode',
      source: {
        kind: 'RetentionQuery',
        retentionFilter: {
          targetEntity: { id: 'session_started', type: 'events' },
          returningEntity: { id: 'session_started', type: 'events' },
        },
      },
    };
    const retentionResult = validateDashboardSpecAgainstCatalog(
      retentionSpec,
      ANALYTICS_EVENT_CATALOG,
    );
    assert.equal(retentionResult.valid, false, 'Expected RetentionQuery to be rejected');
    assert.ok(
      retentionResult.errors.some((msg) => msg.includes('RetentionQuery')),
      `Expected RetentionQuery error, got: ${retentionResult.errors.join('; ')}`,
    );
  });

  test('rejects specs that attempt to modify preserved dashboard 1215047', () => {
    const badSpec = cloneSpec(
      loadDashboardSpec(DEFAULT_POSTHOG_SPEC_PATH, REPO_ROOT) as DashboardSpec,
    );
    badSpec.legacyDashboards?.push({
      id: 1215047,
      name: 'Analytics basics (wizard)',
      action: 'archive',
    });
    const result = validateDashboardSpecAgainstCatalog(badSpec, ANALYTICS_EVENT_CATALOG);
    assert.equal(result.valid, false);
    assert.ok(result.errors.some((msg) => msg.includes('1215047')));
  });

  test('R740: bidirectional catalog coverage gate rejects unplotted catalog events, unknown allowlist entries, duplicates, and invalid unplottedEvents shapes', () => {
    const base = loadDashboardSpec(DEFAULT_POSTHOG_SPEC_PATH, REPO_ROOT) as DashboardSpec;

    // 1. Catalog event neither plotted nor in unplottedEvents -> rejected
    const missingFromSpec = cloneSpec(base);
    delete missingFromSpec.unplottedEvents?.all_data_cleared;
    const missingResult = validateDashboardSpecAgainstCatalog(
      missingFromSpec,
      ANALYTICS_EVENT_CATALOG,
    );
    assert.equal(missingResult.valid, false);
    assert.ok(
      missingResult.errors.some((msg) => msg.includes('all_data_cleared')),
      `Expected unplotted catalog event error, got: ${missingResult.errors.join('; ')}`,
    );

    // 2. Unknown event in unplottedEvents -> rejected
    const unknownAllowlisted = cloneSpec(base);
    unknownAllowlisted.unplottedEvents = {
      ...(unknownAllowlisted.unplottedEvents ?? {}),
      totally_fake_event: 'Should be rejected',
    };
    const unknownResult = validateDashboardSpecAgainstCatalog(
      unknownAllowlisted,
      ANALYTICS_EVENT_CATALOG,
    );
    assert.equal(unknownResult.valid, false);
    assert.ok(
      unknownResult.errors.some((msg) => msg.includes('totally_fake_event')),
      `Expected unknown unplottedEvents entry error, got: ${unknownResult.errors.join('; ')}`,
    );

    // 3. Event both plotted in a tile AND listed in unplottedEvents -> rejected
    const duplicateEntry = cloneSpec(base);
    duplicateEntry.unplottedEvents = {
      ...(duplicateEntry.unplottedEvents ?? {}),
      section_viewed: 'Duplicate entry',
    };
    const duplicateResult = validateDashboardSpecAgainstCatalog(
      duplicateEntry,
      ANALYTICS_EVENT_CATALOG,
    );
    assert.equal(duplicateResult.valid, false);
    assert.ok(
      duplicateResult.errors.some((msg) => msg.includes('section_viewed')),
      `Expected duplicate plotted+unplotted error, got: ${duplicateResult.errors.join('; ')}`,
    );

    // 4. Empty reason string in unplottedEvents -> rejected
    const emptyReason = cloneSpec(base);
    if (emptyReason.unplottedEvents) {
      emptyReason.unplottedEvents.all_data_cleared = '   ';
    }
    const emptyReasonResult = validateDashboardSpecAgainstCatalog(
      emptyReason,
      ANALYTICS_EVENT_CATALOG,
    );
    assert.equal(emptyReasonResult.valid, false);
    assert.ok(
      emptyReasonResult.errors.some((msg) => msg.includes('non-empty reason string')),
      `Expected empty reason error, got: ${emptyReasonResult.errors.join('; ')}`,
    );

    // 5. Invalid unplottedEvents shape (array instead of plain object) -> rejected
    const badShape = cloneSpec(base) as unknown as Record<string, unknown>;
    badShape.unplottedEvents = ['all_data_cleared'];
    const badShapeResult = validateDashboardSpecAgainstCatalog(badShape, ANALYTICS_EVENT_CATALOG);
    assert.equal(badShapeResult.valid, false);
    assert.ok(
      badShapeResult.errors.some((msg) => msg.includes('`unplottedEvents` must be a JSON object')),
      `Expected invalid shape error, got: ${badShapeResult.errors.join('; ')}`,
    );
  });

  test('preserves strict cookieless PostHog privacy configuration in src/utils/telemetry.ts', () => {
    const telemetrySource = readFileSync(resolve(REPO_ROOT, 'src/utils/telemetry.ts'), 'utf8');
    assert.match(telemetrySource, /autocapture:\s*false/);
    assert.match(telemetrySource, /capture_pageview:\s*false/);
    assert.match(telemetrySource, /capture_pageleave:\s*false/);
    assert.match(telemetrySource, /persistence:\s*'sessionStorage'/);
    assert.match(telemetrySource, /person_profiles:\s*'never'/);
  });
});

describe('PostHog dashboard sync CLI & idempotency (R494)', () => {
  test('normalizePostHogAppHost converts ingestion hosts to REST API app hosts', () => {
    assert.equal(normalizePostHogAppHost('https://eu.i.posthog.com'), 'https://eu.posthog.com');
    assert.equal(normalizePostHogAppHost('https://us.i.posthog.com/'), 'https://us.posthog.com');
    assert.equal(normalizePostHogAppHost('https://eu.posthog.com'), 'https://eu.posthog.com');
  });

  test('parseSyncArgs defaults to --dry-run and rejects conflicting flags', () => {
    assert.equal(parseSyncArgs([]).mode, 'dry-run');
    assert.equal(parseSyncArgs(['--dry-run']).mode, 'dry-run');
    assert.equal(parseSyncArgs(['--apply']).mode, 'apply');
    assert.throws(() => parseSyncArgs(['--dry-run', '--apply']), /not both/);
    assert.throws(() => parseSyncArgs(['--unknown-flag']), /Unknown argument/);
  });

  test('CLI --dry-run validates spec and prints planned operations with zero network writes', () => {
    const result = spawnSync(
      process.execPath,
      ['scripts/sync-posthog-dashboards.mjs', '--dry-run'],
      {
        cwd: REPO_ROOT,
        encoding: 'utf8',
        env: {
          ...process.env,
          POSTHOG_PERSONAL_API_KEY: '',
        },
      },
    );
    assert.equal(result.status, 0, `CLI exited ${result.status}: ${result.stderr}`);
    assert.match(result.stdout, /PostHog dashboard sync \(dry-run\)/);
    assert.match(result.stdout, /Host: https:\/\/eu\.posthog\.com/);
    assert.match(result.stdout, /Project: 401618/);
    assert.match(result.stdout, /Network writes: 0/);
    assert.match(result.stdout, /\[upsert-dashboard\]/);
    assert.match(result.stdout, /\[pin-dashboard\]/);
    assert.match(result.stdout, /\[upsert-insight\]/);
    assert.match(result.stdout, /\[unpin-dashboard\].*1215017/);
    assert.match(result.stdout, /\[preserve-dashboard\].*1215047/);
    for (const slug of [
      'fm27-import-failures-fm-save-by-reason',
      'fm27-import-failures-squad-view-by-reason',
      'fm27-squad-view-imports-from-demo',
      'fm27-squad-view-imports-by-destination',
      'fm27-pwa-install-lifecycle',
      'fm27-pwa-install-prompt-outcomes',
      'fm27-pwa-standalone-sessions',
      'fm27-share-links-shared-vs-converted',
      'fm27-share-link-conversions-by-mode',
      'fm27-share-link-conversions-by-action',
      'fm27-hub-panels-viewed',
      'fm27-journey-diff-cta-funnel',
      'fm27-journey-engagement',
      'fm27-ai-analyst-reliability',
      'fm27-ai-analyst-failures-by-reason',
      'fm27-ai-match-debrief-reliability',
      'fm27-ai-journey-briefing-reliability',
      'fm27-workflow-tactics',
      'fm27-workflow-recruitment',
      'fm27-workflow-chronicle',
      'fm27-workflow-season-recap',
      'fm27-workflow-league-report',
      'fm27-workflow-staff-contracts',
      'fm27-full-sync-cta-by-source',
      'fm27-navigation-subtabs-by-workspace',
      'fm27-navigation-subtabs-by-subtab',
      'fm27-retention-league-views-by-mode',
      'fm27-retention-player-leaders-engagement',
      'fm27-retention-feature-adoption',
      'fm27-youth-intake-radar-by-scope',
      'fm27-youth-intake-radar-availability',
      'fm27-squad-progression-controls',
      'fm27-window-transfer-planner-adoption',
      'fm27-shortlist-realism-and-loan-drilldowns',
      'fm27-save-library-lifecycle',
      'fm27-partial-recovery-lifecycle',
      'fm27-partial-recovery-outcomes',
      'fm27-campaign-backup-lifecycle',
      'fm27-report-export-lifecycle',
      'fm27-storage-write-failures-by-store',
      'fm27-compare-tray-adoption',
      'fm27-command-palette-by-category',
      'fm27-training-schedule-import-reliability',
      'fm27-league-report-analyst-handoffs-by-kind',
      'fm27-set-piece-fmf-roundtrip',
      'fm27-set-piece-fmf-import-failures-by-reason',
      'fm27-set-piece-editor-adoption',
      'fm27-tactics-war-room-r717-adoption',
      'fm27-role-weight-profile-json-reliability',
      'fm27-sessions-by-app-version',
      'fm27-activation-imports-by-app-version',
      'fm27-server-ai-generation-by-app-version',
    ]) {
      assert.ok(
        result.stdout.includes(slug),
        `Expected --dry-run output to list new tile slug "${slug}"`,
      );
    }
  });

  test('posthog-dashboard-sync.yml workflow automates dry-run and secret-gated apply on main and workflow_dispatch (R562)', () => {
    const workflow = readFileSync(
      resolve(REPO_ROOT, '.github/workflows/posthog-dashboard-sync.yml'),
      'utf8',
    );
    assert.match(workflow, /branches:\s*\[main\]/);
    assert.match(workflow, /config\/posthog-dashboards\.json/);
    assert.match(workflow, /scripts\/sync-posthog-dashboards\.mjs/);
    assert.match(workflow, /scripts\/lib\/posthog-dashboard-spec\.mjs/);
    assert.match(workflow, /workflow_dispatch:/);
    assert.match(workflow, /dry_run:/);
    assert.match(workflow, /type:\s*boolean/);
    assert.match(workflow, /contents:\s*read/);
    assert.doesNotMatch(workflow, /contents:\s*write/);
    assert.match(workflow, /node-version-file:\s*['"]\.nvmrc['"]/);
    assert.match(workflow, /npm run posthog:sync -- --dry-run/);
    assert.match(workflow, /npm run posthog:sync -- --apply/);
    assert.match(workflow, /secrets\.POSTHOG_PERSONAL_API_KEY/);
    assert.match(workflow, /GITHUB_STEP_SUMMARY/);
  });

  test('--apply fails clearly when POSTHOG_PERSONAL_API_KEY is missing without calling fetch', async () => {
    let fetchCalls = 0;
    const fakeFetch = (async () => {
      fetchCalls += 1;
      return new Response('{}', { status: 200 });
    }) as typeof fetch;

    await assert.rejects(
      () =>
        syncPostHogDashboards({
          mode: 'apply',
          apiKey: '',
          cwd: REPO_ROOT,
          fetchImpl: fakeFetch,
        }),
      /Missing POSTHOG_PERSONAL_API_KEY/,
    );
    assert.equal(fetchCalls, 0);
  });

  test('--apply creates on first run and updates in place on second run while unpinning 1215017 and preserving 1215047', async () => {
    let nextDashboardId = 2000001;
    let nextInsightId = 9000001;
    const dashboards = new Map<number, Record<string, unknown>>([
      [
        1215017,
        {
          id: 1215017,
          name: 'Your starter dashboard',
          pinned: true,
          deleted: false,
          tags: [],
        },
      ],
      [
        1215047,
        {
          id: 1215047,
          name: 'Analytics basics (wizard)',
          pinned: false,
          deleted: false,
          tags: ['wizard'],
        },
      ],
    ]);
    const insights = new Map<number, Record<string, unknown>>();
    const touchedUrls: Array<{ method: string; url: string }> = [];

    const mockFetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const method = init?.method ?? 'GET';
      touchedUrls.push({ method, url });
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;

      if (method === 'GET' && url.includes('/dashboards/')) {
        return new Response(
          JSON.stringify({ results: Array.from(dashboards.values()), next: null }),
          { status: 200 },
        );
      }
      if (method === 'GET' && url.includes('/insights/')) {
        return new Response(
          JSON.stringify({ results: Array.from(insights.values()), next: null }),
          { status: 200 },
        );
      }
      if (method === 'POST' && url.endsWith('/dashboards/')) {
        const id = nextDashboardId++;
        const record = { id, deleted: false, ...body };
        dashboards.set(id, record);
        return new Response(JSON.stringify(record), { status: 201 });
      }
      if (method === 'PATCH' && /\/dashboards\/(\d+)\/$/.test(url)) {
        const match = url.match(/\/dashboards\/(\d+)\/$/);
        const id = Number(match?.[1]);
        const current = dashboards.get(id);
        assert.ok(current, `Unexpected PATCH for missing dashboard ${id}`);
        const updated = { ...current, ...body };
        dashboards.set(id, updated);
        return new Response(JSON.stringify(updated), { status: 200 });
      }
      if (method === 'POST' && url.endsWith('/insights/')) {
        const id = nextInsightId++;
        const record = { id, deleted: false, ...body };
        insights.set(id, record);
        return new Response(JSON.stringify(record), { status: 201 });
      }
      if (method === 'PATCH' && /\/insights\/(\d+)\/$/.test(url)) {
        const match = url.match(/\/insights\/(\d+)\/$/);
        const id = Number(match?.[1]);
        const current = insights.get(id);
        assert.ok(current, `Unexpected PATCH for missing insight ${id}`);
        const updated = { ...current, ...body };
        insights.set(id, updated);
        return new Response(JSON.stringify(updated), { status: 200 });
      }
      throw new Error(`Unhandled mock fetch: ${method} ${url}`);
    }) as typeof fetch;

    const spec = loadDashboardSpec(DEFAULT_POSTHOG_SPEC_PATH, REPO_ROOT) as DashboardSpec;
    const expectedTileCount = spec.dashboards[0].tiles.length;

    // First run: creates managed dashboard + all tiles + unpins 1215017
    const firstRun = await syncPostHogDashboards({
      mode: 'apply',
      apiKey: 'phx_test_personal_key',
      cwd: REPO_ROOT,
      fetchImpl: mockFetch,
    });
    assert.equal(firstRun.mode, 'apply');
    assert.equal(firstRun.networkWrites, 1 + expectedTileCount + 1);
    assert.equal(dashboards.size, 3);
    assert.equal(insights.size, expectedTileCount);
    assert.equal(dashboards.get(2000001)?.pinned, true);
    assert.equal(dashboards.get(1215017)?.pinned, false);
    assert.equal(dashboards.get(1215047)?.deleted, false);
    assert.equal(
      touchedUrls.some((req) => req.url.includes('/dashboards/1215047/')),
      false,
      'Preserved dashboard 1215047 must never be mutated',
    );

    // Second run: updates in place with zero duplicates and skips already-unpinned 1215017
    const secondRun = await syncPostHogDashboards({
      mode: 'apply',
      apiKey: 'phx_test_personal_key',
      cwd: REPO_ROOT,
      fetchImpl: mockFetch,
    });
    assert.equal(dashboards.size, 3, 'Second run must not create duplicate dashboards');
    assert.equal(insights.size, expectedTileCount, 'Second run must not create duplicate insights');
    assert.equal(secondRun.networkWrites, 1 + expectedTileCount);
    assert.ok(
      secondRun.operations.some((op) => op.action === 'update-dashboard' && op.id === 2000001),
    );
    assert.ok(
      secondRun.operations.some((op) => op.action === 'unpin-dashboard-noop' && op.id === 1215017),
    );
  });

  test('R849: covers recruitment dossier/DNA and mentoring/training audit tiles, unplottedEvents, and expanded storage_write_failed stores', () => {
    const spec = loadDashboardSpec(DEFAULT_POSTHOG_SPEC_PATH, REPO_ROOT) as DashboardSpec;
    const primary = spec.dashboards.find((d) => d.slug === 'fm27-activation-retention');
    assert.ok(primary);

    const recruitmentTile = primary.tiles.find(
      (t) => t.slug === 'fm27-recruitment-dossier-and-dna-adoption',
    );
    assert.ok(recruitmentTile, 'Expected recruitment dossier/DNA tile');
    assert.deepEqual(extractTileQueryReferences(recruitmentTile.query).events, [
      'scout_dossier_tab_changed',
      'scout_dossier_analyst_handoff',
      'similar_replacement_action',
      'agent_quote_saved',
      'club_dna_weights_updated',
    ]);

    const mentoringTile = primary.tiles.find(
      (t) => t.slug === 'fm27-mentoring-editor-and-training-audit-adoption',
    );
    assert.ok(mentoringTile, 'Expected mentoring editor & training audit tile');
    assert.deepEqual(extractTileQueryReferences(mentoringTile.query).events, [
      'mentoring_plan_saved',
      'mentoring_plan_edited',
      'mentoring_plan_copied',
      'mentoring_plan_analyst_handoff',
      'training_audit_filtered',
    ]);

    for (const tile of [recruitmentTile, mentoringTile]) {
      const props = tile.query.source.properties as Array<Record<string, unknown>>;
      assert.ok(
        props.some(
          (p) =>
            p.key === 'distinct_id' &&
            p.value === 'fm27-command-hub-server' &&
            p.operator === 'is_not',
        ),
        `Tile "${tile.slug}" must exclude fm27-command-hub-server`,
      );
    }

    assert.ok(spec.unplottedEvents?.similar_replacements_filtered);
    assert.ok(spec.unplottedEvents?.agent_quote_cleared);
    assert.ok(spec.unplottedEvents?.mentoring_plan_reset);

    const storageTile = primary.tiles.find(
      (t) => t.slug === 'fm27-storage-write-failures-by-store',
    );
    assert.ok(storageTile?.description?.includes('shortlist_agent_quotes'));
    assert.ok(storageTile?.description?.includes('club_dna_weights'));
    assert.ok(storageTile?.description?.includes('mentoring_plan'));
  });

  test('covers report exports by kind, onboarding help interactions, and upload friction tiles on fm27-activation-retention', () => {
    const spec = loadDashboardSpec(DEFAULT_POSTHOG_SPEC_PATH, REPO_ROOT) as DashboardSpec;
    const result = validateDashboardSpecAgainstCatalog(spec, ANALYTICS_EVENT_CATALOG);
    assert.equal(result.valid, true, `Spec validation errors:\n${result.errors.join('\n')}`);

    const primary = spec.dashboards.find((d) => d.slug === 'fm27-activation-retention');
    assert.ok(primary);

    const exportByKindTile = primary.tiles.find((t) => t.slug === 'fm27-report-exports-by-kind');
    assert.ok(exportByKindTile, 'Expected fm27-report-exports-by-kind tile');
    const exportRefs = extractTileQueryReferences(exportByKindTile.query);
    assert.deepEqual(exportRefs.events, ['report_exported', 'report_export_failed']);
    assert.ok(exportRefs.breakdowns.includes('report_kind'));

    const onboardingHelpTile = primary.tiles.find(
      (t) => t.slug === 'fm27-onboarding-help-interactions-by-action',
    );
    assert.ok(onboardingHelpTile, 'Expected fm27-onboarding-help-interactions-by-action tile');
    const onboardingRefs = extractTileQueryReferences(onboardingHelpTile.query);
    assert.deepEqual(onboardingRefs.events, ['onboarding_help_interacted']);
    assert.ok(onboardingRefs.breakdowns.includes('action'));

    const uploadFrictionTile = primary.tiles.find(
      (t) => t.slug === 'fm27-upload-friction-events-by-action',
    );
    assert.ok(uploadFrictionTile, 'Expected fm27-upload-friction-events-by-action tile');
    const uploadRefs = extractTileQueryReferences(uploadFrictionTile.query);
    assert.deepEqual(uploadRefs.events, ['upload_friction_event']);
    assert.ok(uploadRefs.breakdowns.includes('action'));
  });

  test('covers Batch 2 player detail, shortlist, compare, knowledge base/playbook, and market/formation tiles', () => {
    const spec = loadDashboardSpec(DEFAULT_POSTHOG_SPEC_PATH, REPO_ROOT) as DashboardSpec;
    const result = validateDashboardSpecAgainstCatalog(spec, ANALYTICS_EVENT_CATALOG);
    assert.equal(result.valid, true, `Spec validation errors:\n${result.errors.join('\n')}`);

    const primary = spec.dashboards.find((d) => d.slug === 'fm27-activation-retention');
    assert.ok(primary);

    const playerDetailTile = primary.tiles.find((t) => t.slug === 'fm27-player-detail-tabs');
    assert.ok(playerDetailTile, 'Expected fm27-player-detail-tabs tile');
    const playerDetailRefs = extractTileQueryReferences(playerDetailTile.query);
    assert.deepEqual(playerDetailRefs.events, ['player_detail_tab_changed']);
    assert.ok(playerDetailRefs.breakdowns.includes('tab'));

    const shortlistMembershipTile = primary.tiles.find(
      (t) => t.slug === 'fm27-shortlist-membership-activity',
    );
    assert.ok(shortlistMembershipTile, 'Expected fm27-shortlist-membership-activity tile');
    assert.deepEqual(extractTileQueryReferences(shortlistMembershipTile.query).events, [
      'recruitment_shortlist_players_added',
      'recruitment_shortlist_players_removed',
    ]);

    const compareWorkflowTile = primary.tiles.find(
      (t) => t.slug === 'fm27-compare-workflow-adoption',
    );
    assert.ok(compareWorkflowTile, 'Expected fm27-compare-workflow-adoption tile');
    assert.deepEqual(extractTileQueryReferences(compareWorkflowTile.query).events, [
      'compare_sheet_opened',
      'compare_view_tab_changed',
      'compare_third_slot_changed',
      'compare_analyst_handoff',
    ]);

    const knowledgeBasePlaybookTile = primary.tiles.find(
      (t) => t.slug === 'fm27-knowledge-base-and-playbook-adoption',
    );
    assert.ok(knowledgeBasePlaybookTile, 'Expected fm27-knowledge-base-and-playbook-adoption tile');
    assert.deepEqual(extractTileQueryReferences(knowledgeBasePlaybookTile.query).events, [
      'knowledge_base_tab_changed',
      'knowledge_base_filtered',
      'knowledge_base_replacement_jumped',
      'personal_playbook_activated',
      'personal_playbook_editor_opened',
      'personal_playbook_saved',
    ]);

    const marketFormationsTile = primary.tiles.find(
      (t) => t.slug === 'fm27-market-exploration-and-formations',
    );
    assert.ok(marketFormationsTile, 'Expected fm27-market-exploration-and-formations tile');
    assert.deepEqual(extractTileQueryReferences(marketFormationsTile.query).events, [
      'shortlist_market_lens_changed',
      'staff_hire_targets_filtered',
      'job_market_filtered',
      'job_market_vacancy_selected',
      'tactics_formation_preset_changed',
    ]);

    for (const tile of [
      playerDetailTile,
      shortlistMembershipTile,
      compareWorkflowTile,
      knowledgeBasePlaybookTile,
      marketFormationsTile,
    ]) {
      const props = tile.query.source.properties as Array<Record<string, unknown>>;
      assert.ok(
        props.some(
          (p) =>
            p.key === 'distinct_id' &&
            p.value === 'fm27-command-hub-server' &&
            p.operator === 'is_not',
        ),
        `Tile "${tile.slug}" must exclude fm27-command-hub-server`,
      );
    }

    assert.ok(spec.unplottedEvents?.personal_playbook_deleted);

    const storageTile = primary.tiles.find(
      (t) => t.slug === 'fm27-storage-write-failures-by-store',
    );
    assert.ok(storageTile?.description?.includes('saved_match_tables'));
    assert.ok(storageTile?.description?.includes('personal_playbook'));
  });

  test('covers client crashes & chunk failures tile broken down by error_kind', () => {
    const spec = loadDashboardSpec(DEFAULT_POSTHOG_SPEC_PATH, REPO_ROOT) as DashboardSpec;
    const result = validateDashboardSpecAgainstCatalog(spec, ANALYTICS_EVENT_CATALOG);
    assert.equal(result.valid, true, `Spec validation errors:\n${result.errors.join('\n')}`);

    const primary = spec.dashboards.find((d) => d.slug === 'fm27-activation-retention');
    assert.ok(primary);

    const crashTile = primary.tiles.find(
      (t) => t.slug === 'fm27-client-crashes-and-chunk-failures',
    );
    assert.ok(crashTile, 'Expected fm27-client-crashes-and-chunk-failures tile');
    assert.deepEqual(crashTile.tags, [
      'fm27-managed',
      'fm27-tile:fm27-client-crashes-and-chunk-failures',
    ]);
    const crashRefs = extractTileQueryReferences(crashTile.query);
    assert.equal(crashRefs.sourceKind, 'TrendsQuery');
    assert.deepEqual(crashRefs.events, [
      'client_crash_boundary_hit',
      'client_runtime_error_captured',
    ]);
    assert.deepEqual(crashRefs.breakdowns, ['error_kind']);
    const props = crashTile.query.source.properties as Array<Record<string, unknown>>;
    assert.ok(
      props.some(
        (p) =>
          p.key === 'distinct_id' &&
          p.value === 'fm27-command-hub-server' &&
          p.operator === 'is_not',
      ),
      'Client crashes tile must exclude fm27-command-hub-server',
    );

    const recoveryTile = primary.tiles.find((t) => t.slug === 'fm27-client-error-recovery-actions');
    assert.ok(recoveryTile, 'Expected fm27-client-error-recovery-actions tile');
    assert.deepEqual(recoveryTile.tags, [
      'fm27-managed',
      'fm27-tile:fm27-client-error-recovery-actions',
    ]);
    const recoveryRefs = extractTileQueryReferences(recoveryTile.query);
    assert.equal(recoveryRefs.sourceKind, 'TrendsQuery');
    assert.deepEqual(recoveryRefs.events, [
      'client_crash_recovery_action',
      'inline_error_banner_action',
    ]);
    assert.deepEqual(recoveryRefs.breakdowns, ['action']);
    const recoveryProps = recoveryTile.query.source.properties as Array<Record<string, unknown>>;
    assert.ok(
      recoveryProps.some(
        (p) =>
          p.key === 'distinct_id' &&
          p.value === 'fm27-command-hub-server' &&
          p.operator === 'is_not',
      ),
      'Client error recovery actions tile must exclude fm27-command-hub-server',
    );
  });

  test('covers play_vs_instructions_handoff, staff_audit_action_clicked, and play_vs_instructions Full Sync CTA source', () => {
    const spec = loadDashboardSpec(DEFAULT_POSTHOG_SPEC_PATH, REPO_ROOT) as DashboardSpec;
    const result = validateDashboardSpecAgainstCatalog(spec, ANALYTICS_EVENT_CATALOG);
    assert.equal(result.valid, true, `Spec validation errors:\n${result.errors.join('\n')}`);

    const primary = spec.dashboards.find((d) => d.slug === 'fm27-activation-retention');
    assert.ok(primary);

    const tacticsTile = primary.tiles.find((t) => t.slug === 'fm27-tactics-blueprint-adoption');
    assert.ok(tacticsTile, 'Expected fm27-tactics-blueprint-adoption tile');
    assert.ok(
      extractTileQueryReferences(tacticsTile.query).events.includes('play_vs_instructions_handoff'),
      'Expected play_vs_instructions_handoff on fm27-tactics-blueprint-adoption tile',
    );

    const staffTile = primary.tiles.find((t) => t.slug === 'fm27-workflow-staff-contracts');
    assert.ok(staffTile, 'Expected fm27-workflow-staff-contracts tile');
    assert.ok(
      extractTileQueryReferences(staffTile.query).events.includes('staff_audit_action_clicked'),
      'Expected staff_audit_action_clicked on fm27-workflow-staff-contracts tile',
    );

    const fullSyncTile = primary.tiles.find((t) => t.slug === 'fm27-full-sync-cta-by-source');
    assert.ok(fullSyncTile?.description?.includes('play_vs_instructions'));
  });

  test('covers Match Log workflow and Calibration Lab workflow tiles plus calibration report export kinds', () => {
    const spec = loadDashboardSpec(DEFAULT_POSTHOG_SPEC_PATH, REPO_ROOT) as DashboardSpec;
    const result = validateDashboardSpecAgainstCatalog(spec, ANALYTICS_EVENT_CATALOG);
    assert.equal(result.valid, true, `Spec validation errors:\n${result.errors.join('\n')}`);

    const primary = spec.dashboards.find((d) => d.slug === 'fm27-activation-retention');
    assert.ok(primary);

    const matchLogWorkflowTile = primary.tiles.find(
      (t) => t.slug === 'fm27-match-log-workflow-adoption',
    );
    assert.ok(matchLogWorkflowTile, 'Expected fm27-match-log-workflow-adoption tile');
    assert.deepEqual(matchLogWorkflowTile.tags, [
      'fm27-managed',
      'fm27-tile:fm27-match-log-workflow-adoption',
    ]);
    assert.deepEqual(extractTileQueryReferences(matchLogWorkflowTile.query).events, [
      'match_log_match_edited',
      'match_log_match_deleted',
      'match_log_match_restored',
      'match_log_debrief_toggled',
      'match_log_filtered',
      'match_log_drawer_toggled',
      'match_xg_momentum_interacted',
    ]);

    const calibrationWorkflowTile = primary.tiles.find(
      (t) => t.slug === 'fm27-calibration-lab-workflow-adoption',
    );
    assert.ok(calibrationWorkflowTile, 'Expected fm27-calibration-lab-workflow-adoption tile');
    assert.deepEqual(calibrationWorkflowTile.tags, [
      'fm27-managed',
      'fm27-tile:fm27-calibration-lab-workflow-adoption',
    ]);
    assert.deepEqual(extractTileQueryReferences(calibrationWorkflowTile.query).events, [
      'calibration_tab_viewed',
      'calibration_rule_bound',
      'calibration_comparison_save_loaded',
      'calibration_diagnostic_copied',
      'calibration_dictionary_imported',
      'calibration_dictionary_mutated',
    ]);

    for (const tile of [matchLogWorkflowTile, calibrationWorkflowTile]) {
      const props = tile.query.source.properties as Array<Record<string, unknown>>;
      assert.ok(
        props.some(
          (p) =>
            p.key === 'distinct_id' &&
            p.value === 'fm27-command-hub-server' &&
            p.operator === 'is_not',
        ),
        `Tile "${tile.slug}" must exclude fm27-command-hub-server`,
      );
    }

    const reportExportsTile = primary.tiles.find((t) => t.slug === 'fm27-report-exports-by-kind');
    assert.ok(reportExportsTile?.description?.includes('calibration_dictionary'));
    assert.ok(reportExportsTile?.description?.includes('calibration_probe'));
  });

  test('R940: covers fm27-analyst-handoffs-by-surface, fm27-squad-medical-engagement, and squad_medical in fm27-full-sync-cta-by-source', () => {
    const spec = loadDashboardSpec(DEFAULT_POSTHOG_SPEC_PATH, REPO_ROOT) as DashboardSpec;
    const result = validateDashboardSpecAgainstCatalog(spec, ANALYTICS_EVENT_CATALOG);
    assert.equal(result.valid, true, `Spec validation errors:\n${result.errors.join('\n')}`);

    const primary = spec.dashboards.find((d) => d.slug === 'fm27-activation-retention');
    assert.ok(primary);

    const handoffTile = primary.tiles.find((t) => t.slug === 'fm27-analyst-handoffs-by-surface');
    assert.ok(handoffTile, 'Expected fm27-analyst-handoffs-by-surface tile');
    assert.deepEqual(handoffTile.tags, [
      'fm27-managed',
      'fm27-tile:fm27-analyst-handoffs-by-surface',
    ]);
    assert.deepEqual(extractTileQueryReferences(handoffTile.query).events, [
      'analyst_handoff_clicked',
    ]);
    const handoffBreakdown = handoffTile.query.source.breakdownFilter as {
      breakdown_type?: string;
      breakdowns?: Array<{ property?: string; type?: string }>;
    };
    assert.equal(handoffBreakdown?.breakdown_type, 'event');
    assert.deepEqual(handoffBreakdown?.breakdowns, [{ property: 'surface', type: 'event' }]);

    const squadMedicalTile = primary.tiles.find((t) => t.slug === 'fm27-squad-medical-engagement');
    assert.ok(squadMedicalTile, 'Expected fm27-squad-medical-engagement tile');
    assert.deepEqual(squadMedicalTile.tags, [
      'fm27-managed',
      'fm27-tile:fm27-squad-medical-engagement',
    ]);
    assert.deepEqual(extractTileQueryReferences(squadMedicalTile.query).events, [
      'squad_medical_scope_changed',
      'squad_medical_player_selected',
    ]);

    for (const tile of [handoffTile, squadMedicalTile]) {
      const props = tile.query.source.properties as Array<Record<string, unknown>>;
      assert.ok(
        props.some(
          (p) =>
            p.key === 'distinct_id' &&
            p.value === 'fm27-command-hub-server' &&
            p.operator === 'is_not',
        ),
        `Tile "${tile.slug}" must exclude fm27-command-hub-server`,
      );
    }

    const fullSyncTile = primary.tiles.find((t) => t.slug === 'fm27-full-sync-cta-by-source');
    assert.ok(
      fullSyncTile?.description?.includes('squad_medical'),
      'Expected fm27-full-sync-cta-by-source description to include squad_medical',
    );
  });

  test('R941: plots season_recap_turning_points_interacted on fm27-workflow-season-recap and adds fm27-retention-league-match-evidence tile', () => {
    const spec = loadDashboardSpec(DEFAULT_POSTHOG_SPEC_PATH, REPO_ROOT) as DashboardSpec;
    const result = validateDashboardSpecAgainstCatalog(spec, ANALYTICS_EVENT_CATALOG);
    assert.equal(result.valid, true, `Spec validation errors:\n${result.errors.join('\n')}`);

    const primary = spec.dashboards.find((d) => d.slug === 'fm27-activation-retention');
    assert.ok(primary);

    const seasonRecapTile = primary.tiles.find((t) => t.slug === 'fm27-workflow-season-recap');
    assert.ok(seasonRecapTile, 'Expected fm27-workflow-season-recap tile');
    assert.ok(
      seasonRecapTile.name.includes('Turning Points'),
      'Expected fm27-workflow-season-recap title to mention Turning Points',
    );
    assert.ok(
      seasonRecapTile.description?.includes('season_recap_turning_points_interacted'),
      'Expected fm27-workflow-season-recap description to mention season_recap_turning_points_interacted',
    );
    assert.deepEqual(extractTileQueryReferences(seasonRecapTile.query).events, [
      'season_recap_tab_changed',
      'best_xi_lab_interacted',
      'season_recap_grades_filtered',
      'season_recap_spotlight_interacted',
      'season_recap_turning_points_interacted',
      'season_recap_chart_interacted',
    ]);

    const matchEvidenceTile = primary.tiles.find(
      (t) => t.slug === 'fm27-retention-league-match-evidence',
    );
    assert.ok(matchEvidenceTile, 'Expected fm27-retention-league-match-evidence tile');
    assert.deepEqual(matchEvidenceTile.tags, [
      'fm27-managed',
      'fm27-tile:fm27-retention-league-match-evidence',
    ]);
    assert.deepEqual(extractTileQueryReferences(matchEvidenceTile.query).events, [
      'league_match_evidence_interacted',
    ]);
    const evidenceBreakdown = matchEvidenceTile.query.source.breakdownFilter as {
      breakdown_type?: string;
      breakdowns?: Array<{ property?: string; type?: string }>;
    };
    assert.equal(evidenceBreakdown?.breakdown_type, 'event');
    assert.deepEqual(evidenceBreakdown?.breakdowns, [{ property: 'action', type: 'event' }]);

    for (const tile of [seasonRecapTile, matchEvidenceTile]) {
      const props = tile.query.source.properties as Array<Record<string, unknown>>;
      assert.ok(
        props.some(
          (p) =>
            p.key === 'distinct_id' &&
            p.value === 'fm27-command-hub-server' &&
            p.operator === 'is_not',
        ),
        `Tile "${tile.slug}" must exclude fm27-command-hub-server`,
      );
    }
  });

  test('R942: adds managed TrendsQuery tiles for transfer decisions, rival scouting, and tactics sandbox/presets/cover sheet', () => {
    const spec = loadDashboardSpec(DEFAULT_POSTHOG_SPEC_PATH, REPO_ROOT) as DashboardSpec;
    const result = validateDashboardSpecAgainstCatalog(spec, ANALYTICS_EVENT_CATALOG);
    assert.equal(result.valid, true, `Spec validation errors:\n${result.errors.join('\n')}`);

    const primary = spec.dashboards.find((d) => d.slug === 'fm27-activation-retention');
    assert.ok(primary);

    const expectedTiles: Array<{ slug: string; events: string[] }> = [
      {
        slug: 'fm27-transfer-decisions-and-depth',
        events: [
          'transfer_decision_queue_toggled',
          'transfer_decision_action_clicked',
          'positional_depth_item_clicked',
        ],
      },
      {
        slug: 'fm27-rival-scouting-engagement',
        events: ['rival_squad_filtered', 'rival_squad_action_clicked'],
      },
      {
        slug: 'fm27-tactics-sandbox-presets-and-cover',
        events: [
          'tactics_sandbox_toggled',
          'tactics_sandbox_draft_committed',
          'tactics_sandbox_draft_discarded',
          'tactics_preset_renamed',
          'tactics_preset_duplicated',
          'tactics_cover_sheet_opened',
          'tactics_cover_sheet_action',
          'tactics_export_opened',
        ],
      },
    ];

    const primaryTiles = primary.tiles;
    for (const expected of expectedTiles) {
      const matchedTile = primaryTiles.find((candidate) => candidate.slug === expected.slug);
      assert.ok(matchedTile, `Expected managed tile "${expected.slug}"`);
      assert.deepEqual(matchedTile.tags, ['fm27-managed', `fm27-tile:${expected.slug}`]);
      const refs = extractTileQueryReferences(matchedTile.query);
      assert.equal(refs.sourceKind, 'TrendsQuery');
      assert.deepEqual(refs.events, expected.events);

      const props = matchedTile.query.source.properties as Array<Record<string, unknown>>;
      assert.ok(
        props.some(
          (p) =>
            p.key === 'distinct_id' &&
            p.value === 'fm27-command-hub-server' &&
            p.operator === 'is_not',
        ),
        `Tile "${matchedTile.slug}" must exclude fm27-command-hub-server`,
      );
    }
  });

  test('R981: covers chart, detail modal, and Match Log drawer/xG events across managed dashboard tiles', () => {
    const spec = loadDashboardSpec(DEFAULT_POSTHOG_SPEC_PATH, REPO_ROOT) as DashboardSpec;
    const result = validateDashboardSpecAgainstCatalog(spec, ANALYTICS_EVENT_CATALOG);
    assert.equal(result.valid, true, `Spec validation errors:\n${result.errors.join('\n')}`);

    const primary = spec.dashboards.find((d) => d.slug === 'fm27-activation-retention');
    assert.ok(primary);

    const expectedTiles: Array<{ slug: string; events: string[] }> = [
      {
        slug: 'fm27-workflow-league-report',
        events: [
          'league_report_scope_changed',
          'league_report_analyst_handoff',
          'league_trajectory_chart_interacted',
        ],
      },
      {
        slug: 'fm27-workflow-season-recap',
        events: [
          'season_recap_tab_changed',
          'best_xi_lab_interacted',
          'season_recap_grades_filtered',
          'season_recap_spotlight_interacted',
          'season_recap_turning_points_interacted',
          'season_recap_chart_interacted',
        ],
      },
      {
        slug: 'fm27-detail-modal-workflow-adoption',
        events: [
          'entity_detail_modal_opened',
          'detail_entity_switched',
          'player_detail_role_fit_changed',
          'player_detail_attr_filter_changed',
          'player_detail_compare_changed',
          'player_detail_shortlist_upgrade_opened',
          'player_detail_quick_action_clicked',
        ],
      },
      {
        slug: 'fm27-match-log-workflow-adoption',
        events: [
          'match_log_match_edited',
          'match_log_match_deleted',
          'match_log_match_restored',
          'match_log_debrief_toggled',
          'match_log_filtered',
          'match_log_drawer_toggled',
          'match_xg_momentum_interacted',
        ],
      },
    ];

    const tiles = primary.tiles as Array<{
      slug: string;
      tags: string[];
      query: { source: { properties?: Array<Record<string, unknown>> } };
    }>;
    for (const expected of expectedTiles) {
      const matchedTile = tiles.find((candidate) => candidate.slug === expected.slug);
      assert.ok(matchedTile, `Expected managed tile "${expected.slug}"`);
      assert.deepEqual(matchedTile.tags, ['fm27-managed', `fm27-tile:${expected.slug}`]);
      const refs = extractTileQueryReferences(matchedTile.query);
      assert.equal(refs.sourceKind, 'TrendsQuery');
      assert.deepEqual(refs.events, expected.events);

      const props = matchedTile.query.source.properties as Array<Record<string, unknown>>;
      assert.ok(
        props.some(
          (p) =>
            p.key === 'distinct_id' &&
            p.value === 'fm27-command-hub-server' &&
            p.operator === 'is_not',
        ),
        `Tile "${matchedTile.slug}" must exclude fm27-command-hub-server`,
      );
    }
  });

  test('R982: managed dashboards include Command Palette & Mobile More funnels, recruitment sub-view tiles, and shortlist_compare handoff', () => {
    const spec = loadDashboardSpec(DEFAULT_POSTHOG_SPEC_PATH, REPO_ROOT) as DashboardSpec;
    const primary = spec.dashboards[0];
    const tiles = primary.tiles as Array<{
      slug: string;
      description: string;
      tags: string[];
      query: { source: Record<string, unknown> };
    }>;

    const handoffTile = tiles.find((t) => t.slug === 'fm27-analyst-handoffs-by-surface');
    assert.ok(handoffTile, 'Expected fm27-analyst-handoffs-by-surface tile');
    assert.match(handoffTile.description, /shortlist_compare/);

    const funnelTiles = [
      {
        slug: 'fm27-command-palette-funnel',
        events: ['feature_opened', 'command_palette_item_selected'],
      },
      {
        slug: 'fm27-mobile-more-funnel',
        events: ['feature_opened', 'mobile_more_item_selected'],
      },
    ];
    for (const expected of funnelTiles) {
      const matchedTile = tiles.find((candidate) => candidate.slug === expected.slug);
      assert.ok(matchedTile, `Expected funnel tile "${expected.slug}"`);
      assert.deepEqual(matchedTile.tags, ['fm27-managed', `fm27-tile:${expected.slug}`]);
      const refs = extractTileQueryReferences(matchedTile.query);
      assert.equal(refs.sourceKind, 'FunnelsQuery');
      assert.deepEqual(refs.events, expected.events);
    }

    const trendTiles = [
      {
        slug: 'fm27-command-palette-dismissals-and-misses',
        events: ['command_palette_dismissed', 'command_palette_zero_results'],
      },
      {
        slug: 'fm27-mobile-more-selections-by-group',
        events: ['mobile_more_item_selected'],
      },
      {
        slug: 'fm27-mobile-more-dismissals',
        events: ['mobile_more_dismissed'],
      },
      {
        slug: 'fm27-recruitment-subview-workflows',
        events: [
          'squad_advice_filtered',
          'squad_advice_action_clicked',
          'contract_expiry_filtered',
          'contract_expiry_action_clicked',
          'relegated_raids_action_clicked',
        ],
      },
      {
        slug: 'fm27-shortlist-controls-and-bulk-actions',
        events: [
          'shortlist_controls_changed',
          'shortlist_near_miss_action',
          'bulk_selection_action',
        ],
      },
    ];
    for (const expected of trendTiles) {
      const matchedTile = tiles.find((candidate) => candidate.slug === expected.slug);
      assert.ok(matchedTile, `Expected trend tile "${expected.slug}"`);
      assert.deepEqual(matchedTile.tags, ['fm27-managed', `fm27-tile:${expected.slug}`]);
      const refs = extractTileQueryReferences(matchedTile.query);
      assert.equal(refs.sourceKind, 'TrendsQuery');
      assert.deepEqual(refs.events, expected.events);
      const props = matchedTile.query.source.properties as Array<Record<string, unknown>>;
      assert.ok(
        props.some(
          (p) =>
            p.key === 'distinct_id' &&
            p.value === 'fm27-command-hub-server' &&
            p.operator === 'is_not',
        ),
        `Tile "${matchedTile.slug}" must exclude fm27-command-hub-server`,
      );
    }
  });
});
