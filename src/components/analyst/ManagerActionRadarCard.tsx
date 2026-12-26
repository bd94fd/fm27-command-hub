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
import { ChevronDown, ChevronUp, RotateCcw, Sparkles, X } from 'lucide-react';
import type { SemanticTone } from '../../design/statusTokens';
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
} from '../../utils/managerActionRadar';
import type { NavigationDescriptor } from '../../utils/navigationUrl';
import { DisclosureButton } from '../DisclosureButton';
import { IconButton } from '../IconButton';
import { ToggleButton } from '../ToggleButton';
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
  onNavigate?: (target: NavigationDescriptor) => void;
  onAskAnalyst?: (prompt: string) => void;
}

const COLLAPSED_VISIBLE_ROW_LIMIT = 5;

const TIER_TO_SEMANTIC_TONE: Readonly<Record<ManagerActionRadarTier, SemanticTone>> = {
  act_now: 'critical',
  soon: 'warning',
  fyi: 'info',
};

const FILTER_PILL_BASE =
  'inline-flex items-center justify-center min-h-[44px] desktop-shell:min-h-[32px] px-3 py-1 rounded-full text-xs font-semibold tabular-nums transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500';

const FILTER_PILL_ACTIVE =
  'border border-emerald-500/45 bg-emerald-500/15 text-emerald-800 dark:text-emerald-300';

