/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Squad Training → Individual Focus & Traits audit panel (Roadmap: R519).
 * Displays filterable squad-wide individual focus attributes, live vs recommended
 * training intensity safety alerts, and visible-attribute trait advice.
 */

import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Search } from 'lucide-react';
import type { PlayerRecord } from '../../types/fm27';
import type { ImportCoverage } from '../../utils/emptyStateCopy';
import {
  auditSquadIndividualTraining,
  type ActiveInjuryLike,
  type IntensityAuditStatus,
  type PlayerTrainingAuditResult,
} from '../../utils/individualTrainingAudit';
import { getPrimaryPositionCode } from '../../utils/playerCardAnalysis';
import { MISSING_VALUE } from '../../utils/formatting';
import { MOBILE_LIST_PAGE_SIZE, nextWindowLimit, takeLeadingWindow } from '../../utils/listWindow';
import { captureEvent } from '../../utils/telemetry';
import { useInlineFocusHandoff } from '../../hooks/useInlineFocusHandoff';
import { useIsMobileViewport } from '../../hooks/useIsMobileViewport';
import type { SemanticTone } from '../../design/statusTokens';
import { MetricInfoPopover } from '../MetricInfoPopover';
import { ScrollableTableRegion } from '../ScrollableTableRegion';
import { FilterResultsStatus } from '../ui/FilterResultsStatus';
import { StatusBadge } from '../ui/StatusBadge';

export type AuditUnitFilter = 'all' | 'first' | 'u21';

export interface IndividualTrainingAuditPanelProps {
  players: readonly PlayerRecord[];
  activeInjuries?: readonly ActiveInjuryLike[];
  isFastSync?: boolean;
  importCoverage?: ImportCoverage;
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

function intensityBadgeStyle(severity: IntensityAuditStatus['severity']): {
  tone: SemanticTone;
  dot: string;
} {
  if (severity === 'critical') {
    return {
      tone: 'critical',
      dot: 'bg-rose-400',
    };
  }
  if (severity === 'warning') {
    return {
      tone: 'warning',
      dot: 'bg-amber-400',
    };
  }
  if (severity === 'optimal') {
    return {
      tone: 'positive',
      dot: 'bg-emerald-400',
    };
  }
  return {
    tone: 'neutral',
    dot: 'bg-slate-500',
  };
}

function countFilteredAuditRows(
  rows: readonly PlayerTrainingAuditResult[],
  unit: AuditUnitFilter,
  flaggedOnly: boolean,
  normalizedQuery: string,
): number {
  let count = 0;
  for (const row of rows) {
    if (!matchesUnitFilter(row.player, unit)) continue;
    if (flaggedOnly && !row.isFlagged) continue;
    if (!matchesSearchQuery(row, normalizedQuery)) continue;
    count += 1;
  }
  return count;
}

const DESKTOP_TRAINING_AUDIT_PAGE_SIZE = 25;

const UNIT_OPTIONS: ReadonlyArray<{ id: AuditUnitFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'first', label: 'First Team' },
  { id: 'u21', label: 'U21 / Youth' },
];

