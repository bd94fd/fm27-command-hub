/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Mobile-first Wage Value-for-Money ranking and Matchday xG Pulse ribbon (R89).
 * Uses shared formatWeeklyWage, excludes 0/missing wages, and scopes Matchday
 * xG Pulse strictly to competitive (League + Cup) fixtures.
 */

import React, { useEffect, useMemo, useState } from 'react';
import type { SemanticTone } from '../../design/statusTokens';
import { ToggleButton } from '../ToggleButton';
import { FilterResultsStatus } from '../ui/FilterResultsStatus';
import { SectionHeading } from '../ui/SectionHeading';
import { StatusBadge } from '../ui/StatusBadge';
import { InlineMetricStrip, type InlineMetricItem } from '../shell/InlineMetricStrip';
import type { MatchLogEntry, PlayerRecord } from '../../types/fm27';
import type { LastMatchTacticBlueprint, SquadPlannerSlot } from '../../types/fmSave';
import type { SquadTransferAuditSummary } from '../../utils/transferAudit';
import { useRovingTablist } from '../../hooks/useRovingTablist';
import {
  buildMatchdayXgPulse,
  buildSquadWageReview,
  buildWageValueRows,
  OVERPAID_PEER_RATIO_THRESHOLD,
  type SquadWageReviewRow,
  type SquadWageRoleBucket,
  type WageClassificationSource,
  type WagePeerScope,
  type WageValueTier,
} from '../../utils/mobileAnalyticsSelectors';
import { useCurrency } from '../../context/CurrencyContext';
import {
  formatCompactWeeklyWageOrZero,
  formatExactMoney,
  formatWeeklyWage,
} from '../../utils/formatting';
import { captureEvent } from '../../utils/telemetry';

export interface WageValueChartProps {
  players: readonly PlayerRecord[];
  lastMatchTactic?: LastMatchTacticBlueprint | null;
  squadPlanner?: readonly SquadPlannerSlot[] | null;
  squadTransferAudit?: SquadTransferAuditSummary | null;
  onSelectPlayer?: (player: PlayerRecord) => void;
}

type WageValueTabId = 'overpaid' | 'surplus' | 'best' | 'heavy';

const WAGE_VALUE_TABS: readonly WageValueTabId[] = ['overpaid', 'surplus', 'best', 'heavy'];

const TIER_STYLE: Record<WageValueTier, { tone: SemanticTone; bar: string; label: string }> = {
  bargain: {
    tone: 'positive',
    bar: 'bg-emerald-500',
    label: 'Bargain',
  },
  fair: {
    tone: 'info',
    bar: 'bg-sky-500',
    label: 'Fair',
  },
  heavy: {
    tone: 'warning',
    bar: 'bg-amber-500',
    label: 'Heavy Wage',
  },
};

const ROLE_BUCKET_TONE: Record<SquadWageRoleBucket, SemanticTone> = {
  Starter: 'positive',
  Depth: 'info',
  Prospect: 'neutral',
  Surplus: 'warning',
  'Out on Loan': 'neutral',
};

const CLASSIFICATION_SOURCE_LABEL: Record<WageClassificationSource, string> = {
  tactic: 'Roles: Last match tactic',
  planner: 'Roles: Squad planner',
  positional_needs: 'Roles: Positional needs',
  stars_fallback: 'Roles: Star rating fallback',
};

const PEER_SCOPE_LABEL: Record<WagePeerScope, string> = {
  exact: 'exact peers',
  ability_position: 'position & ability peers',
  ability_band: 'ability-tier peers',
  broader_ability: 'similar-star peers',
  squad: 'full squad fallback',
};

export function formatPeerRatio(peerRatio: number, isOverpaid: boolean): string {
  if (!isOverpaid && peerRatio >= 1.45) {
    return `${Math.min(1.49, peerRatio).toFixed(2)}x`;
  }
  return `${peerRatio.toFixed(1)}x`;
}

