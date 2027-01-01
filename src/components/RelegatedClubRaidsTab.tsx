/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * R524 / R696: Lazy-loaded Relegated Club Raids tab panel.
 * Displays clubs relegated between two selected save snapshots alongside their
 * visible bargain targets (strictly zero raw CA/PA), with inline Inspect/Track
 * actions and per-club row expansion.
 */

import React, { useId, useState } from 'react';
import { DisclosureButton } from './DisclosureButton';
import { captureEvent } from '../utils/telemetry';
import {
  BarChart3,
  BookmarkCheck,
  BookmarkPlus,
  ChevronDown,
  ChevronUp,
  Eye,
  TrendingDown,
} from 'lucide-react';
import { PrimaryButton } from './ui/PrimaryButton';
import { StatusBadge } from './ui/StatusBadge';
import { ScrollableTableRegion } from './ScrollableTableRegion';
import type { RecruitmentTarget } from '../types/fmSave';
import type { RelegatedClubRaidEntry, RelegatedClubRaidsReport } from '../utils/relegatedClubRaids';
import { normalizeClubUid } from '../utils/clubKey';
import { formatContractExpiry } from '../utils/displayValue';
import { resolveRivalPlayerToRecruitmentTarget } from '../utils/rivalTargetResolver';
import {
  formatDisplayDate,
  formatStarRating,
  formatWeeklyWage,
  MISSING_VALUE,
  type CurrencySymbol,
} from '../utils/formatting';

const DEFAULT_VISIBLE_TARGETS_PER_CLUB = 8;

export interface RelegatedClubRaidsTabProps {
  report: RelegatedClubRaidsReport;
  fromDate: string;
  toDate: string;
  currencySymbol: CurrencySymbol;
  onAskAnalystClub?: (club: RelegatedClubRaidEntry) => void;
  trackedTargetUids?: ReadonlySet<number>;
  shortlistOverlayTargets?: readonly RecruitmentTarget[];
  onToggleTrackTarget?: (target: RecruitmentTarget) => void;
  onOpenShortlistTarget?: (target: RecruitmentTarget) => void;
}

