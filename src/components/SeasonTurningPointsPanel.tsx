/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Lazy-loaded Season Recap Turning Points simulator panel.
 * Ranks the top 3 played domestic league fixtures and recalculates
 * counterfactual standings for both the managed club and affected opponents
 * strictly in ephemeral React state (zero storage keys, zero raw CA/PA).
 */

import React, { useMemo, useState } from 'react';
import { RotateCcw, Upload } from 'lucide-react';
import type { CompetitionRegistrationRules } from '../types/fmSave';
import type { StandingsZone } from '../utils/divisionComparison';
import { formatOrdinal } from '../utils/formatting';
import type { SeasonRecapLeagueSnapshot } from '../utils/seasonRecapAwards';
import {
  buildSeasonTurningPoints,
  recalculateTurningPointsStandings,
  type TurningPointOutcome,
} from '../utils/seasonTurningPoints';
import { captureEvent } from '../utils/telemetry';
import { useInlineFocusHandoff } from '../hooks/useInlineFocusHandoff';
import { ScrollableTableRegion } from './ScrollableTableRegion';
import { ToggleButton } from './ToggleButton';
import { InlineMetricStrip } from './shell/InlineMetricStrip';
import { PartialSaveNotice } from './ui/PartialSaveNotice';
import { SectionHeading } from './ui/SectionHeading';
import { StatusBadge } from './ui/StatusBadge';

export interface SeasonTurningPointsPanelProps {
  clubName: string;
  leagueStanding?: SeasonRecapLeagueSnapshot | null;
  competitionRules?: CompetitionRegistrationRules | null;
  isDemoMode?: boolean;
  isFastSync?: boolean;
  onRequestFullSync?: () => void;
  onRequestImport?: () => void;
}

const OUTCOME_OPTIONS: ReadonlyArray<{ value: TurningPointOutcome; label: string }> = [
  { value: 'W', label: 'Win' },
  { value: 'D', label: 'Draw' },
  { value: 'L', label: 'Loss' },
];

function getOutcomeLabel(outcome: TurningPointOutcome): string {
  if (outcome === 'W') return 'Win';
  if (outcome === 'D') return 'Draw';
  return 'Loss';
}

function getActualOutcomeTextClass(outcome: TurningPointOutcome): string {
  if (outcome === 'W') return 'text-emerald-300';
  if (outcome === 'D') return 'text-amber-300';
  return 'text-rose-300';
}

function getZoneDisplayLabel(zone: StandingsZone, position: number): string | null {
  if (zone === 'promotion') return position === 1 ? 'Title / Promotion' : 'Promotion Zone';
  if (zone === 'playoff') return 'Playoff Zone';
  if (zone === 'relegation') return 'Relegation Zone';
  return null;
}

function getZoneShortBadge(
  zone: StandingsZone,
): { label: string; tone: 'positive' | 'warning' | 'critical' } | null {
  if (zone === 'promotion') return { label: 'PROM', tone: 'positive' };
  if (zone === 'playoff') return { label: 'PO', tone: 'warning' };
  if (zone === 'relegation') return { label: 'REL', tone: 'critical' };
  return null;
}

function getZoneBorderClass(zone: StandingsZone): string {
  if (zone === 'promotion') return 'border-l-2 border-l-emerald-500';
  if (zone === 'playoff') return 'border-l-2 border-l-amber-500';
  if (zone === 'relegation') return 'border-l-2 border-l-rose-500';
  return '';
}

function formatSignedNumber(value: number): string {
  if (value > 0) return `+${value}`;
  return String(value);
}

function formatPlaceDelta(delta: number): string {
  if (delta === 0) return '0 places';
  const abs = Math.abs(delta);
  const unit = abs === 1 ? 'place' : 'places';
  return `${delta > 0 ? '+' : '-'}${abs} ${unit}`;
}

