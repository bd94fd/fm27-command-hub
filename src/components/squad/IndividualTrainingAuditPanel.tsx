/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Squad Training → Individual Focus & Traits audit panel (Roadmap: R519).
 * Displays filterable squad-wide individual focus attributes, live vs recommended
 * training intensity safety alerts, and visible-attribute trait advice.
 */

import React, { useMemo, useState } from 'react';
import { AlertTriangle, Search } from 'lucide-react';
import type { PlayerRecord } from '../../types/fm27';
import {
  auditSquadIndividualTraining,
  type ActiveInjuryLike,
  type IntensityAuditStatus,
  type PlayerTrainingAuditResult,
} from '../../utils/individualTrainingAudit';
import { getPrimaryPositionCode } from '../../utils/playerCardAnalysis';
import { MISSING_VALUE } from '../../utils/formatting';

export type AuditUnitFilter = 'all' | 'first' | 'u21';

export interface IndividualTrainingAuditPanelProps {
  players: readonly PlayerRecord[];
  activeInjuries?: readonly ActiveInjuryLike[];
  onSelectPlayer?: (player: PlayerRecord) => void;
}

function matchesUnitFilter(player: PlayerRecord, unit: AuditUnitFilter): boolean {
  if (unit === 'all') return true;
  if (unit === 'first') {
    if (player.squadUnit) return player.squadUnit === 'First Team';
    return player.status !== 'Youth';
  }
  if (player.squadUnit) {
    return (
      player.squadUnit === 'U21' || player.squadUnit === 'U18' || player.squadUnit === 'Reserves'
    );
  }
  return player.status === 'Youth';
}

function matchesSearchQuery(row: PlayerTrainingAuditResult, query: string): boolean {
  if (!query) return true;
  const haystacks = [
    row.player.name,
    row.player.position,
    row.primaryRoleName,
    row.intensity.statusLabel,
    row.intensity.livePlanLabel ?? '',
    ...row.recommendedFocus.map((f) => `${f.label} ${f.value}`),
    ...row.traitsToLearn.map((t) => `${t.trait} ${t.reason}`),
    ...row.traitsToUnlearn.map((t) => `${t.trait} ${t.reason}`),
  ];
  return haystacks.some((item) => item.toLowerCase().includes(query));
}

function intensityPillClasses(severity: IntensityAuditStatus['severity']): {
  pill: string;
  dot: string;
} {
  if (severity === 'critical') {
    return {
      pill: 'border-rose-500/40 bg-rose-500/15 text-rose-800 dark:text-rose-300',
      dot: 'bg-rose-500 dark:bg-rose-400',
    };
  }
  if (severity === 'warning') {
    return {
      pill: 'border-amber-500/40 bg-amber-500/15 text-amber-800 dark:text-amber-300',
      dot: 'bg-amber-500 dark:bg-amber-400',
    };
  }
  if (severity === 'optimal') {
    return {
      pill: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-800 dark:text-emerald-300',
      dot: 'bg-emerald-500 dark:bg-emerald-400',
    };
  }
  return {
    pill: 'border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400',
    dot: 'bg-slate-400 dark:bg-slate-500',
  };
}

const UNIT_OPTIONS: ReadonlyArray<{ id: AuditUnitFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'first', label: 'First Team' },
  { id: 'u21', label: 'U21 / Youth' },
];

