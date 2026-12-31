/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Lazy-loaded Squad Medical & Fitness sub-tab.
 * Read-only view grouping active injuries with return fixtures, deduplicated
 * suspensions, injury-prone starters, low condition (< 90%), and low match
 * sharpness (< 70%). Scope state is strictly ephemeral (no localStorage).
 */

import React, { useMemo, useState } from 'react';
import type { PlayerRecord } from '../../types/fm27';
import type { ActiveSuspensionRecord, UpcomingFixtureRecord } from '../../types/fmSave';
import type { DecodedFmSavePayload } from '../../utils/fmSaveHydrator';
import type { ImportCoverage } from '../../utils/sectionLabels';
import {
  buildSquadMedicalFitnessReport,
  LOW_CONDITION_THRESHOLD,
  LOW_SHARPNESS_THRESHOLD,
  type MedicalScope,
} from '../../utils/squadMedicalFitness';
import { captureEvent, type SquadMedicalCardValue } from '../../utils/telemetry';
import { InlineMetricStrip } from '../shell/InlineMetricStrip';
import { ToggleButton } from '../ToggleButton';
import { FilterResultsStatus } from '../ui/FilterResultsStatus';
import { PartialSaveNotice } from '../ui/PartialSaveNotice';
import { SectionHeading } from '../ui/SectionHeading';
import { StatusBadge } from '../ui/StatusBadge';

export interface SquadMedicalFitnessViewProps {
  players: readonly PlayerRecord[];
  activeInjuries?: DecodedFmSavePayload['activeInjuries'];
  activeSuspensions?: readonly ActiveSuspensionRecord[];
  upcomingFixtures?: readonly UpcomingFixtureRecord[];
  onSelectPlayer?: (player: PlayerRecord) => void;
  isFastSync?: boolean;
  onRequestFullSync?: () => void;
  importCoverage?: ImportCoverage;
  onRequestImport?: () => void;
}

function formatPlayerCount(count: number): string {
  return count === 1 ? '1 Player' : `${count} Players`;
}

function formatMatchesLabel(count: number, suffix: string): string {
  return count === 1 ? `1 match ${suffix}` : `${count} matches ${suffix}`;
}

function formatSuspensionScope(scope: ActiveSuspensionRecord['scope']): string {
  switch (scope) {
    case 'league':
      return 'League';
    case 'cup':
      return 'Cup';
    case 'continental':
      return 'Continental';
    default:
      return 'All Comps';
  }
}

function resolveSeverityTone(severity: string | null): 'critical' | 'warning' | 'neutral' {
  if (!severity) return 'neutral';
  const lower = severity.toLowerCase();
  if (lower.includes('major') || lower.includes('severe') || lower.includes('serious')) {
    return 'critical';
  }
  if (lower.includes('moderate')) return 'warning';
  return 'warning';
}

