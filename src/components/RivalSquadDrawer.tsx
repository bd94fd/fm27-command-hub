/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * R524: Slide-over Rival Squad Drawer for LeagueReportPanel.
 * Displays visible rival roster, position filters, search, 1-20 key attributes,
 * 1.0-5.0 star ratings, weekly wages, contract expiry, and Tactical Analyst handoff.
 * Strictly read-only with zero raw CA/PA.
 */

import React, { useMemo, useRef, useState } from 'react';
import {
  BarChart3,
  BookmarkCheck,
  BookmarkPlus,
  ChevronRight,
  Eye,
  Search,
  TrendingDown,
  X,
} from 'lucide-react';
import type { AgreedIncomingDeal, DivisionClubSummary, RecruitmentTarget } from '../types/fmSave';
import type { NormalizedStandingRow } from '../utils/divisionComparison';
import { resolveRivalPlayerToRecruitmentTarget } from '../utils/rivalTargetResolver';
import {
  formatClubMoney,
  formatStarRating,
  formatWeeklyWage,
  MISSING_VALUE,
  type CurrencySymbol,
} from '../utils/formatting';
import { classifyPositionGroup } from '../utils/positionGroup';
import { useModalDialog } from '../hooks/useModalDialog';
import { trapTabKey } from '../utils/focusTrap';
import { ScrollableTableRegion } from './ScrollableTableRegion';
import { FilteredEmptyState, type FilteredEmptyStateBadge } from './ui/FilteredEmptyState';
import { SectionHeading } from './ui/SectionHeading';

export interface RivalSquadDrawerProps {
  rival: DivisionClubSummary;
  standing?: NormalizedStandingRow | null;
  agreedDeals?: readonly AgreedIncomingDeal[];
  currencySymbol: CurrencySymbol;
  saveDate?: string | null;
  onClose: () => void;
  onAskAnalyst?: () => void;
  onOpenRelegatedRaids?: () => void;
  relegatedClubsCount?: number;
  trackedTargets?: readonly RecruitmentTarget[];
  shortlistOverlayTargets?: readonly RecruitmentTarget[];
  onToggleTrackTarget?: (target: RecruitmentTarget) => void;
  onOpenShortlistTarget?: (target: RecruitmentTarget) => void;
}

type PositionFilter = 'ALL' | 'GK' | 'DEF' | 'MID' | 'FWD';
const POSITION_FILTERS: readonly PositionFilter[] = ['ALL', 'GK', 'DEF', 'MID', 'FWD'];

function formatContractYear(contractEnd: string | null): string {
  if (!contractEnd) return MISSING_VALUE;
  const match = contractEnd.match(/(\d{4})/);
  return match ? match[1] : contractEnd;
}