export const IndividualTrainingAuditPanel: React.FC<IndividualTrainingAuditPanelProps> = ({
  players,
  activeInjuries = [],
  onSelectPlayer,
}) => {
  const [unitFilter, setUnitFilter] = useState<AuditUnitFilter>('all');
  const [flaggedOnly, setFlaggedOnly] = useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState<string>('');

  const rows = useMemo(
    () => auditSquadIndividualTraining(players, activeInjuries).rows,
    [players, activeInjuries],
  );

  const filteredRows = useMemo(() => {
    const trimmed = searchQuery.trim().toLowerCase();
    return rows.filter((row) => {
      if (!matchesUnitFilter(row.player, unitFilter)) return false;
      if (flaggedOnly && !row.isFlagged) return false;
      if (!matchesSearchQuery(row, trimmed)) return false;
      return true;
    });
  }, [rows, unitFilter, flaggedOnly, searchQuery]);

  const handleRowKeyDown = (e: React.KeyboardEvent, player: PlayerRecord) => {
    if (!onSelectPlayer) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onSelectPlayer(player);
    }
  };

  return (
    <div className="space-y-4 desktop-shell:space-y-3">
      {/* Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-2 desktop-shell:px-3 desktop-shell:py-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Squad Unit Filter"
            className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-950 p-0.5"
          >
            {UNIT_OPTIONS.map((opt) => {
              const active = unitFilter === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setUnitFilter(opt.id)}
                  className={`min-h-[44px] min-w-[44px] desktop-shell:min-h-[36px] px-3 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                    active
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            aria-pressed={flaggedOnly}
            onClick={() => setFlaggedOnly((prev) => !prev)}
            className={`min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 ${
              flaggedOnly
                ? 'border-amber-500/40 bg-amber-500/15 text-amber-800 dark:text-amber-300 hover:bg-amber-500/20'
                : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:border-amber-500/40'
            }`}
          >
            <AlertTriangle aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
            <span>Flagged Only</span>
          </button>
        </div>

        <div className="relative w-full sm:w-72">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400"
          />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            aria-label="Search player, focus, or trait"
            placeholder="Search player, focus, or trait..."
            className="min-h-[44px] desktop-shell:min-h-[36px] w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 pl-9 pr-3 py-1.5 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
          />
        </div>
      </div>

      {filteredRows.length === 0 ? (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 text-center space-y-2">
          <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            No players match the current audit filters.
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {flaggedOnly
              ? 'No players in this unit currently have an unsafe training intensity mismatch.'
              : 'Try broadening your unit filter or clearing your search text.'}
          </p>
          <button
            type="button"
            onClick={() => {
              setUnitFilter('all');
              setFlaggedOnly(false);
              setSearchQuery('');
            }}
            className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center justify-center rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-xs font-semibold text-emerald-800 dark:text-emerald-300 hover:bg-emerald-500/25 transition-colors cursor-pointer"
          >
            Reset filters
          </button>
        </div>
      ) : (
        <>
          {/* Desktop 6-Column Squad Audit Table */}
          <div className="hidden md:block rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-slate-500 dark:text-slate-400 type-label uppercase tracking-wider">
                    <th scope="col" className="py-2 desktop-shell:py-1.5 px-4 font-semibold">
                      Player
                    </th>
                    <th
                      scope="col"
                      className="py-2 desktop-shell:py-1.5 px-3 font-semibold text-center"
                    >
                      Age / Nat. Fit
                    </th>
                    <th scope="col" className="py-2 desktop-shell:py-1.5 px-3 font-semibold">
                      Live Plan
                    </th>
                    <th scope="col" className="py-2 desktop-shell:py-1.5 px-3 font-semibold">
                      Intensity Audit
                    </th>
                    <th scope="col" className="py-2 desktop-shell:py-1.5 px-3 font-semibold">
                      Recommended Focus
                    </th>
                    <th scope="col" className="py-2 desktop-shell:py-1.5 px-4 font-semibold">
                      Traits to Learn / Unlearn
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/80 dark:divide-slate-800/80 text-xs">
                  {filteredRows.map((row) => {
                    const posCode = getPrimaryPositionCode(row.player.position);
                    const ageNatFitWarning =
                      row.intensity.isVeteran || row.intensity.isLowNaturalFitness;
                    const pillStyle = intensityPillClasses(row.intensity.severity);
                    const interactive = Boolean(onSelectPlayer);
                    const allTraitActions = [
                      ...row.traitsToLearn.map((rec) => ({ kind: 'learn' as const, ...rec })),
                      ...row.traitsToUnlearn.map((rec) => ({ kind: 'unlearn' as const, ...rec })),
                    ];
                    const visibleTraitActions = allTraitActions.slice(0, 2);
                    const hiddenTraitActions = allTraitActions.slice(2);
                    return (
                      <tr
                        key={row.player.id}
                        tabIndex={interactive ? 0 : undefined}
                        role={interactive ? 'button' : undefined}
                        aria-label={
                          interactive
                            ? `Inspect ${row.player.name} individual training details`
                            : undefined
                        }
                        onClick={interactive ? () => onSelectPlayer?.(row.player) : undefined}
                        onKeyDown={interactive ? (e) => handleRowKeyDown(e, row.player) : undefined}
                        className={`transition-colors ${
                          interactive
                            ? 'cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-500'
                            : ''
                        }`}
                      >
                        {/* Player */}
                        <td className="py-2 px-4">
                          <div className="flex items-center gap-2">
                            <span className="inline-flex items-center justify-center min-w-[32px] h-5 px-1 rounded-md bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 type-meta font-semibold text-slate-700 dark:text-slate-200">
                              {posCode}
                            </span>
                            <div className="min-w-0">
                              <div className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                                {row.player.name}
                              </div>
                              <div className="type-meta text-slate-500 dark:text-slate-400 truncate">
                                {row.primaryRoleName}
                              </div>
                            </div>
                          </div>
                        </td>

                        {/* Age / Nat. Fit */}
                        <td className="py-2 px-3 text-center whitespace-nowrap">
                          <span
                            className={`inline-flex items-center font-mono tabular-nums px-2 py-0.5 rounded-md border text-xs font-medium ${
                              ageNatFitWarning
                                ? 'border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300'
                                : 'border-transparent text-slate-700 dark:text-slate-200'
                            }`}
                          >
                            {Number.isFinite(row.player.age) ? row.player.age : MISSING_VALUE} /{' '}
                            {row.naturalFitness ?? MISSING_VALUE}
                          </span>
                        </td>

                        {/* Live Plan */}
                        <td className="py-2 px-3 whitespace-nowrap">
                          <span className="inline-flex items-center px-2 py-0.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 type-meta font-medium text-slate-700 dark:text-slate-200">
                            {row.intensity.livePlanLabel ?? 'Not set'}
                          </span>
                        </td>

                        {/* Intensity Audit */}
                        <td className="py-2 px-3 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full border type-meta font-semibold ${pillStyle.pill}`}
                            title={
                              row.intensity.reasons.length > 0
                                ? row.intensity.reasons.join(' · ')
                                : row.intensity.statusLabel
                            }
                          >
                            <span
                              aria-hidden="true"
                              className={`h-1.5 w-1.5 rounded-full ${pillStyle.dot}`}
                            />
                            <span>{row.intensity.statusLabel}</span>
                          </span>
                        </td>

                        {/* Recommended Focus */}
                        <td className="py-2 px-3">
                          {row.recommendedFocus.length > 0 ? (
                            <div className="flex flex-wrap gap-1.5">
                              {row.recommendedFocus.map((focus) => (
                                <span
                                  key={focus.key}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 type-meta text-slate-600 dark:text-slate-300"
                                >
                                  <span>{focus.label}</span>
                                  <span className="font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                                    {focus.value}
                                  </span>
                                </span>
                              ))}
                            </div>
                          ) : (
                            <span className="type-meta text-slate-400">{MISSING_VALUE}</span>
                          )}
                        </td>

                        {/* Traits to Learn / Unlearn */}
                        <td className="py-2 px-4">
                          {row.hasTraitActions ? (
                            <div className="flex flex-wrap items-center gap-1">
                              {visibleTraitActions.map((rec) =>
                                rec.kind === 'learn' ? (
                                  <span
                                    key={`learn-${rec.trait}`}
                                    title={`Learn (${rec.reason})`}
                                    className="inline-flex items-center px-2 py-0.5 rounded-full border border-emerald-500/40 bg-emerald-500/15 type-meta font-semibold text-emerald-800 dark:text-emerald-300"
                                  >
                                    + {rec.trait}
                                  </span>
                                ) : (
                                  <span
                                    key={`unlearn-${rec.trait}`}
                                    title={`Unlearn (${rec.reason})`}
                                    className="inline-flex items-center px-2 py-0.5 rounded-full border border-rose-500/40 bg-rose-500/15 type-meta font-semibold text-rose-800 dark:text-rose-300"
                                  >
                                    - {rec.trait}
                                  </span>
                                ),
                              )}
                              {hiddenTraitActions.length > 0 && (
                                <span
                                  title={hiddenTraitActions
                                    .map(
                                      (rec) =>
                                        `${rec.kind === 'learn' ? '+ ' : '- '}${rec.trait} (${rec.reason})`,
                                    )
                                    .join(' · ')}
                                  className="inline-flex items-center px-2 py-0.5 rounded-full border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 type-meta font-semibold text-slate-700 dark:text-slate-300 whitespace-nowrap"
                                >
                                  +{hiddenTraitActions.length} more
                                </span>
                              )}
                            </div>
                          ) : (
                            <span className="type-meta text-slate-400">No trait actions</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Mobile Stacked Cards */}
          <div className="md:hidden space-y-3">
            {filteredRows.map((row) => {
              const posCode = getPrimaryPositionCode(row.player.position);
              const pillStyle = intensityPillClasses(row.intensity.severity);
              const ageNatFitWarning = row.intensity.isVeteran || row.intensity.isLowNaturalFitness;
              return (
                <div
                  key={row.player.id}
                  className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 space-y-2"
                >
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => onSelectPlayer?.(row.player)}
                      disabled={!onSelectPlayer}
                      className="min-h-[44px] flex-1 min-w-0 text-left flex items-center gap-2 cursor-pointer disabled:cursor-default focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 rounded-lg"
                    >
                      <span className="inline-flex items-center justify-center min-w-[32px] h-6 px-1 rounded-md bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 type-meta font-semibold text-slate-700 dark:text-slate-200 shrink-0">
                        {posCode}
                      </span>
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {row.player.name}
                        </div>
                        <div className="type-meta text-slate-500 dark:text-slate-400 truncate">
                          {row.primaryRoleName}
                        </div>
                      </div>
                    </button>
                    <span
                      className={`shrink-0 font-mono tabular-nums px-2 py-1 rounded-md border type-meta font-medium ${
                        ageNatFitWarning
                          ? 'border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300'
                          : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                      }`}
                    >
                      {Number.isFinite(row.player.age) ? row.player.age : MISSING_VALUE} /{' '}
                      {row.naturalFitness ?? MISSING_VALUE}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="inline-flex items-center px-2 py-0.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 type-meta font-medium text-slate-700 dark:text-slate-200">
                      {row.intensity.livePlanLabel ?? 'Not set'}
                    </span>
                    <span
                      className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full border type-meta font-semibold ${pillStyle.pill}`}
                    >
                      <span
                        aria-hidden="true"
                        className={`h-1.5 w-1.5 rounded-full ${pillStyle.dot}`}
                      />
                      <span>{row.intensity.statusLabel}</span>
                    </span>
                  </div>

                  {row.recommendedFocus.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {row.recommendedFocus.map((focus) => (
                        <span
                          key={focus.key}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 type-meta text-slate-600 dark:text-slate-300"
                        >
                          <span>{focus.label}</span>
                          <span className="font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                            {focus.value}
                          </span>
                        </span>
                      ))}
                    </div>
                  )}

                  {row.hasTraitActions && (
                    <div className="flex flex-wrap gap-1.5 pt-1 border-t border-slate-200 dark:border-slate-800">
                      {row.traitsToLearn.map((rec) => (
                        <span
                          key={`m-learn-${rec.trait}`}
                          className="inline-flex items-center px-2 py-0.5 rounded-full border border-emerald-500/40 bg-emerald-500/15 type-meta font-semibold text-emerald-800 dark:text-emerald-300"
                        >
                          + {rec.trait}
                        </span>
                      ))}
                      {row.traitsToUnlearn.map((rec) => (
                        <span
                          key={`m-unlearn-${rec.trait}`}
                          className="inline-flex items-center px-2 py-0.5 rounded-full border border-rose-500/40 bg-rose-500/15 type-meta font-semibold text-rose-800 dark:text-rose-300"
                        >
                          - {rec.trait}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
};