export const RelegatedClubRaidsTab: React.FC<RelegatedClubRaidsTabProps> = ({
  report,
  fromDate,
  toDate,
  currencySymbol,
  onAskAnalystClub,
  trackedTargetUids,
  shortlistOverlayTargets = [],
  onToggleTrackTarget,
  onOpenShortlistTarget,
}) => {
  const [expandedClubs, setExpandedClubs] = useState<Record<string, boolean>>({});
  const tableIdPrefix = useId();
  const showActionsColumn = Boolean(onOpenShortlistTarget || onToggleTrackTarget);

  if (!report.available) {
    return (
      <div className="p-4 text-xs text-slate-400 space-y-1">
        <p className="font-semibold text-slate-200">
          Relegated Club Raids unavailable for this pair
        </p>
        <p>{report.unavailableReason}</p>
      </div>
    );
  }

  if (report.relegatedClubs.length === 0) {
    return (
      <div className="p-4 text-xs text-slate-400">
        No relegated clubs detected between {formatDisplayDate(fromDate)} and{' '}
        {formatDisplayDate(toDate)}
        {report.fromDivisionName ? ` in ${report.fromDivisionName}` : ''}. Compare snapshots across
        two seasons to surface relegated fire-sale targets.
      </div>
    );
  }

  return (
    <div className="divide-y divide-slate-800/70">
      <div className="px-4 py-2 flex flex-wrap items-center gap-3 text-xs text-slate-400">
        <span className="inline-flex items-center gap-1.5 text-rose-400 font-semibold">
          <TrendingDown aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
          <span>
            {report.relegatedClubs.length} relegated{' '}
            {report.relegatedClubs.length === 1 ? 'club' : 'clubs'}
          </span>
        </span>
        <span className="font-mono tabular-nums text-emerald-400">
          {report.totalTargets} visible bargain {report.totalTargets === 1 ? 'target' : 'targets'}
        </span>
        {report.fromDivisionName && <span>Division: {report.fromDivisionName}</span>}
      </div>

      {report.relegatedClubs.map((club) => {
        const clubKey = String(normalizeClubUid(club.clubUid) ?? club.clubName);
        const hasMoreThanDefault = club.targets.length > DEFAULT_VISIBLE_TARGETS_PER_CLUB;
        const isExpanded = Boolean(expandedClubs[clubKey]);
        const visibleTargets =
          hasMoreThanDefault && !isExpanded
            ? club.targets.slice(0, DEFAULT_VISIBLE_TARGETS_PER_CLUB)
            : club.targets;

        return (
          <div key={clubKey} className="px-4 py-3 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-white">{club.clubName}</span>
                {club.previousPosition !== null && (
                  <StatusBadge tone="critical" size="sm" className="font-mono">
                    Finished #{club.previousPosition}
                  </StatusBadge>
                )}
                {club.reputation !== null && (
                  <span className="text-xs font-mono tabular-nums text-slate-400">
                    Rep {club.reputation.toLocaleString()}
                  </span>
                )}
                {club.weeklyWageBill !== null && club.weeklyWageBill > 0 && (
                  <span className="text-xs font-mono tabular-nums text-slate-400">
                    Wages {formatWeeklyWage(club.weeklyWageBill, currencySymbol)}
                  </span>
                )}
              </div>

              {onAskAnalystClub && (
                <PrimaryButton
                  variant="info"
                  size="sm"
                  onClick={() => onAskAnalystClub(club)}
                  className="whitespace-nowrap"
                >
                  <BarChart3 aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
                  <span>Scout Raid Targets</span>
                </PrimaryButton>
              )}
            </div>

            {club.targets.length === 0 ? (
              <p className="text-xs text-slate-400">
                No cached rival roster stored for {club.clubName} in the earlier snapshot.
              </p>
            ) : (
              <>
                <ScrollableTableRegion label={`${club.clubName} visible bargain transfer targets`}>
                  <table
                    id={`${tableIdPrefix}-${clubKey}`}
                    className="w-full text-left border-collapse text-xs"
                  >
                    <caption className="sr-only">
                      {club.clubName} visible bargain transfer targets
                    </caption>
                    <thead className="text-slate-400 font-mono uppercase border-b border-slate-800">
                      <tr>
                        <th scope="col" className="py-1 px-2">
                          Pos
                        </th>
                        <th scope="col" className="py-1 px-2">
                          Player
                        </th>
                        <th scope="col" className="py-1 px-2 text-right">
                          Age
                        </th>
                        <th scope="col" className="py-1 px-2 text-center">
                          Stars
                        </th>
                        <th scope="col" className="py-1 px-2 text-right">
                          Wage
                        </th>
                        <th scope="col" className="py-1 px-2 text-right">
                          Contract
                        </th>
                        <th scope="col" className="py-1 px-2">
                          Key 1-20
                        </th>
                        {showActionsColumn && (
                          <th scope="col" className="py-1 px-2 text-right">
                            Actions
                          </th>
                        )}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/70">
                      {visibleTargets.map((player) => {
                        const isTracked = Boolean(trackedTargetUids?.has(player.uid));
                        const resolveTarget = () =>
                          resolveRivalPlayerToRecruitmentTarget(player, {
                            clubName: club.clubName,
                            clubReputation: club.reputation,
                            shortlistOverlayTargets,
                            saveDate: toDate,
                          });

                        return (
                          <tr
                            key={`${club.clubName}-${player.uid}-${player.name}`}
                            className="hover:bg-slate-800/70 transition-colors"
                          >
                            <td className="py-1 px-2 font-mono font-semibold text-sky-400 whitespace-nowrap">
                              {player.position}
                            </td>
                            <th
                              scope="row"
                              className="py-1 px-2 font-normal text-left text-slate-100 whitespace-nowrap"
                            >
                              {onOpenShortlistTarget ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    captureEvent('relegated_raids_action_clicked', {
                                      action: 'inspect_target',
                                    });
                                    onOpenShortlistTarget(resolveTarget());
                                  }}
                                  className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center text-left font-medium text-slate-100 hover:text-emerald-300 hover:underline transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 rounded-md"
                                >
                                  {player.name}
                                </button>
                              ) : (
                                <span className="font-medium">{player.name}</span>
                              )}
                            </th>
                            <td className="py-1 px-2 text-right font-mono tabular-nums text-slate-400">
                              {player.age !== null ? player.age : MISSING_VALUE}
                            </td>
                            <td className="py-1 px-2 text-center font-mono tabular-nums text-amber-300 whitespace-nowrap">
                              {typeof player.abilityStars === 'number'
                                ? formatStarRating(player.abilityStars)
                                : MISSING_VALUE}
                            </td>
                            <td className="py-1 px-2 text-right font-mono tabular-nums text-slate-300 whitespace-nowrap">
                              {player.wagePw && player.wagePw > 0
                                ? formatWeeklyWage(player.wagePw, currencySymbol)
                                : MISSING_VALUE}
                            </td>
                            <td className="py-1 px-2 text-right font-mono tabular-nums text-slate-400 whitespace-nowrap">
                              {formatContractExpiry(player.contractEnd)}
                            </td>
                            <td className="py-1 px-2 font-mono tabular-nums text-slate-300 whitespace-nowrap">
                              {player.keyAttributes.length > 0
                                ? player.keyAttributes
                                    .map((a) => `${a.label} ${a.value}`)
                                    .join(' · ')
                                : MISSING_VALUE}
                            </td>
                            {showActionsColumn && (
                              <td className="py-1 px-2 text-right whitespace-nowrap">
                                <div className="inline-flex items-center justify-end gap-1.5">
                                  {onOpenShortlistTarget && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        captureEvent('relegated_raids_action_clicked', {
                                          action: 'inspect_target',
                                        });
                                        onOpenShortlistTarget(resolveTarget());
                                      }}
                                      aria-label={`Inspect ${player.name}`}
                                      className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900/70 px-2 py-1 text-xs font-semibold text-slate-200 hover:border-sky-500/50 hover:text-sky-300 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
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
                                      onClick={() => {
                                        captureEvent('relegated_raids_action_clicked', {
                                          action: 'track_toggle',
                                          tracked: !isTracked,
                                        });
                                        onToggleTrackTarget(resolveTarget());
                                      }}
                                      className={`min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-xs font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                                        isTracked
                                          ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25'
                                          : 'border-slate-700 bg-slate-900/70 text-slate-200 hover:border-sky-500/50 hover:text-sky-300'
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

                {hasMoreThanDefault && (
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs text-slate-400">
                    <span className="font-mono tabular-nums">
                      Showing {visibleTargets.length} of {club.targets.length} targets for{' '}
                      {club.clubName}
                    </span>
                    <DisclosureButton
                      expanded={isExpanded}
                      controlsId={`${tableIdPrefix}-${clubKey}`}
                      alwaysMounted
                      onClick={() => {
                        const nextExpanded = !isExpanded;
                        setExpandedClubs((prev) => ({ ...prev, [clubKey]: nextExpanded }));
                        captureEvent('relegated_raids_action_clicked', {
                          action: 'toggle_club_expand',
                          expanded: nextExpanded,
                          target_count: club.targets.length,
                        });
                      }}
                      className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900/70 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:border-emerald-500/50 hover:text-emerald-300 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                    >
                      {isExpanded ? (
                        <>
                          <ChevronUp className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          <span>Show Top {DEFAULT_VISIBLE_TARGETS_PER_CLUB}</span>
                        </>
                      ) : (
                        <>
                          <ChevronDown className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          <span>Show All ({club.targets.length})</span>
                        </>
                      )}
                    </DisclosureButton>
                  </div>
                )}
              </>
            )}
          </div>
        );
      })}
    </div>
  );
};