export const SquadMedicalFitnessView: React.FC<SquadMedicalFitnessViewProps> = ({
  players,
  activeInjuries = [],
  activeSuspensions = [],
  upcomingFixtures = [],
  onSelectPlayer,
  isFastSync = false,
  onRequestFullSync,
  importCoverage,
  onRequestImport,
}) => {
  // Ephemeral scope toggle (React state only, zero localStorage writes).
  const [scope, setScope] = useState<MedicalScope>('first_team');

  const report = useMemo(
    () =>
      buildSquadMedicalFitnessReport({
        players,
        activeInjuries,
        activeSuspensions,
        upcomingFixtures,
        scope,
      }),
    [players, activeInjuries, activeSuspensions, upcomingFixtures, scope],
  );

  const isSquadViewImport = !isFastSync && importCoverage === 'squad_view';
  const isPartialSave = isFastSync || isSquadViewImport;
  const isConditionUnavailable = report.conditionDecodedCount === 0;
  const isSharpnessUnavailable = report.sharpnessDecodedCount === 0;

  const handleScopeChange = (nextScope: MedicalScope) => {
    if (nextScope === scope) return;
    captureEvent('squad_medical_scope_changed', {
      scope: nextScope,
      is_partial_save: isPartialSave,
    });
    setScope(nextScope);
  };

  const handleSelectPlayer = (card: SquadMedicalCardValue, player: PlayerRecord) => {
    captureEvent('squad_medical_player_selected', {
      card,
      scope,
    });
    onSelectPlayer?.(player);
  };

  const conditionSummary = isConditionUnavailable
    ? 'Condition Unavailable'
    : `${report.lowCondition.length} Low Condition`;
  const sharpnessSummary = isSharpnessUnavailable
    ? 'Sharpness Unavailable'
    : `${report.lowSharpness.length} Low Sharpness`;

  const scopeLabel = scope === 'first_team' ? 'First Team' : 'Full Pool';
  const summaryLine = `${report.activeInjuries.length} Injured · ${report.activeSuspensions.length} Banned · ${report.injuryProneStarters.length} Load Risk · ${conditionSummary} · ${sharpnessSummary}`;
  const scopeStatusMessage = `${scopeLabel}: ${summaryLine}`;
  const scopeStatusKey = `${scope}:${summaryLine}`;

  const activeInjuriesEmptyCopy = isFastSync
    ? 'No active injuries shown in Fast Sync. Fast Sync skips the global injury list, so run a Full Sync for complete injury coverage.'
    : isSquadViewImport
      ? 'Squad View imports do not include active injury lists. Import a full .fm save to see injuries and return timelines.'
      : 'No active injuries in this scope.';

  const activeSuspensionsEmptyCopy = isSquadViewImport
    ? 'Squad View imports do not include active suspension lists. Import a full .fm save to see bans and competitions.'
    : 'No active suspensions in this scope.';

  const lowConditionEmptyCopy = isConditionUnavailable
    ? isSquadViewImport
      ? 'Condition data is not included in Squad View imports. Import a full .fm save to monitor player condition.'
      : 'Condition data is unavailable in the current save.'
    : `No available players below ${LOW_CONDITION_THRESHOLD}% condition.`;

  const lowSharpnessEmptyCopy = isSharpnessUnavailable
    ? isSquadViewImport
      ? 'Match sharpness data is not included in Squad View imports. Import a full .fm save to monitor match sharpness.'
      : 'Match sharpness data is unavailable in the current save.'
    : `No available players below ${LOW_SHARPNESS_THRESHOLD}% match sharpness.`;

  return (
    <div className="space-y-4">
      {isFastSync && (
        <PartialSaveNotice
          variant="inline"
          tone="amber"
          testId="squad-medical-partial-save-notice"
          title="Fast Sync skips global injuries"
          description="Fast Sync skips the global injury list, so active injuries may be incomplete. Run a Full Sync to load complete injury and return-timeline coverage."
          actionLabel="Run Full Sync"
          onAction={onRequestFullSync}
          telemetryEventName="full_sync_cta_clicked"
          telemetrySource="squad_medical"
        />
      )}

      {isSquadViewImport && (
        <PartialSaveNotice
          variant="inline"
          tone="amber"
          testId="squad-medical-partial-save-notice"
          title="Partial medical coverage from Squad View import"
          description="Squad View imports do not include active injuries, suspensions, condition, or match sharpness. Import a full .fm save to unlock full medical readiness. Injury-Prone Starters below remain available."
          actionLabel="Import Full Save"
          onAction={onRequestImport}
          telemetryEventName="full_sync_cta_clicked"
          telemetrySource="squad_medical"
        />
      )}
      {/* Compact Toolbar Row */}
      <div className="space-y-3">
        <div
          role="group"
          aria-label="Squad medical scope"
          className="inline-flex items-center p-0.5 rounded-lg bg-slate-900 border border-slate-800 w-fit"
        >
          <ToggleButton
            pressed={scope === 'first_team'}
            onClick={() => handleScopeChange('first_team')}
            className={`px-3 py-2 min-h-[44px] desktop-shell:min-h-[36px] rounded-md text-xs font-semibold transition-colors ${
              scope === 'first_team'
                ? 'bg-slate-800 text-slate-100'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            First Team
          </ToggleButton>
          <ToggleButton
            pressed={scope === 'full_pool'}
            onClick={() => handleScopeChange('full_pool')}
            className={`px-3 py-2 min-h-[44px] desktop-shell:min-h-[36px] rounded-md text-xs font-semibold transition-colors ${
              scope === 'full_pool'
                ? 'bg-slate-800 text-slate-100'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Full Pool
          </ToggleButton>
        </div>

        <InlineMetricStrip
          size="summary"
          ariaLabel="Squad medical summary"
          gridClassName="grid-cols-[repeat(auto-fit,minmax(min(100%,7.5rem),1fr))] sm:grid-cols-5"
          items={[
            {
              id: 'injured',
              label: 'Injured',
              value: report.activeInjuries.length,
              valueClassName: report.activeInjuries.length > 0 ? 'text-rose-300' : 'text-slate-100',
            },
            {
              id: 'banned',
              label: 'Banned',
              value: report.activeSuspensions.length,
              valueClassName:
                report.activeSuspensions.length > 0 ? 'text-rose-300' : 'text-slate-100',
            },
            {
              id: 'load-risk',
              label: 'Load Risk',
              value: report.injuryProneStarters.length,
              valueClassName:
                report.injuryProneStarters.length > 0 ? 'text-amber-300' : 'text-slate-100',
            },
            {
              id: 'low-condition',
              label: 'Low Condition',
              value: isConditionUnavailable ? 'Unavailable' : report.lowCondition.length,
              valueClassName: isConditionUnavailable
                ? 'text-slate-400'
                : report.lowCondition.length > 0
                  ? 'text-amber-300'
                  : 'text-slate-100',
            },
            {
              id: 'low-sharpness',
              label: 'Low Sharpness',
              value: isSharpnessUnavailable ? 'Unavailable' : report.lowSharpness.length,
              valueClassName: isSharpnessUnavailable ? 'text-slate-400' : 'text-slate-100',
            },
          ]}
        />
      </div>

      <FilterResultsStatus
        message={scopeStatusMessage}
        changeKey={scopeStatusKey}
        testId="squad-medical-scope-status"
      />

      {/* Two-Column Desktop Layout (7 cols left / 5 cols right) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Left Column: Active Injuries & Active Suspensions */}
        <div className="lg:col-span-7 flex flex-col gap-4 min-w-0">
          {/* Card 1: Active Injuries & Return Timeline */}
          <section className="rounded-xl border border-slate-800 bg-slate-900 p-4">
            <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 mb-3">
              <div className="flex items-center gap-2 min-w-0">
                <span aria-hidden="true" className="w-2 h-2 rounded-full bg-rose-400 shrink-0" />
                <SectionHeading level={2} scale="section" className="text-slate-100">
                  Active Injuries &amp; Return Timeline
                </SectionHeading>
              </div>
              <span className="font-mono text-xs text-slate-400 tabular-nums shrink-0">
                {formatPlayerCount(report.activeInjuries.length)}
              </span>
            </div>

            {report.activeInjuries.length === 0 ? (
              <p className="text-xs text-slate-400 py-2">{activeInjuriesEmptyCopy}</p>
            ) : (
              <div className="divide-y divide-slate-800">
                {report.activeInjuries.map((item) => {
                  const content = (
                    <>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2 mb-1">
                          <span className="text-sm font-semibold text-slate-100 break-words">
                            {item.playerName}
                          </span>
                          {item.position && (
                            <StatusBadge tone="neutral" size="xs">
                              {item.position}
                            </StatusBadge>
                          )}
                          {item.severity && (
                            <StatusBadge tone={resolveSeverityTone(item.severity)} size="xs">
                              {item.severity}
                            </StatusBadge>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-400">
                          <span className="text-rose-300 font-medium">{item.typeName}</span>
                          {item.cause && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>{item.cause}</span>
                            </>
                          )}
                          {item.expectedReturnLabel && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>
                                Expected Return{' '}
                                <span className="font-mono text-slate-200 tabular-nums">
                                  {item.expectedReturnLabel}
                                </span>
                              </span>
                            </>
                          )}
                          {item.matchesMissed !== null && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono tabular-nums">
                                {formatMatchesLabel(item.matchesMissed, 'missed')}
                              </span>
                            </>
                          )}
                        </div>
                      </div>
                      {item.returnFixture && (
                        <div className="min-w-0 max-w-full sm:shrink-0">
                          <span className="inline-flex items-center px-2 py-1 rounded-lg bg-slate-800 border border-slate-700 font-mono text-xs text-slate-200 whitespace-normal break-words max-w-full">
                            {item.returnFixture.label}
                          </span>
                        </div>
                      )}
                    </>
                  );

                  if (item.player && onSelectPlayer) {
                    const matchedPlayer = item.player;
                    return (
                      <button
                        key={item.key}
                        type="button"
                        onClick={() => handleSelectPlayer('active_injuries', matchedPlayer)}
                        className="w-full text-left py-2 first:pt-1 last:pb-1 min-h-[44px] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 sm:gap-3 hover:bg-slate-800/70 px-2 rounded-lg transition-colors"
                      >
                        {content}
                      </button>
                    );
                  }

                  return (
                    <div
                      key={item.key}
                      className="py-2 first:pt-1 last:pb-1 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 sm:gap-3"
                    >
                      {content}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Card 2: Active Suspensions */}
          <section className="rounded-xl border border-slate-800 bg-slate-900 p-4">
            <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 mb-3">
              <div className="flex items-center gap-2 min-w-0">
                <span aria-hidden="true" className="w-2 h-2 rounded-full bg-rose-400 shrink-0" />
                <SectionHeading level={2} scale="section" className="text-slate-100">
                  Active Suspensions
                </SectionHeading>
              </div>
              <span className="font-mono text-xs text-slate-400 tabular-nums shrink-0">
                {formatPlayerCount(report.activeSuspensions.length)}
              </span>
            </div>

            {report.activeSuspensions.length === 0 ? (
              <p className="text-xs text-slate-400 py-2">{activeSuspensionsEmptyCopy}</p>
            ) : (
              <div className="divide-y divide-slate-800">
                {report.activeSuspensions.map((item) => {
                  const content = (
                    <>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2 mb-1">
                          <span className="text-sm font-semibold text-slate-100 break-words">
                            {item.playerName}
                          </span>
                          {item.position && (
                            <StatusBadge tone="neutral" size="xs">
                              {item.position}
                            </StatusBadge>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-400">
                          <span className="font-mono text-slate-200 tabular-nums">
                            {formatMatchesLabel(item.matchesRemaining, 'remaining')}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{item.competitionName}</span>
                          <span aria-hidden="true">·</span>
                          <span>{formatSuspensionScope(item.scope)}</span>
                          {item.reason && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>{item.reason}</span>
                            </>
                          )}
                        </div>
                      </div>
                      <div className="min-w-0 max-w-full sm:shrink-0">
                        <StatusBadge tone="critical" size="sm">
                          Banned ({item.matchesRemaining}m)
                        </StatusBadge>
                      </div>
                    </>
                  );

                  if (item.player && onSelectPlayer) {
                    const matchedPlayer = item.player;
                    return (
                      <button
                        key={item.key}
                        type="button"
                        onClick={() => handleSelectPlayer('active_suspensions', matchedPlayer)}
                        className="w-full text-left py-2 first:pt-1 last:pb-1 min-h-[44px] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 sm:gap-3 hover:bg-slate-800/70 px-2 rounded-lg transition-colors"
                      >
                        {content}
                      </button>
                    );
                  }

                  return (
                    <div
                      key={item.key}
                      className="py-2 first:pt-1 last:pb-1 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 sm:gap-3"
                    >
                      {content}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>

        {/* Right Column: Injury-Prone Starters, Low Condition, Low Match Sharpness */}
        <div className="lg:col-span-5 flex flex-col gap-4 min-w-0">
          {/* Card 3: Injury-Prone Starters */}
          <section className="rounded-xl border border-slate-800 bg-slate-900 p-4">
            <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 mb-3">
              <div className="flex items-center gap-2 min-w-0">
                <span aria-hidden="true" className="w-2 h-2 rounded-full bg-amber-400 shrink-0" />
                <SectionHeading level={2} scale="section" className="text-slate-100">
                  Injury-Prone Starters
                </SectionHeading>
              </div>
              <span className="font-mono text-xs text-slate-400 tabular-nums shrink-0">
                {formatPlayerCount(report.injuryProneStarters.length)}
              </span>
            </div>

            {report.injuryProneStarters.length === 0 ? (
              <p className="text-xs text-slate-400 py-2">
                No starters or rotation players flagged for injury load risk.
              </p>
            ) : (
              <div className="divide-y divide-slate-800">
                {report.injuryProneStarters.map((item) => {
                  const content = (
                    <>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2 mb-1">
                          <span className="text-sm font-semibold text-slate-100 break-words">
                            {item.player.name}
                          </span>
                          <StatusBadge tone="neutral" size="xs">
                            {item.player.position}
                          </StatusBadge>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          {item.riskTags.map((tag) => (
                            <span
                              key={tag}
                              className="px-1.5 py-0.5 rounded-md bg-slate-800 border border-slate-700 text-xs text-slate-300"
                            >
                              {tag}
                            </span>
                          ))}
                        </div>
                      </div>
                      <div className="min-w-0 max-w-full sm:shrink-0">
                        <StatusBadge
                          tone={item.riskBadge === 'Injury-Prone' ? 'critical' : 'warning'}
                          size="xs"
                        >
                          {item.riskBadge}
                        </StatusBadge>
                      </div>
                    </>
                  );

                  if (onSelectPlayer) {
                    return (
                      <button
                        key={item.key}
                        type="button"
                        onClick={() => handleSelectPlayer('injury_prone_starters', item.player)}
                        className="w-full text-left py-2 first:pt-1 last:pb-1 min-h-[44px] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 sm:gap-3 hover:bg-slate-800/70 px-2 rounded-lg transition-colors"
                      >
                        {content}
                      </button>
                    );
                  }

                  return (
                    <div
                      key={item.key}
                      className="py-2 first:pt-1 last:pb-1 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 sm:gap-3"
                    >
                      {content}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Card 4: Low Condition (< 90%) */}
          <section className="rounded-xl border border-slate-800 bg-slate-900 p-4">
            <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 mb-3">
              <SectionHeading level={2} scale="section" className="text-slate-100">
                Low Condition (&lt; {LOW_CONDITION_THRESHOLD}%)
              </SectionHeading>
              <span className="font-mono text-xs text-slate-400 tabular-nums shrink-0">
                {isConditionUnavailable
                  ? 'Unavailable'
                  : formatPlayerCount(report.lowCondition.length)}
              </span>
            </div>

            {report.lowCondition.length === 0 ? (
              <p className="text-xs text-slate-400 py-2">{lowConditionEmptyCopy}</p>
            ) : (
              <div className="space-y-3">
                {report.lowCondition.map((item) => {
                  const barTone = item.condition < 80 ? 'bg-rose-400' : 'bg-amber-400';
                  const textTone = item.condition < 80 ? 'text-rose-300' : 'text-amber-300';
                  const content = (
                    <>
                      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 mb-1">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
                          <span className="text-sm font-semibold text-slate-100 break-words">
                            {item.player.name}
                          </span>
                          <StatusBadge tone="neutral" size="xs">
                            {item.player.position}
                          </StatusBadge>
                        </div>
                        <span
                          className={`font-mono text-xs font-semibold tabular-nums shrink-0 ${textTone}`}
                        >
                          {item.condition}%
                        </span>
                      </div>
                      <div className="w-full h-1.5 bg-slate-800 rounded-full overflow-hidden">
                        <div
                          className={`h-full rounded-full ${barTone}`}
                          style={{ width: `${item.condition}%` }}
                        />
                      </div>
                    </>
                  );

                  if (onSelectPlayer) {
                    return (
                      <button
                        key={item.key}
                        type="button"
                        onClick={() => handleSelectPlayer('low_condition', item.player)}
                        className="w-full text-left py-1 min-h-[44px] flex flex-col justify-center hover:bg-slate-800/70 px-2 rounded-lg transition-colors"
                      >
                        {content}
                      </button>
                    );
                  }

                  return (
                    <div key={item.key} className="py-1">
                      {content}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Card 5: Low Match Sharpness (< 70%) */}
          <section className="rounded-xl border border-slate-800 bg-slate-900 p-4">
            <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 mb-1">
              <SectionHeading level={2} scale="section" className="text-slate-100">
                Low Match Sharpness (&lt; {LOW_SHARPNESS_THRESHOLD}%)
              </SectionHeading>
              <span className="font-mono text-xs text-slate-400 tabular-nums shrink-0">
                {isSharpnessUnavailable
                  ? 'Unavailable'
                  : formatPlayerCount(report.lowSharpness.length)}
              </span>
            </div>
            <p className="text-xs text-slate-400 mb-3">
              Consider bench cameos to rebuild match rhythm.
            </p>

            {report.lowSharpness.length === 0 ? (
              <p className="text-xs text-slate-400 py-1">{lowSharpnessEmptyCopy}</p>
            ) : (
              <div className="divide-y divide-slate-800">
                {report.lowSharpness.map((item) => {
                  const content = (
                    <>
                      <div className="flex flex-wrap items-center gap-2 min-w-0">
                        <span className="text-sm font-semibold text-slate-100 break-words">
                          {item.player.name}
                        </span>
                        <StatusBadge tone="neutral" size="xs">
                          {item.player.position}
                        </StatusBadge>
                      </div>
                      <StatusBadge
                        tone={item.sharpness < 55 ? 'critical' : 'warning'}
                        size="xs"
                        className="font-mono tabular-nums shrink-0"
                      >
                        {item.sharpness}%
                      </StatusBadge>
                    </>
                  );

                  if (onSelectPlayer) {
                    return (
                      <button
                        key={item.key}
                        type="button"
                        onClick={() => handleSelectPlayer('low_sharpness', item.player)}
                        className="w-full text-left py-2 first:pt-0.5 last:pb-0.5 min-h-[44px] flex flex-wrap items-center justify-between gap-2 hover:bg-slate-800/70 px-2 rounded-lg transition-colors"
                      >
                        {content}
                      </button>
                    );
                  }

                  return (
                    <div
                      key={item.key}
                      className="py-2 first:pt-0.5 last:pb-0.5 flex flex-wrap items-center justify-between gap-2"
                    >
                      {content}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};
