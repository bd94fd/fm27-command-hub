/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Collapsible Since-Last-Save Manager Action Radar card for Hub Analyst (R801).
 * Backed by the shared `useManagerActionRadar` hook (`buildManagerActionRadar`)
 * so desktop Hub and `MobileClubHome` always display identical urgency tiers,
 * counts, wording, and per-save dismissal state.
 */

import React, { useId, useMemo, useState } from 'react';
import { ChevronDown, ChevronUp, RefreshCw, RotateCcw, Sparkles, X } from 'lucide-react';
import type { SemanticTone } from '../../design/statusTokens';
import { resolveNeighborFocusKeys, useInlineFocusHandoff } from '../../hooks/useInlineFocusHandoff';
import { useIsMobileViewport } from '../../hooks/useIsMobileViewport';
import { useManagerActionRadar } from '../../hooks/useManagerActionRadar';
import type { DeepJourneyReport } from '../../services/saveCache';
import type { PlayerRecord, StaffRecord } from '../../types/fm27';
import type { HydratedSaveState } from '../../utils/fmSaveHydrator';
import type { CurrencySymbol } from '../../utils/formatting';
import {
  RADAR_TIER_LABELS,
  type ManagerActionRadarAlert,
  type ManagerActionRadarTier,
  type SectionFocusNavigateHandler,
} from '../../utils/managerActionRadar';
import { captureEvent, type AnalystPromptSourceValue } from '../../utils/telemetry';
import { DisclosureButton } from '../DisclosureButton';
import { IconButton } from '../IconButton';
import { ToggleButton } from '../ToggleButton';
import { FilterResultsStatus } from '../ui/FilterResultsStatus';
import { SectionHeading } from '../ui/SectionHeading';
import { StatusBadge } from '../ui/StatusBadge';

export type RadarTierFilter = 'all' | ManagerActionRadarTier;

export interface ManagerActionRadarCardProps {
  clubName?: string | null;
  hydrated: HydratedSaveState | null;
  players: PlayerRecord[];
  staff: StaffRecord[];
  saveDate: string;
  latestJourneyReport?: DeepJourneyReport | null;
  currencySymbol?: CurrencySymbol;
  onNavigate?: SectionFocusNavigateHandler;
  onAskAnalyst?: (prompt: string, source?: AnalystPromptSourceValue) => void;
  onRequestFullSync?: () => void;
}

const COLLAPSED_VISIBLE_ROW_LIMIT = 5;

const TIER_TO_SEMANTIC_TONE: Readonly<Record<ManagerActionRadarTier, SemanticTone>> = {
  act_now: 'critical',
  soon: 'warning',
  fyi: 'info',
};

const FILTER_PILL_BASE =
  'inline-flex items-center justify-center min-h-[44px] desktop-shell:min-h-[32px] px-3 py-1 rounded-full text-xs font-semibold tabular-nums transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500';

const FILTER_PILL_ACTIVE = 'border border-emerald-500/45 bg-emerald-500/15 text-emerald-300';

const FILTER_PILL_INACTIVE =
  'border border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800';

const RESTORE_BTN_CLASS =
  'inline-flex items-center gap-1 min-h-[44px] desktop-shell:min-h-[32px] px-3 py-1 rounded-lg border border-slate-700 text-xs font-semibold text-slate-200 hover:bg-slate-800 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500';

const ASK_ANALYST_BTN_CLASS =
  'min-h-[44px] min-w-[44px] desktop-shell:min-h-[32px] desktop-shell:min-w-[32px] rounded-lg border border-slate-700 text-emerald-400 hover:bg-emerald-500/15 transition-colors';