function renderIntensityPopover(row: PlayerTrainingAuditResult) {
  const pillStyle = intensityBadgeStyle(row.intensity.severity);
  const { reasons, statusLabel } = row.intensity;
  return (
    <MetricInfoPopover
      title={`${row.player.name} — ${statusLabel}`}
      description={reasons.length <= 1 ? (reasons[0] ?? statusLabel) : undefined}
      items={reasons.length > 1 ? reasons.map((reason) => ({ label: reason })) : undefined}
      ariaLabel={`Explain ${row.player.name} intensity audit: ${statusLabel}`}
      triggerTone={pillStyle.tone}
      triggerContent={
        <>
          <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${pillStyle.dot}`} />
          <span>{statusLabel}</span>
        </>
      }
    />
  );
}

function renderTraitPopover(
  playerName: string,
  kind: 'learn' | 'unlearn',
  trait: string,
  reason: string,
  key: string,
) {
  return (
    <MetricInfoPopover
      key={key}
      title={`${kind === 'learn' ? 'Learn' : 'Unlearn'}: ${trait}`}
      description={reason}
      ariaLabel={`Explain ${kind} trait ${trait} for ${playerName}`}
      triggerTone={kind === 'learn' ? 'positive' : 'critical'}
      triggerContent={kind === 'learn' ? `+ ${trait}` : `- ${trait}`}
    />
  );
}

export const IndividualTrainingAuditPanel: React.FC<IndividualTrainingAuditPanelProps> = ({
  players,
  activeInjuries = [],
  isFastSync = false,
  importCoverage,
  onSelectPlayer,
}) => {
  const isSquadViewImport = !isFastSync && importCoverage === 'squad_view';
  const hasIncompleteCoverage = Boolean(isFastSync || isSquadViewImport);
  const isMobileViewport = useIsMobileViewport('md');
  const [unitFilter, setUnitFilter] = useState<AuditUnitFilter>('all');
  const [flaggedOnly, setFlaggedOnly] = useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [desktopLimit, setDesktopLimit] = useState<number>(DESKTOP_TRAINING_AUDIT_PAGE_SIZE);
  const [mobileLimit, setMobileLimit] = useState<number>(MOBILE_LIST_PAGE_SIZE);
  const prevHasSearchRef = useRef<boolean>(false);
  const deferredSearchQuery = useDeferredValue(searchQuery);
  const focusHandoff = useInlineFocusHandoff();

  const rows = useMemo(
    () => auditSquadIndividualTraining(players, activeInjuries).rows,
    [players, activeInjuries],
  );

  const filteredRows = useMemo(() => {
    const trimmed = deferredSearchQuery.trim().toLowerCase();
    return rows.filter((row) => {
      if (!matchesUnitFilter(row.player, unitFilter)) return false;
      if (flaggedOnly && !row.isFlagged) return false;
      if (!matchesSearchQuery(row, trimmed)) return false;
      return true;
    });
  }, [rows, unitFilter, flaggedOnly, deferredSearchQuery]);

  useEffect(() => {
    setDesktopLimit(DESKTOP_TRAINING_AUDIT_PAGE_SIZE);
    setMobileLimit(MOBILE_LIST_PAGE_SIZE);
  }, [unitFilter, flaggedOnly, deferredSearchQuery]);

  const activeLimit = isMobileViewport ? mobileLimit : desktopLimit;
  const visibleRows = useMemo(
    () => takeLeadingWindow(filteredRows, activeLimit),
    [filteredRows, activeLimit],
  );

  const filterStatusMessage =
    filteredRows.length === 0
      ? '0 players match the current audit filters.'
      : `${filteredRows.length} ${
          filteredRows.length === 1 ? 'player' : 'players'
        } match the current audit filters.`;

  const filterStatusKey = `${filteredRows.length}|${unitFilter}|${flaggedOnly}|${deferredSearchQuery.trim()}`;

  const handleUnitFilterChange = (nextUnit: AuditUnitFilter) => {
    if (nextUnit === unitFilter) return;
    setUnitFilter(nextUnit);
    const trimmed = searchQuery.trim().toLowerCase();
    captureEvent('training_audit_filtered', {
      control: 'unit',
      unit: nextUnit,
      flagged_only: flaggedOnly,
      has_search: trimmed.length > 0,
      result_count: countFilteredAuditRows(rows, nextUnit, flaggedOnly, trimmed),
    });
  };

  const handleToggleFlaggedOnly = () => {
    const nextFlagged = !flaggedOnly;
    setFlaggedOnly(nextFlagged);
    const trimmed = searchQuery.trim().toLowerCase();
    captureEvent('training_audit_filtered', {
      control: 'flagged_only',
      unit: unitFilter,
      flagged_only: nextFlagged,
      has_search: trimmed.length > 0,
      result_count: countFilteredAuditRows(rows, unitFilter, nextFlagged, trimmed),
    });
  };

  const handleSearchChange = (nextValue: string) => {
    setSearchQuery(nextValue);
    const trimmed = nextValue.trim().toLowerCase();
    const nextHasSearch = trimmed.length > 0;
    if (nextHasSearch !== prevHasSearchRef.current) {
      prevHasSearchRef.current = nextHasSearch;
      captureEvent('training_audit_filtered', {
        control: 'search',
        unit: unitFilter,
        flagged_only: flaggedOnly,
        has_search: nextHasSearch,
        result_count: countFilteredAuditRows(rows, unitFilter, flaggedOnly, trimmed),
      });
    }
  };

  const handleResetFilters = () => {
    focusHandoff.requestFocus(['search-input', 'unit-all']);
    setUnitFilter('all');
    setFlaggedOnly(false);
    setSearchQuery('');
    prevHasSearchRef.current = false;
    captureEvent('training_audit_filtered', {
      control: 'reset',
      unit: 'all',
      flagged_only: false,
      has_search: false,
      result_count: rows.length,
    });
  };

  const desktopTableBody = useMemo(
    () => (
      <tbody className="divide-y divide-slate-800/80 text-xs">
        {visibleRows.map((row) => {
          const posCode = getPrimaryPositionCode(row.player.position);
          const ageNatFitWarning = row.intensity.isVeteran || row.intensity.isLowNaturalFitness;
          const interactive = Boolean(onSelectPlayer);
          const allTraitActions = [
            ...row.traitsToLearn.map((rec) => ({ kind: 'learn' as const, ...rec })),
            ...row.traitsToUnlearn.map((rec) => ({ kind: 'unlearn' as const, ...rec })),
          ];
          const visibleTraitActions = allTraitActions.slice(0, 2);
          const hiddenTraitActions = allTraitActions.slice(2);
          const playerIdentity = (
            <>
              <span className="inline-flex items-center justify-center min-w-[32px] h-5 px-1 rounded-md bg-slate-800 border border-slate-700 type-meta font-semibold text-slate-200">
                {posCode}
              </span>
              <div className="min-w-0">
                <div className="font-semibold text-slate-100 truncate">{row.player.name}</div>
                <div className="type-meta text-slate-400 truncate">{row.primaryRoleName}</div>
              </div>
            </>
          );
          return (
            <tr
              key={row.player.id}
              onClick={interactive ? () => onSelectPlayer?.(row.player) : undefined}
              className={`transition-colors ${
                interactive ? 'cursor-pointer hover:bg-slate-800/70' : ''
              }`}
            >
              {/* Player */}
              <th scope="row" className="py-2 px-4 font-normal text-left">
                {interactive ? (
                  <button
                    ref={focusHandoff.registerTarget(`desktop-player:${row.player.id}`)}
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onSelectPlayer?.(row.player);
                    }}
                    className="min-h-[44px] desktop-shell:min-h-[36px] py-1 flex items-center gap-2 text-left rounded-md cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                  >
                    {playerIdentity}
                    <span className="sr-only">, inspect individual training details</span>
                  </button>
                ) : (
                  <div className="flex items-center gap-2">{playerIdentity}</div>
                )}
              </th>

              {/* Age / Nat. Fit */}
              <td className="py-2 px-3 text-center whitespace-nowrap">
                {ageNatFitWarning ? (
                  <StatusBadge
                    tone="warning"
                    size="sm"
                    className="font-mono tabular-nums font-medium"
                  >
                    {Number.isFinite(row.player.age) ? row.player.age : MISSING_VALUE} /{' '}
                    {row.naturalFitness ?? MISSING_VALUE}
                  </StatusBadge>
                ) : (
                  <span className="inline-flex items-center font-mono tabular-nums px-2 py-0.5 text-xs font-medium text-slate-200">
                    {Number.isFinite(row.player.age) ? row.player.age : MISSING_VALUE} /{' '}
                    {row.naturalFitness ?? MISSING_VALUE}
                  </span>
                )}
              </td>

              {/* Live Plan */}
              <td className="py-2 px-3 whitespace-nowrap">
                <span className="inline-flex items-center px-2 py-0.5 rounded-md border border-slate-700 bg-slate-800 type-meta font-medium text-slate-200">
                  {row.intensity.livePlanLabel ?? 'Not set'}
                </span>
              </td>

              {/* Intensity Audit */}
              <td className="py-2 px-3 whitespace-nowrap">{renderIntensityPopover(row)}</td>

              {/* Recommended Focus */}
              <td className="py-2 px-3">
                {row.recommendedFocus.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {row.recommendedFocus.map((focus) => (
                      <span
                        key={focus.key}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-slate-700 surface-recessed type-meta text-slate-300"
                      >
                        <span>{focus.label}</span>
                        <span className="font-mono font-semibold text-slate-100 tabular-nums">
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
                      renderTraitPopover(
                        row.player.name,
                        rec.kind,
                        rec.trait,
                        rec.reason,
                        `${rec.kind}-${rec.trait}`,
                      ),
                    )}
                    {hiddenTraitActions.length > 0 && (
                      <MetricInfoPopover
                        title={`Additional traits for ${row.player.name}`}
                        description={`${hiddenTraitActions.length} additional recommended trait ${hiddenTraitActions.length === 1 ? 'action' : 'actions'}:`}
                        items={hiddenTraitActions.map((rec) => ({
                          label: `${rec.kind === 'learn' ? '+ ' : '- '}${rec.trait}`,
                          detail: rec.reason,
                        }))}
                        ariaLabel={`Show ${hiddenTraitActions.length} more trait recommendations for ${row.player.name}`}
                        triggerTone="neutral"
                        triggerContent={`+${hiddenTraitActions.length} more`}
                      />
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
    ),
    [visibleRows, onSelectPlayer, focusHandoff.registerTarget],
  );

  const mobileCardsList = useMemo(
    () => (
      <div data-testid="individual-training-audit-mobile-cards" className="space-y-3">
        {visibleRows.map((row) => {
          const posCode = getPrimaryPositionCode(row.player.position);
          const ageNatFitWarning = row.intensity.isVeteran || row.intensity.isLowNaturalFitness;
          return (
            <div
              key={row.player.id}
              className="rounded-xl border border-slate-800 surface-elevated p-3 space-y-2"
            >
              <div className="flex items-start justify-between gap-2">
                <button
                  ref={focusHandoff.registerTarget(`mobile-player:${row.player.id}`)}
                  type="button"
                  onClick={() => onSelectPlayer?.(row.player)}
                  disabled={!onSelectPlayer}
                  className="min-h-[44px] flex-1 min-w-0 text-left flex items-center gap-2 cursor-pointer disabled:cursor-default focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 rounded-lg"
                >
                  <span className="inline-flex items-center justify-center min-w-[32px] h-6 px-1 rounded-md bg-slate-800 border border-slate-700 type-meta font-semibold text-slate-200 shrink-0">
                    {posCode}
                  </span>
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-slate-100 truncate">
                      {row.player.name}
                    </div>
                    <div className="type-meta text-slate-400 truncate">{row.primaryRoleName}</div>
                  </div>
                </button>
                <StatusBadge
                  tone={ageNatFitWarning ? 'warning' : 'neutral'}
                  className="shrink-0 font-mono tabular-nums font-medium"
                >
                  {Number.isFinite(row.player.age) ? row.player.age : MISSING_VALUE} /{' '}
                  {row.naturalFitness ?? MISSING_VALUE}
                </StatusBadge>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <span className="inline-flex items-center px-2 py-0.5 rounded-md border border-slate-700 bg-slate-800 type-meta font-medium text-slate-200">
                  {row.intensity.livePlanLabel ?? 'Not set'}
                </span>
                {renderIntensityPopover(row)}
              </div>

              {row.recommendedFocus.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {row.recommendedFocus.map((focus) => (
                    <span
                      key={focus.key}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-slate-700 surface-recessed type-meta text-slate-300"
                    >
                      <span>{focus.label}</span>
                      <span className="font-mono font-semibold text-slate-100 tabular-nums">
                        {focus.value}
                      </span>
                    </span>
                  ))}
                </div>
              )}

              {row.hasTraitActions && (
                <div className="flex flex-wrap gap-1.5 pt-1 border-t border-slate-800">
                  {row.traitsToLearn.map((rec) =>
                    renderTraitPopover(
                      row.player.name,
                      'learn',
                      rec.trait,
                      rec.reason,
                      `m-learn-${rec.trait}`,
                    ),
                  )}
                  {row.traitsToUnlearn.map((rec) =>
                    renderTraitPopover(
                      row.player.name,
                      'unlearn',
                      rec.trait,
                      rec.reason,
                      `m-unlearn-${rec.trait}`,
                    ),
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    ),
    [visibleRows, onSelectPlayer, focusHandoff.registerTarget],
  );

  const pageSize = isMobileViewport ? MOBILE_LIST_PAGE_SIZE : DESKTOP_TRAINING_AUDIT_PAGE_SIZE;
  const remainingRows = filteredRows.length - visibleRows.length;
  const nextStep = Math.min(pageSize, remainingRows);
  const setActiveLimit = isMobileViewport ? setMobileLimit : setDesktopLimit;
  const expandRowsWindow = (nextLimit: number) => {
    const firstRevealed = filteredRows[visibleRows.length];
    const rowTargetKey = firstRevealed
      ? `${isMobileViewport ? 'mobile-player' : 'desktop-player'}:${firstRevealed.player.id}`
      : null;
    focusHandoff.requestFocus(
      rowTargetKey ? [rowTargetKey, 'search-input', 'unit-all'] : ['search-input', 'unit-all'],
    );
    setActiveLimit(nextLimit);
  };
  const paginationBar =
    remainingRows > 0 ? (
      <div
        data-testid="individual-training-audit-pagination"
        className={`flex flex-wrap items-center justify-between gap-2 px-3 py-2 surface-recessed ${
          isMobileViewport ? 'rounded-xl border border-slate-800' : 'border-t border-slate-800'
        }`}
      >
        <span className="type-meta font-mono tabular-nums text-slate-400">
          Showing {visibleRows.length} of {filteredRows.length} players
        </span>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() =>
              expandRowsWindow(nextWindowLimit(activeLimit, pageSize, filteredRows.length))
            }
            className="min-h-[44px] desktop-shell:min-h-[36px] rounded-lg border border-slate-700 bg-slate-800/70 px-3 py-1 text-xs font-semibold text-slate-200 hover:bg-slate-800 cursor-pointer transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
          >
            Show {nextStep} more
          </button>
          {remainingRows > pageSize && (
            <button
              type="button"
              onClick={() => expandRowsWindow(filteredRows.length)}
              className="min-h-[44px] desktop-shell:min-h-[36px] rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 py-1 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/25 cursor-pointer transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
            >
              Show all ({filteredRows.length})
            </button>
          )}
        </div>
      </div>
    ) : null;

  return (
    <div className="space-y-4 desktop-shell:space-y-3">
      {hasIncompleteCoverage && (
        <div
          data-testid="individual-training-coverage-note"
          role="status"
          className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-100"
        >
          {isFastSync
            ? 'Partial intensity audit: Fast Sync skips global injuries, so injured players may not be flagged.'
            : 'Partial intensity audit: Squad View omits active injuries and live training intensities. Focus and trait recommendations remain available.'}
        </div>
      )}

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 surface-elevated px-4 py-2 desktop-shell:px-3 desktop-shell:py-1.5">
        <div className="flex flex-wrap items-center gap-2 min-w-0 max-w-full">
          <div
            role="group"
            aria-label="Squad Unit Filter"
            className="inline-flex flex-wrap items-center gap-0.5 max-w-full rounded-lg border border-slate-800 surface-recessed p-0.5"
          >
            {UNIT_OPTIONS.map((opt) => {
              const active = unitFilter === opt.id;
              return (
                <button
                  key={opt.id}
                  ref={opt.id === 'all' ? focusHandoff.registerTarget('unit-all') : undefined}
                  type="button"
                  aria-pressed={active}
                  onClick={() => handleUnitFilterChange(opt.id)}
                  className={`min-h-[44px] min-w-[44px] desktop-shell:min-h-[36px] px-3 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                    active
                      ? 'bg-slate-800 text-slate-100 shadow-xs'
                      : 'text-slate-400 hover:text-slate-100'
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
            onClick={handleToggleFlaggedOnly}
            className={`min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 ${
              flaggedOnly
                ? 'border-amber-500/40 bg-amber-500/15 text-amber-300 hover:bg-amber-500/20'
                : 'border-slate-700 bg-slate-800 text-slate-300 hover:border-amber-500/40'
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
            ref={focusHandoff.registerTarget('search-input')}
            type="search"
            value={searchQuery}
            onChange={(e) => handleSearchChange(e.target.value)}
            aria-label="Search player, focus, or trait"
            placeholder="Search player, focus, or trait..."
            className="min-h-[44px] desktop-shell:min-h-[36px] w-full rounded-lg border border-slate-800 surface-recessed pl-9 pr-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-400 focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
          />
        </div>
      </div>

      <FilterResultsStatus
        message={filterStatusMessage}
        changeKey={filterStatusKey}
        testId="individual-training-audit-filter-status"
      />

      {filteredRows.length === 0 ? (
        <div className="rounded-xl border border-slate-800 surface-elevated p-6 text-center space-y-2">
          <p className="text-sm font-semibold text-slate-100">
            No players match the current audit filters.
          </p>
          <p className="text-xs text-slate-400">
            {flaggedOnly
              ? isFastSync
                ? 'No flagged intensity mismatches in Fast Sync, but global injuries were skipped. Run Full Sync to verify injured players are not on heavy training.'
                : isSquadViewImport
                  ? 'Intensity mismatch checks require active injuries and live training intensities from a full .fm save.'
                  : 'No players in this unit currently have an unsafe training intensity mismatch.'
              : 'Try broadening your unit filter or clearing your search text.'}
          </p>
          <button
            type="button"
            onClick={handleResetFilters}
            className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center justify-center rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/25 transition-colors cursor-pointer"
          >
            Reset filters
          </button>
        </div>
      ) : isMobileViewport ? (
        <div className="space-y-3">
          {mobileCardsList}
          {paginationBar}
        </div>
      ) : (
        <div
          data-testid="individual-training-audit-desktop-table"
          className="rounded-xl border border-slate-800 surface-elevated overflow-hidden"
        >
          <ScrollableTableRegion label="Squad individual training audit">
            <table className="w-full text-left border-collapse">
              <caption className="sr-only">Squad individual training audit</caption>
              <thead>
                <tr className="surface-strip text-slate-400 type-label uppercase tracking-wider">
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
              {desktopTableBody}
            </table>
          </ScrollableTableRegion>
          {paginationBar}
        </div>
      )}
    </div>
  );
};