export const WageValueChart: React.FC<WageValueChartProps> = React.memo(
  ({
    players,
    lastMatchTactic = null,
    squadPlanner = null,
    squadTransferAudit = null,
    onSelectPlayer,
  }) => {
    const { currencySymbol } = useCurrency();
    const [view, setView] = useState<WageValueTabId>('overpaid');
    const handleTabChange = (nextTab: WageValueTabId) => {
      if (nextTab === view) return;
      setView(nextTab);
      captureEvent('wage_audit_tab_changed', { tab: nextTab });
    };
    const wageTablist = useRovingTablist<WageValueTabId>({
      items: WAGE_VALUE_TABS,
      activeId: view,
      onChange: handleTabChange,
      ariaLabel: 'Wage audit and value view',
    });

    const wageReview = useMemo(
      () =>
        buildSquadWageReview(players, {
          lastMatchTactic,
          squadPlanner,
          squadTransferAudit,
        }),
      [players, lastMatchTactic, squadPlanner, squadTransferAudit],
    );
    const allRows = useMemo(() => buildWageValueRows(players), [players]);

    const displayValueRows = useMemo(() => {
      if (view === 'best') return allRows.slice(0, 8);
      if (view === 'heavy') return [...allRows].reverse().slice(0, 8);
      return [];
    }, [allRows, view]);

    const auditRows: readonly SquadWageReviewRow[] =
      view === 'overpaid'
        ? wageReview.overpaidRows
        : view === 'surplus'
          ? wageReview.surplusRows
          : [];

    const maxScore = useMemo(() => {
      let maxVal = 0;
      for (const r of allRows) maxVal = Math.max(maxVal, r.valueScore);
      return Math.max(0.1, maxVal);
    }, [allRows]);

    const maxPeerRatio = useMemo(() => {
      let maxVal = 2.2;
      for (const r of auditRows) maxVal = Math.max(maxVal, r.peerRatio);
      return maxVal;
    }, [auditRows]);

    const thresholdPct = Math.min(95, (OVERPAID_PEER_RATIO_THRESHOLD / maxPeerRatio) * 100);
    const isAuditTab = view === 'overpaid' || view === 'surplus';

    const tabButtonClass = (tabId: WageValueTabId): string => {
      if (view !== tabId) {
        return 'min-h-[44px] desktop-shell:min-h-[38px] px-3 rounded-lg text-xs font-semibold transition cursor-pointer text-slate-400 border border-transparent hover:text-white';
      }
      const activeTone =
        tabId === 'best'
          ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
          : 'bg-amber-500/20 text-amber-300 border border-amber-500/40';
      return `min-h-[44px] desktop-shell:min-h-[38px] px-3 rounded-lg text-xs font-semibold transition cursor-pointer ${activeTone}`;
    };

    return (
      <div className="rounded-xl border border-slate-800 bg-slate-900 p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <SectionHeading level={2} scale="section" className="text-white">
              Wage Value-for-Money
            </SectionHeading>
            <p className="type-body text-slate-400">
              Peer-median wage ratios and formation surplus audit — select to inspect
            </p>
          </div>

          <div
            {...wageTablist.getTablistProps()}
            className="inline-flex flex-wrap rounded-xl border surface-recessed p-1 gap-1"
          >
            <button
              {...wageTablist.getTabProps('overpaid', 0)}
              className={tabButtonClass('overpaid')}
            >
              Overpaid ({wageReview.overpaidCount})
            </button>
            <button
              {...wageTablist.getTabProps('surplus', 1)}
              className={tabButtonClass('surplus')}
            >
              Surplus Audit ({wageReview.surplusRows.length})
            </button>
            <button {...wageTablist.getTabProps('best', 2)} className={tabButtonClass('best')}>
              Best Value
            </button>
            <button {...wageTablist.getTabProps('heavy', 3)} className={tabButtonClass('heavy')}>
              Heaviest Wages
            </button>
          </div>
        </div>

        {/* Payroll summary strip */}
        <div className="rounded-xl border surface-recessed px-3 py-2">
          <InlineMetricStrip
            ariaLabel="Payroll summary"
            size="summary"
            gridClassName="grid-cols-1 sm:grid-cols-3"
            className="border-y-0 py-0"
            items={
              [
                {
                  id: 'weekly-wage-bill',
                  label: 'Weekly Wage Bill',
                  value: formatCompactWeeklyWageOrZero(wageReview.weeklyWageBill, currencySymbol),
                  sublabel:
                    wageReview.paidPlayerCount > 0
                      ? CLASSIFICATION_SOURCE_LABEL[wageReview.classificationSource]
                      : undefined,
                  valueClassName: 'text-white',
                },
                {
                  id: 'surplus-savings',
                  label: 'Surplus Savings',
                  value: `${formatCompactWeeklyWageOrZero(wageReview.surplusWeeklyTotal, currencySymbol)} (${wageReview.surplusSharePct.toFixed(1)}%)`,
                  valueClassName: 'text-amber-300',
                },
                {
                  id: 'overpaid-players',
                  label: 'Overpaid >=1.5x',
                  value: `${wageReview.overpaidCount} player${wageReview.overpaidCount === 1 ? '' : 's'}`,
                  valueClassName:
                    wageReview.overpaidCount > 0 ? 'text-amber-300' : 'text-emerald-400',
                },
              ] satisfies InlineMetricItem[]
            }
          />
        </div>

        {wageReview.paidPlayerCount === 0 ? (
          <div
            {...wageTablist.getPanelProps(view)}
            className="rounded-xl border border-dashed border-slate-700 surface-recessed px-4 py-6 text-center space-y-1"
          >
            <p className="heading-card text-slate-300">No paid squad wages decoded yet</p>
            <p className="type-body text-slate-400">
              Players with missing or {formatExactMoney(0, currencySymbol)} wages are excluded so
              wage ratios and value scores stay honest.
            </p>
          </div>
        ) : isAuditTab ? (
          auditRows.length === 0 ? (
            <div
              {...wageTablist.getPanelProps(view)}
              className="rounded-xl border border-dashed border-slate-700 surface-recessed px-4 py-6 text-center space-y-1"
            >
              <p className="heading-card text-slate-300">
                {view === 'overpaid'
                  ? 'No players exceed 1.5x peer wages'
                  : 'No surplus earners identified'}
              </p>
              <p className="type-body text-slate-400">
                {view === 'overpaid'
                  ? 'Every paid squad contract sits below 1.5x the comparable peer median weekly wage.'
                  : 'All paid players currently map to Starter, Depth, Prospect, or Out on Loan roles.'}
              </p>
            </div>
          ) : (
            <div {...wageTablist.getPanelProps(view)} className="space-y-2">
              {auditRows.map((row) => {
                const fillPct = Math.min(100, Math.max(8, (row.peerRatio / maxPeerRatio) * 100));
                const hasRating =
                  typeof row.player.rating === 'number' &&
                  Number.isFinite(row.player.rating) &&
                  row.player.rating > 0;
                const hasStars =
                  typeof row.player.ability === 'number' &&
                  Number.isFinite(row.player.ability) &&
                  row.player.ability > 0;
                return (
                  <button
                    key={row.player.id}
                    type="button"
                    onClick={() => {
                      captureEvent('wage_audit_player_selected', {
                        tab: view,
                        role_bucket: row.roleBucket,
                        is_overpaid: row.isOverpaid,
                      });
                      onSelectPlayer?.(row.player);
                    }}
                    className="w-full min-h-[56px] rounded-xl border surface-recessed hover:border-emerald-500/40 px-3 py-2 text-left space-y-2 transition cursor-pointer"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0 flex flex-wrap items-center gap-2">
                        <span className="text-xs font-bold text-white truncate">
                          {row.player.name}
                        </span>
                        <span className="type-meta font-mono text-slate-400 shrink-0">
                          {row.player.position}
                        </span>
                        {hasStars && (
                          <span className="type-meta font-mono tabular-nums text-slate-200 shrink-0">
                            {row.player.ability.toFixed(1)}★
                          </span>
                        )}
                        {hasRating && (
                          <span className="type-meta font-mono tabular-nums text-slate-400 shrink-0">
                            {(row.player.rating as number).toFixed(2)} avg
                          </span>
                        )}
                        <StatusBadge tone={ROLE_BUCKET_TONE[row.roleBucket]} className="shrink-0">
                          {row.roleBucket}
                        </StatusBadge>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 min-w-0 max-w-full font-mono tabular-nums">
                        <span className="text-xs font-bold text-white">
                          {formatWeeklyWage(row.wagePw, currencySymbol)}
                        </span>
                        <StatusBadge
                          tone={row.isOverpaid ? 'warning' : 'info'}
                          className="font-mono"
                        >
                          {formatPeerRatio(row.peerRatio, row.isOverpaid)} peer
                        </StatusBadge>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 type-meta font-mono tabular-nums text-slate-400">
                      <span>
                        Peer median: {formatWeeklyWage(row.peerMedianWagePw, currencySymbol)}
                      </span>
                      <span className={row.peerScope === 'squad' ? 'text-amber-300' : undefined}>
                        {row.peerScope === 'squad'
                          ? `${PEER_SCOPE_LABEL[row.peerScope]} (n=${row.peerSampleSize})`
                          : `${row.peerSampleSize} ${PEER_SCOPE_LABEL[row.peerScope]}`}
                      </span>
                    </div>

                    <div className="relative h-1.5 w-full rounded-full bg-slate-800 overflow-hidden">
                      <div
                        className={`h-full rounded-full ${row.isOverpaid ? 'bg-amber-500' : 'bg-sky-500'}`}
                        style={{ width: `${fillPct}%` }}
                      />
                      <div
                        aria-hidden="true"
                        className="absolute top-0 bottom-0 w-px bg-slate-400"
                        style={{ left: `${thresholdPct}%` }}
                        title="1.5x peer threshold"
                      />
                    </div>
                  </button>
                );
              })}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 type-meta font-mono text-slate-400">
                <span>
                  Showing {auditRows.length} of {wageReview.paidPlayerCount} paid contracts
                </span>
                <span>1.5x peer threshold</span>
              </div>
            </div>
          )
        ) : displayValueRows.length === 0 ? (
          <div
            {...wageTablist.getPanelProps(view)}
            className="rounded-xl border border-dashed border-slate-700 surface-recessed px-4 py-6 text-center space-y-1"
          >
            <p className="heading-card text-slate-300">No senior wage-value scores available</p>
            <p className="type-body text-slate-400">
              Unplayed youth-allowance contracts are excluded from impact-per-
              {formatExactMoney(100, currencySymbol)} rankings.
            </p>
          </div>
        ) : (
          <div {...wageTablist.getPanelProps(view)} className="space-y-2">
            {displayValueRows.map((row) => {
              const style = TIER_STYLE[row.tier];
              const fillPct = Math.min(100, Math.max(8, (row.valueScore / maxScore) * 100));
              return (
                <button
                  key={row.player.id}
                  type="button"
                  onClick={() => {
                    captureEvent('wage_audit_player_selected', {
                      tab: view,
                      value_tier: row.tier,
                    });
                    onSelectPlayer?.(row.player);
                  }}
                  className="w-full min-h-[56px] rounded-xl border surface-recessed hover:border-emerald-500/40 px-3 py-2 text-left space-y-2 transition cursor-pointer"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0 flex flex-wrap items-center gap-2">
                      <span className="text-xs font-bold text-white truncate max-w-full">
                        {row.player.name}
                      </span>
                      <span className="type-meta font-mono text-slate-400 shrink-0">
                        {row.player.position}
                      </span>
                    </div>
                    <StatusBadge tone={style.tone} className="shrink-0">
                      {style.label}
                    </StatusBadge>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 type-meta font-mono text-slate-300 tabular-nums">
                    <span>
                      {row.impactLabel} · {formatWeeklyWage(row.wagePw, currencySymbol)}
                    </span>
                    <span className="font-bold">
                      {row.valueScore.toFixed(2)} / {formatExactMoney(100, currencySymbol)}
                    </span>
                  </div>

                  <div className="h-1.5 w-full rounded-full bg-slate-800 overflow-hidden">
                    <div
                      className={`h-full rounded-full ${style.bar}`}
                      style={{ width: `${fillPct}%` }}
                    />
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>
    );
  },
);
WageValueChart.displayName = 'WageValueChart';

export interface MatchdayXgPulseRibbonProps {
  matches: readonly MatchLogEntry[];
  includeFriendlies?: boolean;
  scopeLabel?: string;
  headingLevel?: 2 | 3;
}

const RESULT_TONE: Record<'W' | 'D' | 'L', SemanticTone> = {
  W: 'positive',
  D: 'warning',
  L: 'critical',
};

export const MatchdayXgPulseRibbon: React.FC<MatchdayXgPulseRibbonProps> = ({
  matches,
  includeFriendlies = false,
  scopeLabel,
  headingLevel = 3,
}) => {
  const pulse = useMemo(
    () => buildMatchdayXgPulse(matches, 10, { includeFriendlies }),
    [matches, includeFriendlies],
  );
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);

  useEffect(() => {
    setSelectedIndex(null);
  }, [matches, scopeLabel]);

  if (pulse.length === 0) return null;

  const activeIndex =
    selectedIndex !== null && selectedIndex < pulse.length ? selectedIndex : pulse.length - 1;
  const activeItem = pulse[activeIndex];
  const maxAbsDiff = Math.max(1.0, ...pulse.map((item) => Math.abs(item.xgDiff)));
  const pulseStatusMessage = activeItem
    ? `${activeItem.match.venue === 'H' ? 'vs' : 'at'} ${activeItem.match.opponent} ${activeItem.match.score}, ${activeItem.match.competition}, xG ${activeItem.xGFor.toFixed(2)} to ${activeItem.xGAgainst.toFixed(2)} (${activeItem.xgDiff >= 0 ? '+' : ''}${activeItem.xgDiff.toFixed(2)})`
    : '';
  const pulseStatusKey = activeItem
    ? `${activeIndex}|${activeItem.match.id}|${scopeLabel ?? ''}`
    : '';

  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900 p-4 space-y-3">
      <FilterResultsStatus
        message={pulseStatusMessage}
        changeKey={pulseStatusKey}
        testId="matchday-xg-pulse-status"
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <SectionHeading level={headingLevel} scale="card" className="text-white">
              Matchday xG Pulse
            </SectionHeading>
            {scopeLabel && (
              <span className="rounded-md border border-slate-700 bg-slate-800/70 px-2 py-0.5 font-mono text-xs font-semibold text-slate-200">
                {scopeLabel}
              </span>
            )}
          </div>
          <p className="type-body text-slate-400">
            {scopeLabel
              ? `Last ${pulse.length} fixture${pulse.length === 1 ? '' : 's'} in ${scopeLabel} — select a bar`
              : `Last ${pulse.length} competitive fixtures (League & Cup only) — select a bar`}
          </p>
        </div>
        <span className="type-meta font-mono text-slate-400">+xG above · -xG below</span>
      </div>

      {/* Diverging vertical pulse bars */}
      <div className="rounded-xl border surface-recessed p-3">
        <div
          role="group"
          aria-label="Matchday xG pulse fixtures"
          className="flex overflow-x-auto no-scrollbar gap-1.5 items-center desktop-shell:grid desktop-shell:grid-cols-10"
        >
          {pulse.map((item, idx) => {
            const isSelected = idx === activeIndex;
            const barHeightPct = Math.min(
              100,
              Math.max(14, (Math.abs(item.xgDiff) / maxAbsDiff) * 100),
            );
            const isPositive = item.xgDiff >= 0;
            return (
              <ToggleButton
                key={item.match.id}
                pressed={isSelected}
                onClick={() => setSelectedIndex(idx)}
                aria-label={`${item.match.result} — ${item.match.opponent} ${item.match.score}, xG diff ${item.xgDiff >= 0 ? '+' : ''}${item.xgDiff.toFixed(2)}`}
                className={`min-h-[72px] min-w-[44px] flex-1 shrink-0 rounded-lg border p-1.5 flex flex-col items-center justify-between transition cursor-pointer ${
                  isSelected
                    ? 'border-emerald-500/60 bg-slate-900'
                    : 'border-transparent hover:border-slate-700'
                }`}
              >
                <div className="w-full h-11 flex flex-col justify-center items-center">
                  <div className="w-full h-5 flex items-end justify-center">
                    {isPositive && (
                      <span
                        className="w-3 rounded-md bg-emerald-500"
                        style={{ height: `${barHeightPct}%` }}
                      />
                    )}
                  </div>
                  <div className="w-full h-px bg-slate-700" />
                  <div className="w-full h-5 flex items-start justify-center">
                    {!isPositive && (
                      <span
                        className="w-3 rounded-md bg-rose-500"
                        style={{ height: `${barHeightPct}%` }}
                      />
                    )}
                  </div>
                </div>

                <StatusBadge tone={RESULT_TONE[item.match.result]} className="font-mono">
                  {item.match.result}
                </StatusBadge>
              </ToggleButton>
            );
          })}
        </div>
      </div>

      {/* Selected Match Readout */}
      {activeItem && (
        <div className="rounded-xl border surface-recessed px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="min-w-0">
            <span className="font-bold text-white">
              {activeItem.match.venue === 'H' ? 'vs' : '@'} {activeItem.match.opponent}
            </span>{' '}
            <span className="font-mono text-slate-300">{activeItem.match.score}</span>
            <span className="type-meta text-slate-400 ml-2">{activeItem.match.competition}</span>
          </div>
          <div className="font-mono type-meta tabular-nums text-slate-200">
            xG {activeItem.xGFor.toFixed(2)} – {activeItem.xGAgainst.toFixed(2)} (
            <strong className={activeItem.xgDiff >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
              {activeItem.xgDiff >= 0 ? '+' : ''}
              {activeItem.xgDiff.toFixed(2)}
            </strong>
            )
          </div>
        </div>
      )}
    </div>
  );
};