const ManagerActionRadarCardInner: React.FC<ManagerActionRadarCardProps> = ({
  clubName,
  hydrated,
  players,
  staff,
  saveDate,
  latestJourneyReport = null,
  currencySymbol,
  onNavigate,
  onAskAnalyst,
  onRequestFullSync,
}) => {
  const isCompactViewport = useIsMobileViewport('compact');
  const [isExpanded, setIsExpanded] = useState<boolean>(() => isCompactViewport);
  const [activeFilter, setActiveFilter] = useState<RadarTierFilter>('all');
  const [showAllRows, setShowAllRows] = useState(false);

  const panelId = useId();
  const listId = useId();
  const { registerTarget, requestFocus } = useInlineFocusHandoff();

  const hasSaveContext = Boolean(hydrated || players.length > 0 || staff.length > 0);
  const { radar, dismissAlert, restoreDismissed } = useManagerActionRadar({
    enabled: hasSaveContext,
    clubName,
    hydrated,
    players,
    staff,
    saveDate,
    latestJourneyReport,
    currencySymbol,
  });

  const filteredAlerts = useMemo<ManagerActionRadarAlert[]>(() => {
    if (activeFilter === 'all') return radar.alerts;
    return radar.alerts.filter((alert) => alert.tier === activeFilter);
  }, [radar.alerts, activeFilter]);

  if (!hasSaveContext) return null;

  const visibleAlerts = showAllRows
    ? filteredAlerts
    : filteredAlerts.slice(0, COLLAPSED_VISIBLE_ROW_LIMIT);
  const hiddenCount = Math.max(0, filteredAlerts.length - visibleAlerts.length);
  const topUrgentAlert = radar.alerts[0] ?? null;

  const handleToggleCardExpanded = (nextExpanded: boolean) => {
    setIsExpanded(nextExpanded);
    captureEvent('action_radar_panel_toggled', {
      surface: 'desktop_hub',
      control: 'card_collapse',
      expanded: nextExpanded,
    });
  };

  const handleSelectTierFilter = (nextFilter: RadarTierFilter) => {
    if (nextFilter === activeFilter) return;
    const nextResultCount =
      nextFilter === 'all'
        ? radar.alerts.length
        : radar.alerts.filter((alert) => alert.tier === nextFilter).length;
    setActiveFilter(nextFilter);
    setShowAllRows(false);
    captureEvent('action_radar_filtered', {
      tier_filter: nextFilter,
      result_count: nextResultCount,
    });
  };

  const handleAlertNavigate = (alert: ManagerActionRadarAlert) => {
    captureEvent('action_radar_alert_clicked', {
      surface: 'desktop_hub',
      tier: alert.tier,
      domain: alert.domain,
      target_tab: alert.target.tab,
    });
    onNavigate?.(alert.target, alert.focusSection);
  };

  const handleAlertAskAnalyst = (alert: ManagerActionRadarAlert) => {
    captureEvent('action_radar_analyst_handoff', {
      surface: 'desktop_hub',
      tier: alert.tier,
      domain: alert.domain,
    });
    onAskAnalyst?.(alert.analystPrompt, 'action_radar');
  };

  const handleDismissAlert = (alert: ManagerActionRadarAlert) => {
    const remainingCount = Math.max(0, radar.alerts.length - 1);
    const neighborKeys = resolveNeighborFocusKeys(
      filteredAlerts.map((item) => item.id),
      alert.id,
      'dismiss:',
    );
    requestFocus([
      ...neighborKeys,
      'restore-dismissed',
      `filter:${activeFilter}`,
      'filter:all',
      'radar-toggle',
    ]);
    dismissAlert(alert.id);
    captureEvent('action_radar_alert_dismissed', {
      surface: 'desktop_hub',
      tier: alert.tier,
      domain: alert.domain,
      remaining_count: remainingCount,
    });
  };

  const handleRestoreDismissed = () => {
    const restoredCount = radar.dismissedCount;
    requestFocus([
      'first-alert-action',
      'first-alert-dismiss',
      `filter:${activeFilter}`,
      'filter:all',
      'view-all',
      'radar-toggle',
    ]);
    restoreDismissed();
    captureEvent('action_radar_dismissed_restored', {
      surface: 'desktop_hub',
      restored_count: restoredCount,
    });
  };

  const handleToggleShowAllRows = () => {
    const nextShowAll = !showAllRows;
    setShowAllRows(nextShowAll);
    captureEvent('action_radar_panel_toggled', {
      surface: 'desktop_hub',
      control: 'show_all_rows',
      expanded: nextShowAll,
    });
  };

  const filterOptions: ReadonlyArray<{
    id: RadarTierFilter;
    label: string;
    count: number;
  }> = [
    { id: 'all', label: 'All', count: radar.counts.all },
    { id: 'act_now', label: 'Act Now', count: radar.counts.actNow },
    { id: 'soon', label: 'Soon', count: radar.counts.soon },
    { id: 'fyi', label: 'FYI', count: radar.counts.fyi },
  ];

  const coverageMode = radar.coverage.mode;
  const isFastSyncCoverage = coverageMode === 'fast_sync';
  const isSquadViewCoverage = coverageMode === 'squad_view';
  const isPartialCoverage = isFastSyncCoverage || isSquadViewCoverage;

  const coverageSubtitle = isFastSyncCoverage
    ? 'Fast Sync partial check · skipped loan minutes & playing-time promises'
    : isSquadViewCoverage
      ? 'Squad View only · checks squad contracts & staff gaps'
      : null;

  const subtitleText = coverageSubtitle
    ? radar.sinceLabel
      ? `${radar.sinceLabel} · ${coverageSubtitle}`
      : coverageSubtitle
    : (radar.sinceLabel ?? 'Post-sync club risk triage');

  const unverifiedPromisesCount = radar.coverage.unverifiedPlayingTimePromiseCount;
  const emptyAllMessage =
    radar.dismissedCount > 0
      ? isFastSyncCoverage
        ? `All ${radar.dismissedCount} alert${radar.dismissedCount === 1 ? '' : 's'} dismissed for this save. Fast Sync skipped loan minutes and playing-time promise audits.`
        : isSquadViewCoverage
          ? `All ${radar.dismissedCount} alert${radar.dismissedCount === 1 ? '' : 's'} dismissed for this save. Squad View checks squad contracts and staff gaps only.`
          : `All ${radar.dismissedCount} alert${radar.dismissedCount === 1 ? '' : 's'} dismissed for this save.`
      : isFastSyncCoverage
        ? unverifiedPromisesCount > 0
          ? `No active alerts in Fast Sync, but loan minutes and ${unverifiedPromisesCount} playing-time promise audit${unverifiedPromisesCount === 1 ? '' : 's'} were skipped. Run Full Sync for complete club diagnostics.`
          : 'No active alerts in Fast Sync, but loan minutes and playing-time promise audits were skipped. Run Full Sync for complete club diagnostics.'
        : isSquadViewCoverage
          ? 'Squad View checks squad contracts and staff gaps only. Promises, mentoring, loans, finances, and shortlist targets require a full .fm save.'
          : 'No urgent club risks detected on this save.';

  const radarStatusKey = `${activeFilter}|${filteredAlerts.length}|${radar.counts.all}|${radar.dismissedCount}|${coverageMode}`;
  const radarStatusMessage =
    radar.counts.all === 0
      ? radar.dismissedCount > 0
        ? `0 active alerts (${radar.dismissedCount} dismissed).`
        : isFastSyncCoverage
          ? '0 active alerts (Partial Check — Fast Sync skipped loan minutes and playing-time promises).'
          : isSquadViewCoverage
            ? '0 active alerts (Squad View Only — unchecked club domains require a full save).'
            : '0 active alerts.'
      : filteredAlerts.length === 0
        ? `0 ${RADAR_TIER_LABELS[activeFilter as ManagerActionRadarTier]} alerts active of ${radar.counts.all} total.`
        : activeFilter === 'all'
          ? `Showing ${filteredAlerts.length} active alert${filteredAlerts.length === 1 ? '' : 's'}${radar.dismissedCount > 0 ? ` (${radar.dismissedCount} dismissed)` : ''}.`
          : `Showing ${filteredAlerts.length} ${RADAR_TIER_LABELS[activeFilter]} alert${filteredAlerts.length === 1 ? '' : 's'} of ${radar.counts.all} active.`;

  const renderRestoreButton = (className = RESTORE_BTN_CLASS) =>
    radar.dismissedCount > 0 ? (
      <button
        ref={registerTarget('restore-dismissed')}
        type="button"
        onClick={handleRestoreDismissed}
        className={className}
      >
        <RotateCcw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>Restore {radar.dismissedCount} dismissed</span>
      </button>
    ) : null;

  const renderRecoveryButton = () =>
    isPartialCoverage && onRequestFullSync ? (
      <button
        type="button"
        onClick={onRequestFullSync}
        data-testid="radar-recovery-action"
        className="inline-flex items-center gap-1.5 min-h-[44px] desktop-shell:min-h-[32px] px-3 py-1 rounded-lg border border-amber-500/40 bg-amber-500/15 text-xs font-semibold text-amber-200 hover:bg-amber-500/25 transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
      >
        <RefreshCw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>{isFastSyncCoverage ? 'Run Full Sync' : 'Import Full Save'}</span>
      </button>
    ) : null;

  const collapsedBadges: ReadonlyArray<{
    count: number;
    tone: SemanticTone;
    testId: string;
    label: string;
  }> = [
    {
      count: radar.counts.actNow,
      tone: 'critical',
      testId: 'radar-urgent-badge',
      label: 'Act Now',
    },
    { count: radar.counts.soon, tone: 'warning', testId: 'radar-soon-badge', label: 'Soon' },
    { count: radar.counts.fyi, tone: 'info', testId: 'radar-fyi-badge', label: 'FYI' },
  ];

  return (
    <section
      aria-label="Since last save manager action radar"
      data-testid="manager-action-radar-card"
      className="rounded-xl border border-slate-800 bg-slate-900/70 shadow-sm overflow-hidden"
    >
      <FilterResultsStatus
        message={radarStatusMessage}
        changeKey={radarStatusKey}
        testId="manager-action-radar-status"
      />
      {/* Header */}
      <div className="px-4 py-3 flex flex-wrap items-start justify-between gap-2 border-b border-slate-800">
        <div className="min-w-0">
          <SectionHeading level={isCompactViewport ? 2 : 3} scale="card" className="text-white">
            Since Last Save · Manager Action Radar
          </SectionHeading>
          <p className="mt-1 text-xs font-mono tabular-nums text-slate-400">{subtitleText}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {!isExpanded && radar.counts.all > 0 ? (
            <>
              {collapsedBadges.map(
                (badge) =>
                  badge.count > 0 && (
                    <StatusBadge
                      key={badge.testId}
                      tone={badge.tone}
                      size="sm"
                      className="font-mono tabular-nums"
                      data-testid={badge.testId}
                    >
                      {badge.count} {badge.label}
                    </StatusBadge>
                  ),
              )}
            </>
          ) : radar.urgentCount > 0 ? (
            <StatusBadge
              tone="critical"
              size="sm"
              className="font-mono tabular-nums"
              data-testid="radar-urgent-badge"
            >
              {radar.urgentCount} Act Now
            </StatusBadge>
          ) : radar.counts.all > 0 ? (
            <StatusBadge
              tone={radar.counts.soon > 0 ? 'warning' : 'info'}
              size="sm"
              className="font-mono tabular-nums"
            >
              {radar.counts.all} Active
            </StatusBadge>
          ) : radar.dismissedCount > 0 ? (
            <StatusBadge
              tone="neutral"
              size="sm"
              className="font-mono tabular-nums"
              data-testid="radar-dismissed-badge"
            >
              {radar.dismissedCount} Dismissed
            </StatusBadge>
          ) : isFastSyncCoverage ? (
            <StatusBadge tone="warning" size="sm" data-testid="radar-coverage-badge">
              Partial Check
            </StatusBadge>
          ) : isSquadViewCoverage ? (
            <StatusBadge tone="neutral" size="sm" data-testid="radar-coverage-badge">
              Squad View Only
            </StatusBadge>
          ) : (
            <StatusBadge tone="positive" size="sm">
              All Clear
            </StatusBadge>
          )}
          <DisclosureButton
            ref={registerTarget('radar-toggle')}
            expanded={isExpanded}
            controlsId={panelId}
            onClick={() => handleToggleCardExpanded(!isExpanded)}
            aria-label={
              isExpanded ? 'Collapse Manager Action Radar' : 'Expand Manager Action Radar'
            }
            className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] desktop-shell:min-h-[32px] desktop-shell:min-w-[32px] rounded-lg border border-slate-700 bg-transparent hover:bg-slate-800 text-slate-300 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
          >
            {isExpanded ? (
              <ChevronUp className="w-4 h-4" aria-hidden="true" />
            ) : (
              <ChevronDown className="w-4 h-4" aria-hidden="true" />
            )}
          </DisclosureButton>
        </div>
      </div>

      {!isExpanded &&
        (topUrgentAlert ? (
          <div
            data-testid="radar-compact-preview"
            className="px-4 py-2 surface-strip flex items-center justify-between gap-2"
          >
            <div className="flex items-center gap-2 min-w-0 flex-1">
              <StatusBadge
                tone={TIER_TO_SEMANTIC_TONE[topUrgentAlert.tier]}
                size="xs"
                className="shrink-0"
              >
                {RADAR_TIER_LABELS[topUrgentAlert.tier]}
              </StatusBadge>
              <p className="text-xs text-slate-100 truncate min-w-0">
                <span className="font-semibold">{topUrgentAlert.title}</span>
                <span className="mx-1 text-slate-400">·</span>
                <span className="text-slate-300">{topUrgentAlert.detail}</span>
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {onAskAnalyst && (
                <IconButton
                  aria-label={`Ask Analyst about ${topUrgentAlert.title}`}
                  title={`Ask Analyst about ${topUrgentAlert.title}`}
                  onClick={() => handleAlertAskAnalyst(topUrgentAlert)}
                  className={ASK_ANALYST_BTN_CLASS}
                >
                  <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                </IconButton>
              )}
              <button
                ref={registerTarget('view-all')}
                type="button"
                onClick={() => handleToggleCardExpanded(true)}
                className="inline-flex items-center gap-1 min-h-[44px] desktop-shell:min-h-[32px] px-3 py-1 rounded-lg border border-slate-700 bg-transparent hover:bg-slate-800 text-xs font-semibold text-slate-100 whitespace-nowrap transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
              >
                <span>View all ({radar.counts.all})</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="px-4 py-2 surface-strip flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
            <span>{emptyAllMessage}</span>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {renderRecoveryButton()}
              {renderRestoreButton()}
            </div>
          </div>
        ))}

      {isExpanded && (
        <div id={panelId}>
          {/* Tier Filter Pills */}
          {radar.counts.all > 0 && (
            <div className="px-4 py-2 surface-strip border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
              <div
                role="group"
                aria-label="Filter radar alerts by urgency"
                className="flex flex-wrap items-center gap-2"
              >
                {filterOptions.map((option) => {
                  const pressed = activeFilter === option.id;
                  return (
                    <ToggleButton
                      key={option.id}
                      ref={registerTarget(`filter:${option.id}`)}
                      pressed={pressed}
                      onClick={() => handleSelectTierFilter(option.id)}
                      className={`${FILTER_PILL_BASE} ${
                        pressed ? FILTER_PILL_ACTIVE : FILTER_PILL_INACTIVE
                      }`}
                    >
                      {option.label} ({option.count})
                    </ToggleButton>
                  );
                })}
              </div>
              {renderRestoreButton(
                'inline-flex items-center gap-1 min-h-[44px] desktop-shell:min-h-[32px] px-2 text-xs font-semibold text-slate-400 hover:text-emerald-300 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 rounded-lg',
              )}
            </div>
          )}

          {/* Alert List */}
          {visibleAlerts.length > 0 ? (
            <div id={listId} className="divide-y divide-slate-800" data-testid="radar-alert-list">
              {visibleAlerts.map((alert, idx) => (
                <div
                  key={alert.id}
                  data-testid={`radar-row-${alert.id}`}
                  className="px-4 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 hover:bg-slate-800 transition-colors"
                >
                  <div className="flex items-start sm:items-center gap-3 min-w-0">
                    <StatusBadge
                      tone={TIER_TO_SEMANTIC_TONE[alert.tier]}
                      size="xs"
                      className="shrink-0 mt-0.5 sm:mt-0"
                    >
                      {RADAR_TIER_LABELS[alert.tier]}
                    </StatusBadge>
                    <p className="text-sm text-slate-100 min-w-0 break-words">
                      <span className="font-semibold">{alert.title}</span>
                      <span className="mx-1 text-slate-400">·</span>
                      <span className="text-slate-300">{alert.detail}</span>
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center justify-end gap-2 w-full min-w-0 sm:w-auto sm:flex-nowrap sm:shrink-0 sm:self-center">
                    {onNavigate && (
                      <button
                        ref={idx === 0 ? registerTarget('first-alert-action') : undefined}
                        type="button"
                        aria-label={`${alert.ctaLabel} — ${alert.title}`}
                        onClick={() => handleAlertNavigate(alert)}
                        className="inline-flex items-center justify-center min-h-[44px] desktop-shell:min-h-[32px] max-w-full px-3 py-1 rounded-lg border border-slate-700 bg-transparent hover:bg-slate-800 text-xs font-semibold text-slate-100 whitespace-normal sm:whitespace-nowrap text-center leading-snug transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                      >
                        {alert.ctaLabel}
                      </button>
                    )}
                    {onAskAnalyst && (
                      <IconButton
                        ref={
                          idx === 0 && !onNavigate
                            ? registerTarget('first-alert-action')
                            : undefined
                        }
                        aria-label={`Ask Analyst about ${alert.title}`}
                        title={`Ask Analyst about ${alert.title}`}
                        onClick={() => handleAlertAskAnalyst(alert)}
                        className={ASK_ANALYST_BTN_CLASS}
                      >
                        <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                      </IconButton>
                    )}
                    <IconButton
                      ref={(node) => {
                        registerTarget(`dismiss:${alert.id}`)(node);
                        if (idx === 0) {
                          registerTarget('first-alert-dismiss')(node);
                        }
                      }}
                      aria-label={`Dismiss ${alert.title}`}
                      title="Dismiss for this save"
                      onClick={() => handleDismissAlert(alert)}
                      className="min-h-[44px] min-w-[44px] desktop-shell:min-h-[32px] desktop-shell:min-w-[32px] rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
                    >
                      <X className="w-4 h-4" aria-hidden="true" />
                    </IconButton>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
              <span>
                {radar.counts.all === 0
                  ? emptyAllMessage
                  : `No ${RADAR_TIER_LABELS[activeFilter as ManagerActionRadarTier]} alerts active right now.`}
              </span>
              {radar.counts.all === 0 && (
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {renderRecoveryButton()}
                  {renderRestoreButton()}
                </div>
              )}
            </div>
          )}

          {/* Footer: Show more / Show fewer */}
          {filteredAlerts.length > COLLAPSED_VISIBLE_ROW_LIMIT && (
            <div className="px-4 py-2 surface-strip border-t border-slate-800 flex justify-center">
              <DisclosureButton
                expanded={showAllRows}
                controlsId={listId}
                alwaysMounted
                onClick={handleToggleShowAllRows}
                className="inline-flex items-center gap-1 min-h-[44px] desktop-shell:min-h-[32px] px-3 py-1 text-xs font-semibold text-slate-300 hover:text-emerald-300 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 rounded-lg"
              >
                <span>{showAllRows ? 'Show fewer' : `Show ${hiddenCount} more`}</span>
                {showAllRows ? (
                  <ChevronUp className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                )}
              </DisclosureButton>
            </div>
          )}
        </div>
      )}
    </section>
  );
};

export const ManagerActionRadarCard = React.memo(ManagerActionRadarCardInner);