export const RivalSquadDrawer: React.FC<RivalSquadDrawerProps> = ({
  rival,
  standing = null,
  agreedDeals = [],
  currencySymbol,
  saveDate,
  onClose,
  onAskAnalyst,
  onOpenRelegatedRaids,
  relegatedClubsCount = 0,
  trackedTargets = [],
  shortlistOverlayTargets = [],
  onToggleTrackTarget,
  onOpenShortlistTarget,
}) => {
  const [posFilter, setPosFilter] = useState<PositionFilter>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const rootRef = useRef<HTMLDivElement | null>(null);
  const surfaceRef = useRef<HTMLElement | null>(null);

  const trackedTargetUids = useMemo(
    () => new Set(trackedTargets.map((target) => target.uid)),
    [trackedTargets],
  );
  const showActionsColumn = Boolean(onOpenShortlistTarget || onToggleTrackTarget);
  const activeFilterBadges = useMemo<FilteredEmptyStateBadge[]>(() => {
    const badges: FilteredEmptyStateBadge[] = [];
    if (posFilter !== 'ALL') {
      badges.push({
        label: `Position: ${posFilter}`,
        tone: 'sky',
        onRemove: () => setPosFilter('ALL'),
      });
    }
    const trimmedSearch = searchQuery.trim();
    if (trimmedSearch) {
      badges.push({
        label: `Search: "${trimmedSearch}"`,
        tone: 'slate',
        onRemove: () => setSearchQuery(''),
      });
    }
    return badges;
  }, [posFilter, searchQuery]);

  useModalDialog({
    isOpen: true,
    onClose,
    surfaceRef,
    rootRef,
  });

  const filteredRoster = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return rival.roster.filter((p) => {
      if (posFilter !== 'ALL') {
        const grp =
          p.positionGroup || classifyPositionGroup(p.position, { wingersAsForward: true });
        if (grp !== posFilter) return false;
      }
      if (!q) return true;
      return p.name.toLowerCase().includes(q) || p.position.toLowerCase().includes(q);
    });
  }, [rival.roster, posFilter, searchQuery]);

  const rivalAgreedDeals = useMemo(() => {
    const normRival = rival.clubName.trim().toLowerCase();
    return agreedDeals.filter((d) => d.fromClub && d.fromClub.trim().toLowerCase() === normRival);
  }, [agreedDeals, rival.clubName]);

  const summaryBits: string[] = [];
  if (typeof rival.reputation === 'number' && rival.reputation > 0) {
    summaryBits.push(`Rep ${rival.reputation.toLocaleString()}`);
  }
  if (typeof rival.squadValue === 'number' && rival.squadValue > 0) {
    summaryBits.push(`Squad Value ${formatClubMoney(rival.squadValue, currencySymbol)}`);
  }
  if (typeof rival.weeklyWageBill === 'number' && rival.weeklyWageBill > 0) {
    summaryBits.push(`Wages ${formatWeeklyWage(rival.weeklyWageBill, currencySymbol)}`);
  }
  if (typeof rival.avgAge === 'number') {
    summaryBits.push(`Avg Age ${rival.avgAge.toFixed(1)}`);
  }

  return (
    <div ref={rootRef} className="fixed inset-0 z-[60] flex justify-end" role="presentation">
      {/* Dimmed backdrop keeping League Report workspace visible */}
      <div
        className="fixed inset-0 bg-slate-950/75 transition-opacity"
        aria-hidden="true"
        onClick={onClose}
      />

      {/* Right-Hand Slide-Over Dialog */}
      <aside
        ref={surfaceRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="rival-squad-drawer-title"
        tabIndex={-1}
        onKeyDown={(event) => trapTabKey(event, surfaceRef.current, document.activeElement)}
        className="relative z-10 flex h-full w-full sm:w-[760px] lg:w-[820px] sm:max-w-[92vw] flex-col bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 shadow-2xl outline-none"
      >
        {/* Pinned Compact Top Bar: Club Title & Close Button Only */}
        <div
          data-testid="rival-squad-drawer-header"
          className="px-4 sm:px-5 py-3 short-viewport:py-1 pt-[calc(0.75rem+env(safe-area-inset-top))] short-viewport:pt-[calc(0.25rem+env(safe-area-inset-top))] border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/70 shrink-0"
        >
          <div className="flex items-start sm:items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              <SectionHeading
                id="rival-squad-drawer-title"
                level={2}
                scale="section"
                className="text-slate-900 dark:text-white break-words"
              >
                {rival.clubName} · Rival Squad
              </SectionHeading>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label={`Close ${rival.clubName} squad drawer`}
              className="min-h-[44px] min-w-[44px] desktop-shell:min-h-[36px] desktop-shell:min-w-[36px] inline-flex items-center justify-center rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800/70 transition-colors cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
            >
              <X aria-hidden="true" className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Body: Secondary Controls, Roster Table, and Mobile Footer */}
        <div
          data-scrollable-sheet-body="true"
          className="flex-1 min-h-0 overflow-y-auto overscroll-contain flex flex-col"
        >
          {/* Secondary Controls: Next Opponent, Summary Metrics, Ask Analyst, Filters & Search */}
          <div className="px-4 sm:px-5 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/70 space-y-3 shrink-0">
            {(standing?.isNextOpponent || summaryBits.length > 0 || onAskAnalyst) && (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0 flex-1 space-y-1">
                  {standing?.isNextOpponent && (
                    <span className="inline-flex px-2 py-0.5 rounded-md text-xs font-medium bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/30">
                      Next Opponent
                    </span>
                  )}
                  {summaryBits.length > 0 && (
                    <p className="text-xs font-mono tabular-nums text-slate-600 dark:text-slate-400 break-words">
                      {summaryBits.join(' · ')}
                    </p>
                  )}
                </div>

                {onAskAnalyst && (
                  <button
                    type="button"
                    onClick={onAskAnalyst}
                    className="min-h-[44px] desktop-shell:min-h-[36px] max-w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-700 rounded-lg transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                  >
                    <BarChart3
                      aria-hidden="true"
                      className="w-3.5 h-3.5 shrink-0 text-emerald-600 dark:text-emerald-400"
                    />
                    <span>Ask Analyst</span>
                  </button>
                )}
              </div>
            )}

            {/* Position & Search Filter Bar */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div
                role="group"
                aria-label="Filter rival squad by position group"
                className="inline-flex flex-wrap max-w-full items-center rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-900/70 p-0.5"
              >
                {POSITION_FILTERS.map((grp) => (
                  <button
                    key={grp}
                    type="button"
                    aria-pressed={posFilter === grp}
                    onClick={() => setPosFilter(grp)}
                    className={`min-h-[44px] min-w-[44px] desktop-shell:min-h-[36px] desktop-shell:min-w-[36px] px-3 py-1 rounded-md text-xs font-mono font-medium transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                      posFilter === grp
                        ? 'bg-white dark:bg-slate-800/70 text-slate-900 dark:text-white font-semibold'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {grp}
                  </button>
                ))}
              </div>

              <div className="relative flex-1 min-w-[160px] sm:max-w-xs">
                <Search
                  aria-hidden="true"
                  className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  aria-label={`Filter ${rival.clubName} players`}
                  placeholder="Filter player..."
                  className="w-full min-h-[44px] desktop-shell:min-h-[36px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900/70 pl-8 pr-3 py-1 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>
            </div>

            {rivalAgreedDeals.length > 0 && (
              <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-800 dark:text-emerald-300">
                <span className="font-semibold">Agreed incoming from {rival.clubName}:</span>{' '}
                {rivalAgreedDeals
                  .map(
                    (d) =>
                      `${d.playerName} (${d.dealType}${
                        d.weeklyWage ? `, ${formatWeeklyWage(d.weeklyWage, currencySymbol)}` : ''
                      }${d.transferDate ? `, ${d.transferDate}` : ''})`,
                  )
                  .join(' · ')}
              </div>
            )}
          </div>

          {/* Filterable Roster Table */}
          <div
            className={
              onOpenRelegatedRaids
                ? 'flex-1'
                : 'flex-1 pb-[calc(0.75rem+env(safe-area-inset-bottom))]'
            }
          >
            {filteredRoster.length === 0 ? (
              <div className="p-4 sm:p-5">
                <FilteredEmptyState
                  compact
                  title="No matching rival players"
                  description={`No visible ${rival.clubName} players match the current position or search filter.`}
                  activeFilters={activeFilterBadges}
                  onReset={() => {
                    setPosFilter('ALL');
                    setSearchQuery('');
                  }}
                />
              </div>
            ) : (
              <ScrollableTableRegion
                label={`${rival.clubName} visible rival squad roster`}
                className="overflow-x-auto px-4 sm:px-5 py-2"
              >
                <table className="w-full text-left border-collapse text-xs">
                  <caption className="sr-only">{rival.clubName} visible rival squad roster</caption>
                  <thead className="sticky top-0 z-10 bg-white dark:bg-slate-900/95 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 font-mono uppercase">
                    <tr>
                      <th scope="col" className="py-2 pr-2">
                        Pos
                      </th>
                      <th scope="col" className="py-2 px-2">
                        Name
                      </th>
                      <th scope="col" className="py-2 px-2 text-right">
                        Age
                      </th>
                      <th scope="col" className="py-2 px-2 text-center">
                        Stars
                      </th>
                      <th scope="col" className="py-2 px-2 text-right">
                        Wage
                      </th>
                      <th scope="col" className="py-2 px-2 text-right">
                        Contract
                      </th>
                      <th scope="col" className="py-2 pl-3">
                        Key 1-20
                      </th>
                      {showActionsColumn && (
                        <th scope="col" className="py-2 pl-3 text-right">
                          Actions
                        </th>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800/70">
                    {filteredRoster.map((player) => {
                      const isTracked = trackedTargetUids.has(player.uid);
                      const resolveTarget = () =>
                        resolveRivalPlayerToRecruitmentTarget(player, {
                          clubName: rival.clubName,
                          clubReputation: rival.reputation,
                          shortlistOverlayTargets,
                          saveDate,
                        });

                      return (
                        <tr
                          key={`${rival.clubUid ?? rival.clubName}-${player.uid}-${player.name}`}
                          className="hover:bg-slate-50 dark:hover:bg-slate-800/70 transition-colors"
                        >
                          <td className="py-2 pr-2 font-mono font-semibold text-sky-700 dark:text-sky-400 whitespace-nowrap">
                            {player.position}
                          </td>
                          <td className="py-2 px-2 font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                            {onOpenShortlistTarget ? (
                              <button
                                type="button"
                                onClick={() => onOpenShortlistTarget(resolveTarget())}
                                className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center text-left font-medium text-slate-900 dark:text-slate-100 hover:text-emerald-700 dark:hover:text-emerald-300 hover:underline transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 rounded-md"
                              >
                                {player.name}
                              </button>
                            ) : (
                              player.name
                            )}
                          </td>
                          <td className="py-2 px-2 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400">
                            {player.age !== null ? player.age : MISSING_VALUE}
                          </td>
                          <td className="py-2 px-2 text-center font-mono tabular-nums text-amber-700 dark:text-amber-300 whitespace-nowrap">
                            {typeof player.abilityStars === 'number'
                              ? formatStarRating(player.abilityStars)
                              : MISSING_VALUE}
                          </td>
                          <td className="py-2 px-2 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                            {player.wagePw && player.wagePw > 0
                              ? formatWeeklyWage(player.wagePw, currencySymbol)
                              : MISSING_VALUE}
                          </td>
                          <td className="py-2 px-2 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400 whitespace-nowrap">
                            {formatContractYear(player.contractEnd)}
                          </td>
                          <td className="py-2 pl-3 font-mono tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                            {player.keyAttributes.length > 0
                              ? player.keyAttributes.map((a) => `${a.label} ${a.value}`).join(' · ')
                              : MISSING_VALUE}
                          </td>
                          {showActionsColumn && (
                            <td className="py-2 pl-3 text-right whitespace-nowrap">
                              <div className="inline-flex items-center justify-end gap-1.5">
                                {onOpenShortlistTarget && (
                                  <button
                                    type="button"
                                    onClick={() => onOpenShortlistTarget(resolveTarget())}
                                    aria-label={`Inspect ${player.name}`}
                                    className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900/70 px-2 py-1 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:border-sky-500/50 hover:text-sky-700 dark:hover:text-sky-300 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                                  >
                                    <Eye className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                                    <span>Inspect</span>
                                  </button>
                                )}
                                {onToggleTrackTarget && (
                                  <button
                                    type="button"
                                    aria-pressed={isTracked}
                                    aria-label={
                                      isTracked
                                        ? `Stop tracking ${player.name}`
                                        : `Track ${player.name}`
                                    }
                                    onClick={() => onToggleTrackTarget(resolveTarget())}
                                    className={`min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-xs font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                                      isTracked
                                        ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-900 dark:text-emerald-200 hover:bg-emerald-500/25'
                                        : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900/70 text-slate-800 dark:text-slate-200 hover:border-sky-500/50 hover:text-sky-700 dark:hover:text-sky-300'
                                    }`}
                                  >
                                    {isTracked ? (
                                      <>
                                        <BookmarkCheck
                                          className="w-3.5 h-3.5 shrink-0"
                                          aria-hidden="true"
                                        />
                                        <span>Tracking</span>
                                      </>
                                    ) : (
                                      <>
                                        <BookmarkPlus
                                          className="w-3.5 h-3.5 shrink-0"
                                          aria-hidden="true"
                                        />
                                        <span>Track</span>
                                      </>
                                    )}
                                  </button>
                                )}
                              </div>
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </ScrollableTableRegion>
            )}
          </div>

          {/* Footer Link to Relegated Club Raids (scrolls with body on mobile, sticky on desktop-shell) */}
          {onOpenRelegatedRaids && (
            <div className="mt-auto desktop-shell:sticky desktop-shell:bottom-0 desktop-shell:z-10 px-4 sm:px-5 py-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/95 flex items-center justify-between gap-2 shrink-0">
              <button
                type="button"
                onClick={onOpenRelegatedRaids}
                className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center gap-1.5 text-xs font-medium text-sky-700 dark:text-sky-400 hover:underline cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 rounded-md"
              >
                <TrendingDown aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
                <span>
                  Relegated Club Raids
                  {relegatedClubsCount > 0
                    ? ` (${relegatedClubsCount} ${relegatedClubsCount === 1 ? 'club' : 'clubs'} detected in last save diff)`
                    : ''}
                </span>
              </button>
              <ChevronRight
                aria-hidden="true"
                className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0"
              />
            </div>
          )}
        </div>
      </aside>
    </div>
  );
};