function getSimulatedZoneDisplayLabel(
  simulatedZone: StandingsZone,
  simulatedPosition: number,
  actualZone: StandingsZone,
  zoneChanged: boolean,
): string | null {
  const directLabel = getZoneDisplayLabel(simulatedZone, simulatedPosition);
  if (directLabel) return directLabel;
  if (!zoneChanged) return null;
  return actualZone === 'relegation' ? 'Safety' : 'Mid-table';
}

function getZoneChangeBadgeTone(
  simulatedZone: StandingsZone,
  actualZone: StandingsZone,
): 'positive' | 'warning' | 'critical' {
  if (simulatedZone === 'promotion') return 'positive';
  if (simulatedZone === 'relegation') return 'critical';
  if (simulatedZone === 'none' && actualZone === 'relegation') return 'positive';
  return 'warning';
}

export const SeasonTurningPointsPanel: React.FC<SeasonTurningPointsPanelProps> = ({
  clubName,
  leagueStanding,
  competitionRules = null,
  isDemoMode = false,
  isFastSync = false,
  onRequestFullSync,
  onRequestImport,
}) => {
  const report = useMemo(
    () =>
      buildSeasonTurningPoints({
        clubName,
        leagueStanding,
        competitionRules,
        isFastSync,
      }),
    [clubName, leagueStanding, competitionRules, isFastSync],
  );

  // Ephemeral React state only — never persisted to localStorage, sessionStorage, or IndexedDB.
  const [overrides, setOverrides] = useState<Record<string, TurningPointOutcome>>({});
  const focusHandoff = useInlineFocusHandoff();

  const validOverrides = useMemo(() => {
    const validIds = new Set(report.turningPoints.map((tp) => tp.id));
    const filtered: Record<string, TurningPointOutcome> = {};
    for (const [id, outcome] of Object.entries(overrides)) {
      if (validIds.has(id)) {
        filtered[id] = outcome;
      }
    }
    return filtered;
  }, [overrides, report.turningPoints]);

  const simulated = useMemo(() => {
    if (!report.available || report.managedClubUid === null || !leagueStanding?.rows) {
      return null;
    }
    return recalculateTurningPointsStandings({
      rows: leagueStanding.rows,
      managedClubUid: report.managedClubUid,
      matches: report.turningPoints,
      overrides: validOverrides,
      competitionRules,
      totalTeams: report.totalTeams,
    });
  }, [report, leagueStanding, validOverrides, competitionRules]);

  if (!report.available || !simulated) {
    if (
      isFastSync ||
      report.unavailableReason === 'fast_sync' ||
      report.unavailableReason === 'no_fixtures'
    ) {
      return (
        <PartialSaveNotice
          variant="inline"
          tone="amber"
          testId="season-recap-turning-points-notice"
          title="Turning-point simulation requires Full Sync"
          description={
            isFastSync || report.unavailableReason === 'fast_sync'
              ? 'Fast Sync skips division match fixtures. Run a Full Sync to rank your top 3 league turning points and simulate counterfactual standings.'
              : 'Decoded domestic league fixtures are missing from this save snapshot. Run a Full Sync to unlock turning-point simulation.'
          }
          onAction={onRequestFullSync}
          telemetryEventName="full_sync_cta_clicked"
          telemetrySource="season_recap"
        />
      );
    }

    if (isDemoMode && report.unavailableReason === 'no_standings') {
      return (
        <PartialSaveNotice
          variant="inline"
          tone="sky"
          testId="season-recap-turning-points-notice"
          icon={<Upload className="h-4 w-4" aria-hidden="true" />}
          title="Turning Points requires a real .fm save"
          description="Demo Mode uses a sample club without full division standings or league fixture tables. Import a real .fm save to rank decisive matches and simulate counterfactual finishes."
          actionLabel="Import .fm Save"
          onAction={onRequestImport}
        />
      );
    }

    if (report.unavailableReason === 'no_played_matches') {
      return (
        <div
          data-testid="season-recap-turning-points-empty"
          className="rounded-xl border border-slate-800 bg-slate-900/50 p-4 text-center space-y-1"
        >
          <p className="heading-card text-slate-100">No played league turning points yet.</p>
          <p className="type-body text-slate-400">
            Play domestic league fixtures in {report.competitionName} to rank decisive six-pointer
            matches and simulate counterfactual finishes.
          </p>
        </div>
      );
    }

    const recoveryAction = onRequestFullSync ?? onRequestImport;
    const recoveryLabel = onRequestFullSync ? 'Run Full Sync' : 'Import .fm Save';
    const isClubNotFound = report.unavailableReason === 'club_not_found';

    return (
      <PartialSaveNotice
        variant="inline"
        tone="amber"
        testId="season-recap-turning-points-notice"
        title={
          isClubNotFound
            ? 'Managed club not matched in division table'
            : 'Division standings unavailable for this save'
        }
        description={
          isClubNotFound
            ? `Could not match ${clubName} in the decoded ${report.competitionName} standings table. Run a Full Sync or re-import your .fm save to refresh club standings.`
            : 'Full domestic league standings are missing from this save snapshot. Run a Full Sync or import a real .fm save to unlock turning-point simulation.'
        }
        actionLabel={recoveryLabel}
        onAction={recoveryAction}
        telemetryEventName={onRequestFullSync ? 'full_sync_cta_clicked' : undefined}
        telemetrySource={onRequestFullSync ? 'season_recap' : undefined}
      />
    );
  }

  const { summary, neighborRows, neighborWindowLabel } = simulated;
  const activeFlipCount = summary.activeFlipCount;
  const simulatedZoneLabel = getSimulatedZoneDisplayLabel(
    summary.simulatedZone,
    summary.simulatedPosition,
    summary.actualZone,
    summary.zoneChanged,
  );
  const actualZoneLabel = getZoneDisplayLabel(summary.actualZone, summary.actualPosition);

  const summaryToneClass =
    summary.positionDelta > 0 || (summary.positionDelta === 0 && summary.pointsDelta > 0)
      ? 'text-emerald-300'
      : summary.positionDelta < 0 || (summary.positionDelta === 0 && summary.pointsDelta < 0)
        ? 'text-rose-300'
        : 'text-slate-200';

  const handleOutcomeSelect = (
    matchId: string,
    matchRank: number,
    actualOutcome: TurningPointOutcome,
    nextOutcome: TurningPointOutcome,
  ) => {
    let nextOverrides: Record<string, TurningPointOutcome>;
    let action: 'outcome_flipped' | 'outcome_reverted';

    if (nextOutcome === actualOutcome) {
      if (!(matchId in validOverrides)) return;
      nextOverrides = { ...validOverrides };
      delete nextOverrides[matchId];
      action = 'outcome_reverted';
    } else {
      if (validOverrides[matchId] === nextOutcome) return;
      nextOverrides = { ...validOverrides, [matchId]: nextOutcome };
      action = 'outcome_flipped';
    }

    const nextSimulated =
      report.managedClubUid !== null && leagueStanding?.rows
        ? recalculateTurningPointsStandings({
            rows: leagueStanding.rows,
            managedClubUid: report.managedClubUid,
            matches: report.turningPoints,
            overrides: nextOverrides,
            competitionRules,
            totalTeams: report.totalTeams,
          })
        : null;

    captureEvent('season_recap_turning_points_interacted', {
      action,
      active_flip_count:
        nextSimulated?.summary.activeFlipCount ?? Object.keys(nextOverrides).length,
      match_rank: matchRank,
      zone_changed: nextSimulated?.summary.zoneChanged ?? false,
    });

    setOverrides(nextOverrides);
  };

  const handleResetFlips = () => {
    if (activeFlipCount === 0) return;
    const firstMatch = report.turningPoints[0];
    if (firstMatch) {
      focusHandoff.requestFocus([
        `outcome:${firstMatch.id}:${firstMatch.actualOutcome}`,
        ...OUTCOME_OPTIONS.map((opt) => `outcome:${firstMatch.id}:${opt.value}`),
      ]);
    }
    captureEvent('season_recap_turning_points_interacted', {
      action: 'flips_reset',
      active_flip_count: 0,
      zone_changed: false,
    });
    setOverrides({});
  };

  return (
    <div
      data-testid="season-recap-turning-points-panel"
      className="flex flex-col lg:flex-row gap-4"
    >
      {/* Left Column (55% on desktop): Top 3 Turning Points */}
      <div className="w-full lg:w-[55%] flex flex-col gap-3 min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <SectionHeading level={3} scale="card" className="text-white">
              Top {report.turningPoints.length} Turning{' '}
              {report.turningPoints.length === 1 ? 'Point' : 'Points'}
            </SectionHeading>
            {activeFlipCount > 0 && (
              <StatusBadge tone="info" size="xs" className="font-mono">
                {activeFlipCount} {activeFlipCount === 1 ? 'flip' : 'flips'}
              </StatusBadge>
            )}
          </div>
          <button
            type="button"
            onClick={handleResetFlips}
            disabled={activeFlipCount === 0}
            className="min-h-[44px] desktop-shell:min-h-[32px] px-3 py-1 rounded-lg border border-slate-700 bg-slate-900 text-slate-200 hover:border-sky-500/60 hover:text-white disabled:opacity-45 disabled:cursor-not-allowed font-mono type-meta font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
          >
            <RotateCcw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>Reset flips</span>
          </button>
        </div>

        <div className="flex flex-col gap-3">
          {report.turningPoints.map((match) => {
            const selectedOutcome = validOverrides[match.id] ?? match.actualOutcome;
            const isFlipped = selectedOutcome !== match.actualOutcome;
            return (
              <article
                key={match.id}
                data-testid={`turning-point-card-${match.rank}`}
                className={`rounded-xl border p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors ${
                  isFlipped ? 'border-sky-500/50 bg-sky-500/5' : 'border-slate-800 bg-slate-900/50'
                }`}
              >
                <div className="flex flex-col sm:flex-row items-start gap-2 sm:gap-3 min-w-0">
                  <StatusBadge
                    tone={match.rank === 1 ? 'info' : 'neutral'}
                    size="sm"
                    className="font-mono tabular-nums shrink-0"
                  >
                    #{match.rank}
                  </StatusBadge>
                  <div className="w-full min-w-0 space-y-1">
                    <div className="heading-card text-slate-100 leading-snug break-words">
                      vs {match.opponentName} ({match.venue})
                    </div>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 type-meta">
                      <span className="font-mono text-slate-400 tabular-nums whitespace-normal break-words max-w-full">
                        {match.dateLabel}
                      </span>
                      <span
                        className={`font-mono tabular-nums whitespace-normal break-words max-w-full ${getActualOutcomeTextClass(match.actualOutcome)}`}
                      >
                        Actual: {match.scoreline} {getOutcomeLabel(match.actualOutcome)}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 type-body text-slate-400">
                      <span>{match.impactNote}</span>
                      {isFlipped && (
                        <StatusBadge tone="info" size="xs" className="font-mono">
                          Flipped
                        </StatusBadge>
                      )}
                    </div>
                  </div>
                </div>

                <div
                  role="group"
                  aria-label={`Simulate outcome vs ${match.opponentName}`}
                  className="flex flex-wrap max-w-full gap-1 sm:inline-flex sm:shrink-0 surface-recessed p-1 rounded-lg border border-slate-800 self-start sm:self-center"
                >
                  {OUTCOME_OPTIONS.map((opt) => {
                    const isSelected = selectedOutcome === opt.value;
                    return (
                      <ToggleButton
                        key={opt.value}
                        ref={focusHandoff.registerTarget(`outcome:${match.id}:${opt.value}`)}
                        pressed={isSelected}
                        onClick={() =>
                          handleOutcomeSelect(match.id, match.rank, match.actualOutcome, opt.value)
                        }
                        className={`min-h-[44px] min-w-[44px] desktop-shell:min-h-[30px] desktop-shell:min-w-0 px-3 py-1 rounded-md border font-mono type-meta transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                          isSelected
                            ? 'bg-sky-500/15 border-sky-500/40 text-sky-200 font-semibold'
                            : 'border-transparent text-slate-400 hover:text-slate-100'
                        }`}
                      >
                        {opt.label}
                      </ToggleButton>
                    );
                  })}
                </div>
              </article>
            );
          })}
        </div>
      </div>

      {/* Right Column (45% on desktop): Counterfactual Outcome + Neighbor Standings */}
      <div className="w-full lg:w-[45%] flex flex-col gap-3 min-w-0">
        <div
          data-testid="turning-points-counterfactual-summary"
          role="status"
          aria-live="polite"
          className="rounded-xl border border-slate-800 bg-slate-900/50 p-3 space-y-2"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="type-label uppercase text-slate-400">Counterfactual Outcome</span>
            {summary.zoneChanged && simulatedZoneLabel && (
              <StatusBadge
                data-testid="turning-points-zone-change-badge"
                tone={getZoneChangeBadgeTone(summary.simulatedZone, summary.actualZone)}
                size="xs"
              >
                {actualZoneLabel
                  ? `${actualZoneLabel} → ${simulatedZoneLabel}`
                  : simulatedZoneLabel}
              </StatusBadge>
            )}
          </div>

          <InlineMetricStrip
            size="summary"
            ariaLabel="Counterfactual outcome comparison"
            gridClassName="grid-cols-1 sm:grid-cols-2"
            items={[
              {
                id: 'actual',
                label: 'Actual',
                value: formatOrdinal(summary.actualPosition),
                sublabel: `${summary.actualPoints} pts${actualZoneLabel ? ` · ${actualZoneLabel}` : ''}`,
                valueClassName: 'text-slate-100',
              },
              {
                id: 'simulated',
                label: 'Simulated',
                value: formatOrdinal(summary.simulatedPosition),
                sublabel: `${summary.simulatedPoints} pts · ${formatPlaceDelta(summary.positionDelta)}${
                  summary.goalDiffDelta !== 0
                    ? ` · ${formatSignedNumber(summary.goalDiffDelta)} GD`
                    : ''
                }${simulatedZoneLabel ? ` · ${simulatedZoneLabel}` : ''}`,
                valueClassName: summaryToneClass,
              },
            ]}
          />
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-900/70 overflow-hidden">
          <div className="px-3 py-2 border-b border-slate-800 bg-slate-900/50 flex items-center justify-between gap-2">
            <SectionHeading level={3} scale="card" className="text-slate-100">
              Neighbor Standings
            </SectionHeading>
            <span className="font-mono type-meta text-slate-400">{neighborWindowLabel}</span>
          </div>

          <ScrollableTableRegion label="Counterfactual neighbor standings">
            <table
              data-testid="turning-points-standings-table"
              className="w-full text-left border-collapse"
            >
              <caption className="sr-only">
                Counterfactual neighbor standings around {report.managedClubName}
              </caption>
              <thead>
                <tr className="border-b border-slate-800 bg-slate-900/50 font-mono type-label uppercase text-slate-400">
                  <th scope="col" className="py-2 px-3">
                    Pos
                  </th>
                  <th
                    scope="col"
                    className="sticky left-0 z-20 bg-slate-900 border-r border-slate-800 sm:border-r-0 max-w-[140px] sm:max-w-none py-2 px-2"
                  >
                    Club
                  </th>
                  <th scope="col" className="py-2 px-2 text-right">
                    P
                  </th>
                  <th scope="col" className="py-2 px-2 text-right">
                    GD
                  </th>
                  <th scope="col" className="py-2 px-2 text-right">
                    Pts
                  </th>
                  <th scope="col" className="py-2 px-3 text-right">
                    Delta
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70 font-mono text-xs tabular-nums">
                {neighborRows.map((row) => {
                  const rowBgClass = row.isManagedClub
                    ? row.positionDelta > 0
                      ? 'bg-emerald-500/10'
                      : row.positionDelta < 0
                        ? 'bg-rose-500/10'
                        : 'bg-sky-500/10'
                    : row.positionDelta > 0
                      ? 'bg-emerald-500/10'
                      : row.positionDelta < 0
                        ? 'bg-rose-500/10'
                        : '';

                  const posTextClass =
                    row.positionDelta > 0
                      ? 'text-emerald-300 font-semibold'
                      : row.positionDelta < 0
                        ? 'text-rose-300 font-semibold'
                        : row.isManagedClub
                          ? 'text-sky-300 font-semibold'
                          : 'text-slate-400';

                  const deltaTextClass =
                    row.positionDelta > 0
                      ? 'text-emerald-300 font-semibold'
                      : row.positionDelta < 0
                        ? 'text-rose-300 font-semibold'
                        : row.pointsDelta > 0
                          ? 'text-emerald-300'
                          : row.pointsDelta < 0
                            ? 'text-rose-300'
                            : 'text-slate-400';

                  const zoneBadge = getZoneShortBadge(row.simulatedZone);
                  const rowKey = row.clubUid !== null ? `club-${row.clubUid}` : row.clubName;

                  return (
                    <tr
                      key={rowKey}
                      className={`${rowBgClass} ${getZoneBorderClass(row.simulatedZone)}`.trim()}
                    >
                      <td className={`py-2 px-3 whitespace-nowrap ${posTextClass}`}>
                        {row.simulatedPosition}
                      </td>
                      <th
                        scope="row"
                        className="sticky left-0 z-10 bg-slate-900 border-r border-slate-800 sm:border-r-0 max-w-[140px] sm:max-w-none py-2 px-2 font-sans font-normal text-left text-xs text-slate-100"
                      >
                        <div className="flex flex-wrap items-center gap-2 min-w-0">
                          <span
                            title={row.clubName}
                            className={`truncate ${row.isManagedClub ? 'font-semibold text-white' : ''}`}
                          >
                            {row.clubName}
                          </span>
                          {zoneBadge && (
                            <StatusBadge tone={zoneBadge.tone} size="xs" className="font-mono">
                              {zoneBadge.label}
                            </StatusBadge>
                          )}
                        </div>
                      </th>
                      <td className="py-2 px-2 text-right text-slate-400">{row.played}</td>
                      <td
                        className={`py-2 px-2 text-right ${
                          row.goalDiffDelta > 0
                            ? 'text-emerald-300 font-semibold'
                            : row.goalDiffDelta < 0
                              ? 'text-rose-300 font-semibold'
                              : 'text-slate-300'
                        }`}
                      >
                        {formatSignedNumber(row.goalDifference)}
                      </td>
                      <td
                        className={`py-2 px-2 text-right ${
                          row.isManagedClub || row.pointsDelta !== 0
                            ? 'text-white font-semibold'
                            : 'text-slate-200'
                        }`}
                      >
                        {row.points}
                      </td>
                      <td className={`py-2 px-3 text-right whitespace-nowrap ${deltaTextClass}`}>
                        {row.positionDelta > 0 ? (
                          <span>↑ +{row.positionDelta}</span>
                        ) : row.positionDelta < 0 ? (
                          <span>↓ {row.positionDelta}</span>
                        ) : (
                          <span>0</span>
                        )}
                        {row.pointsDelta !== 0 && (
                          <span className="ml-1 type-meta text-slate-400">
                            ({formatSignedNumber(row.pointsDelta)} pts)
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </ScrollableTableRegion>
        </div>
      </div>
    </div>
  );
};