const FILTER_PILL_INACTIVE =
  'border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800';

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
}) => {
  const isCompactViewport = useIsMobileViewport('compact');
  const [isExpanded, setIsExpanded] = useState<boolean>(() => isCompactViewport);
  const [activeFilter, setActiveFilter] = useState<RadarTierFilter>('all');
  const [showAllRows, setShowAllRows] = useState(false);

  const panelId = useId();
  const listId = useId();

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

  return (
    <section
      aria-label="Since last save manager action radar"
      data-testid="manager-action-radar-card"
      className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 shadow-sm overflow-hidden"
    >
      {/* Header */}
      <div className="px-4 py-3 flex flex-wrap items-start justify-between gap-2 border-b border-slate-200 dark:border-slate-800">
        <div className="min-w-0">
          <SectionHeading
            level={isCompactViewport ? 2 : 3}
            scale="card"
            className="text-slate-900 dark:text-white"
          >
            Since Last Save · Manager Action Radar
          </SectionHeading>
          <p className="mt-1 text-xs font-mono tabular-nums text-slate-600 dark:text-slate-400">
            {radar.sinceLabel
              ? radar.sinceLabel
              : radar.isPartialSync
                ? 'Fast Sync triage · Full Sync unlocks season loan stats'
                : 'Post-sync club risk triage'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {!isExpanded && radar.counts.all > 0 ? (
            <>
              {radar.counts.actNow > 0 && (
                <StatusBadge
                  tone="critical"
                  size="sm"
                  className="font-mono tabular-nums"
                  data-testid="radar-urgent-badge"
                >
                  {radar.counts.actNow} Act Now
                </StatusBadge>
              )}
              {radar.counts.soon > 0 && (
                <StatusBadge
                  tone="warning"
                  size="sm"
                  className="font-mono tabular-nums"
                  data-testid="radar-soon-badge"
                >
                  {radar.counts.soon} Soon
                </StatusBadge>
              )}
              {radar.counts.fyi > 0 && (
                <StatusBadge
                  tone="info"
                  size="sm"
                  className="font-mono tabular-nums"
                  data-testid="radar-fyi-badge"
                >
                  {radar.counts.fyi} FYI
                </StatusBadge>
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
            <StatusBadge tone="warning" size="sm" className="font-mono tabular-nums">
              {radar.counts.all} Active
            </StatusBadge>
          ) : (
            <StatusBadge tone="positive" size="sm">
              All Clear
            </StatusBadge>
          )}
          <DisclosureButton
            expanded={isExpanded}
            controlsId={panelId}
            onClick={() => setIsExpanded((prev) => !prev)}
            aria-label={
              isExpanded ? 'Collapse Manager Action Radar' : 'Expand Manager Action Radar'
            }
            className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] desktop-shell:min-h-[32px] desktop-shell:min-w-[32px] rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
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
              <p className="text-xs text-slate-900 dark:text-slate-100 truncate min-w-0">
                <span className="font-semibold">{topUrgentAlert.title}</span>
                <span className="mx-1 text-slate-400 dark:text-slate-400">·</span>
                <span className="text-slate-600 dark:text-slate-300">{topUrgentAlert.detail}</span>
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {onAskAnalyst && (
                <IconButton
                  aria-label={`Ask Analyst about ${topUrgentAlert.title}`}
                  title={`Ask Analyst about ${topUrgentAlert.title}`}
                  onClick={() => onAskAnalyst(topUrgentAlert.analystPrompt)}
                  className="min-h-[44px] min-w-[44px] desktop-shell:min-h-[32px] desktop-shell:min-w-[32px] rounded-lg border border-slate-300 dark:border-slate-700 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-500/15 transition-colors"
                >
                  <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                </IconButton>
              )}
              <button
                type="button"
                onClick={() => setIsExpanded(true)}
                className="inline-flex items-center gap-1 min-h-[44px] desktop-shell:min-h-[32px] px-3 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-100 whitespace-nowrap transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
              >
                <span>View all ({radar.counts.all})</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="px-4 py-2 surface-strip flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-400">
            <span>
              {radar.dismissedCount > 0
                ? `All ${radar.dismissedCount} alert${radar.dismissedCount === 1 ? '' : 's'} dismissed for this save.`
                : 'No urgent club risks detected on this save.'}
            </span>
            {radar.dismissedCount > 0 && (
              <button
                type="button"
                onClick={restoreDismissed}
                className="inline-flex items-center gap-1 min-h-[44px] desktop-shell:min-h-[32px] px-3 py-1 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
              >
                <RotateCcw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>Restore {radar.dismissedCount} dismissed</span>
              </button>
            )}
          </div>
        ))}

      {isExpanded && (
        <div id={panelId}>
          {/* Tier Filter Pills */}
          {radar.counts.all > 0 && (
            <div className="px-4 py-2 surface-strip border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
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
                      pressed={pressed}
                      onClick={() => {
                        setActiveFilter(option.id);
                        setShowAllRows(false);
                      }}
                      className={`${FILTER_PILL_BASE} ${
                        pressed ? FILTER_PILL_ACTIVE : FILTER_PILL_INACTIVE
                      }`}
                    >
                      {option.label} ({option.count})
                    </ToggleButton>
                  );
                })}
              </div>
              {radar.dismissedCount > 0 && (
                <button
                  type="button"
                  onClick={restoreDismissed}
                  className="inline-flex items-center gap-1 min-h-[44px] desktop-shell:min-h-[32px] px-2 text-xs font-semibold text-slate-600 dark:text-slate-400 hover:text-emerald-700 dark:hover:text-emerald-300 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 rounded-lg"
                >
                  <RotateCcw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>Restore {radar.dismissedCount} dismissed</span>
                </button>
              )}
            </div>
          )}

          {/* Alert List */}
          {visibleAlerts.length > 0 ? (
            <div
              id={listId}
              className="divide-y divide-slate-200 dark:divide-slate-800"
              data-testid="radar-alert-list"
            >
              {visibleAlerts.map((alert) => (
                <div
                  key={alert.id}
                  data-testid={`radar-row-${alert.id}`}
                  className="px-4 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                >
                  <div className="flex items-start sm:items-center gap-3 min-w-0">
                    <StatusBadge
                      tone={TIER_TO_SEMANTIC_TONE[alert.tier]}
                      size="xs"
                      className="shrink-0 mt-0.5 sm:mt-0"
                    >
                      {RADAR_TIER_LABELS[alert.tier]}
                    </StatusBadge>
                    <p className="text-sm text-slate-900 dark:text-slate-100 min-w-0 break-words">
                      <span className="font-semibold">{alert.title}</span>
                      <span className="mx-1 text-slate-400 dark:text-slate-400">·</span>
                      <span className="text-slate-600 dark:text-slate-300">{alert.detail}</span>
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
                    {onNavigate && (
                      <button
                        type="button"
                        onClick={() => onNavigate(alert.target)}
                        className="inline-flex items-center justify-center min-h-[44px] desktop-shell:min-h-[32px] px-3 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-100 whitespace-nowrap transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                      >
                        {alert.ctaLabel}
                      </button>
                    )}
                    {onAskAnalyst && (
                      <IconButton
                        aria-label={`Ask Analyst about ${alert.title}`}
                        title={`Ask Analyst about ${alert.title}`}
                        onClick={() => onAskAnalyst(alert.analystPrompt)}
                        className="min-h-[44px] min-w-[44px] desktop-shell:min-h-[32px] desktop-shell:min-w-[32px] rounded-lg border border-slate-300 dark:border-slate-700 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-500/15 transition-colors"
                      >
                        <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                      </IconButton>
                    )}
                    <IconButton
                      aria-label={`Dismiss ${alert.title}`}
                      title="Dismiss for this save"
                      onClick={() => dismissAlert(alert.id)}
                      className="min-h-[44px] min-w-[44px] desktop-shell:min-h-[32px] desktop-shell:min-w-[32px] rounded-lg text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                    >
                      <X className="w-4 h-4" aria-hidden="true" />
                    </IconButton>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-400">
              <span>
                {radar.counts.all === 0 && radar.dismissedCount > 0
                  ? `All ${radar.dismissedCount} alert${radar.dismissedCount === 1 ? '' : 's'} dismissed for this save.`
                  : radar.counts.all === 0
                    ? 'No urgent club risks detected on this save.'
                    : `No ${RADAR_TIER_LABELS[activeFilter as ManagerActionRadarTier]} alerts active right now.`}
              </span>
              {radar.counts.all === 0 && radar.dismissedCount > 0 && (
                <button
                  type="button"
                  onClick={restoreDismissed}
                  className="inline-flex items-center gap-1 min-h-[44px] desktop-shell:min-h-[32px] px-3 py-1 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                >
                  <RotateCcw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>Restore {radar.dismissedCount} dismissed</span>
                </button>
              )}
            </div>
          )}

          {/* Footer: Show more / Show fewer */}
          {filteredAlerts.length > COLLAPSED_VISIBLE_ROW_LIMIT && (
            <div className="px-4 py-2 surface-strip border-t border-slate-200 dark:border-slate-800 flex justify-center">
              <DisclosureButton
                expanded={showAllRows}
                controlsId={listId}
                alwaysMounted
                onClick={() => setShowAllRows((prev) => !prev)}
                className="inline-flex items-center gap-1 min-h-[44px] desktop-shell:min-h-[32px] px-3 py-1 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:text-emerald-700 dark:hover:text-emerald-300 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 rounded-lg"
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
