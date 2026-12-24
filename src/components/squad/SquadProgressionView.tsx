import React, { useId, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import { Sparkles, Trash2, TrendingUp } from 'lucide-react';
import { DisclosureButton } from '../DisclosureButton';
import { ToggleButton } from '../ToggleButton';
import { SectionHeading } from '../ui/SectionHeading';
import { StatusBadge } from '../ui/StatusBadge';
import { STATUS_TONE_CLASSES } from '../../design/statusTokens';
import type { PlayerRecord } from '../../types/fm27';
import { MAX_PROGRESSION_SNAPSHOTS } from '../../utils/progressionArchiveSchema';
import { formatAge } from '../../utils/squadViewHelpers';
import type { ProgressionDiffReport, ProgressionSnapshot } from '../../utils/progressionDiff';
import type { InlineConfirmStatusRegionProps } from '../../hooks/useInlineConfirm';

const DEFAULT_CLEAR_STATUS_REGION_PROPS: InlineConfirmStatusRegionProps = {
  role: 'status',
  'aria-live': 'polite',
  'aria-atomic': 'true',
};

interface SquadProgressionViewProps {
  progressionArchive: ProgressionSnapshot[];
  progressionDiff: ProgressionDiffReport | null;
  baselineIdx: number;
  setBaselineIdx: Dispatch<SetStateAction<number>>;
  confirmClearProgression: boolean;
  handleClearProgressionSnapshots: () => void;
  onCancelClearProgression?: () => void;
  clearTriggerRef?: React.RefObject<HTMLButtonElement | null>;
  clearStatusMessage?: string;
  clearStatusRegionProps?: InlineConfirmStatusRegionProps;
  progressionDirection: 'ALL' | 'RISERS' | 'FALLERS';
  setProgressionDirection: Dispatch<SetStateAction<'ALL' | 'RISERS' | 'FALLERS'>>;
  showMinorProgressionShifts: boolean;
  setShowMinorProgressionShifts: Dispatch<SetStateAction<boolean>>;
  expandedMinorUids: Record<number, boolean>;
  setExpandedMinorUids: Dispatch<SetStateAction<Record<number, boolean>>>;
  players: PlayerRecord[];
  onSelectPlayer?: (player: PlayerRecord) => void;
}

export const SquadProgressionView: React.FC<SquadProgressionViewProps> = ({
  progressionArchive,
  progressionDiff,
  baselineIdx,
  setBaselineIdx,
  confirmClearProgression,
  handleClearProgressionSnapshots,
  onCancelClearProgression,
  clearTriggerRef,
  clearStatusMessage = '',
  clearStatusRegionProps = DEFAULT_CLEAR_STATUS_REGION_PROPS,
  progressionDirection,
  setProgressionDirection,
  showMinorProgressionShifts,
  setShowMinorProgressionShifts,
  expandedMinorUids,
  setExpandedMinorUids,
  players,
  onSelectPlayer,
}) => {
  const minorShiftsPanelPrefix = useId();
  const [includeDeparted, setIncludeDeparted] = useState(false);
  const clearButtonClass = (idleSurface: string, padding: string) =>
    `target-min inline-flex items-center justify-center gap-1.5 rounded-lg border ${padding} text-xs font-semibold transition-colors cursor-pointer ${
      confirmClearProgression
        ? 'border-rose-500/60 bg-rose-50 text-rose-800 hover:bg-rose-100 dark:bg-rose-950/80 dark:text-rose-200 dark:hover:bg-rose-900/80'
        : `border-slate-300 dark:border-slate-700 ${idleSurface} text-slate-700 dark:text-slate-300 hover:border-rose-500/40 hover:text-rose-700 dark:hover:text-rose-400`
    }`;
  const cancelButtonClass = (surface: string, padding: string) =>
    `target-min inline-flex items-center justify-center rounded-lg border border-slate-300 dark:border-slate-700 ${surface} ${padding} text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer`;
  return (
    <div className="pt-4 space-y-5">
      <div {...clearStatusRegionProps} className="sr-only">
        {clearStatusMessage}
      </div>
      {progressionArchive.length < 2 || !progressionDiff ? (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 surface-recessed p-6 text-center space-y-3">
          <TrendingUp className="w-6 h-6 text-emerald-500 mx-auto" />
          <SectionHeading level={2} scale="section" className="text-slate-900 dark:text-slate-100">
            Awaiting Multi-Save Progression Baseline
          </SectionHeading>
          <p className="text-xs text-slate-600 dark:text-slate-400 max-w-md mx-auto">
            {progressionArchive.length === 1
              ? `1 snapshot captured (${progressionArchive[0].saveDate}). Sync a second .fm save from a later in-game date to unlock attribute risers/fallers, Mentoring Determination Jumps, and Youth Intake Radar.`
              : `Sync at least two .fm saves from different in-game dates to track rolling ${MAX_PROGRESSION_SNAPSHOTS}-save progression diffs.`}
          </p>
          {progressionArchive.length === 1 && (
            <div className="flex flex-wrap items-center justify-center gap-2">
              <button
                ref={clearTriggerRef}
                type="button"
                onClick={() => void handleClearProgressionSnapshots()}
                className={clearButtonClass('surface-elevated', 'px-3 py-1.5')}
              >
                <Trash2 aria-hidden="true" className="w-3.5 h-3.5" />
                {confirmClearProgression ? 'Tap Again to Clear Snapshot' : 'Clear Stored Snapshot'}
              </button>
              {confirmClearProgression && (
                <button
                  type="button"
                  onClick={() => onCancelClearProgression?.()}
                  className={cancelButtonClass('surface-elevated', 'px-3 py-1.5')}
                >
                  Cancel
                </button>
              )}
            </div>
          )}
        </div>
      ) : (
        <>
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="text-xs text-slate-600 dark:text-slate-400">
              Comparing{' '}
              <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                {progressionDiff.baselineSaveDate}
              </span>{' '}
              &rarr;{' '}
              <span className="font-mono font-semibold text-emerald-600 dark:text-emerald-400">
                {progressionDiff.latestSaveDate}
              </span>{' '}
              ({progressionArchive.length}/{MAX_PROGRESSION_SNAPSHOTS} archived saves)
            </div>
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400 w-full sm:w-auto max-w-full min-w-0">
                <span className="shrink-0">Baseline:</span>
                <select
                  aria-label="Baseline snapshot"
                  value={Math.min(baselineIdx, progressionArchive.length - 2)}
                  onChange={(e) => setBaselineIdx(Number(e.target.value))}
                  className="target-min w-full sm:w-auto max-w-full min-w-0 flex-1 sm:flex-none px-3 py-1 text-xs font-mono surface-recessed border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                >
                  {progressionArchive.slice(0, -1).map((snap, idx) => (
                    <option key={snap.saveDate} value={idx}>
                      {snap.saveDate} ({Object.keys(snap.players).length} players)
                    </option>
                  ))}
                </select>
              </label>
              <button
                ref={clearTriggerRef}
                type="button"
                onClick={() => void handleClearProgressionSnapshots()}
                className={clearButtonClass('surface-recessed', 'px-3 py-1')}
              >
                <Trash2 aria-hidden="true" className="w-3.5 h-3.5" />
                {confirmClearProgression ? 'Confirm Clear?' : 'Clear Snapshots'}
              </button>
              {confirmClearProgression && (
                <button
                  type="button"
                  onClick={() => onCancelClearProgression?.()}
                  className={cancelButtonClass('surface-recessed', 'px-3 py-1')}
                >
                  Cancel
                </button>
              )}
            </div>
          </div>

          {/* Progression Signal Summary & Filter Controls */}
          {(() => {
            const departedSummaries = progressionDiff.departedPlayerSummaries ?? [];
            const activeSummaries = includeDeparted
              ? [...progressionDiff.playerSummaries, ...departedSummaries]
              : progressionDiff.playerSummaries;
            const totalPlayersChanged = activeSummaries.length;
            const netPositivePlayers = activeSummaries.filter((s) => s.netDelta > 0).length;
            const filteredSummaries = activeSummaries.filter((s) => {
              if (progressionDirection === 'RISERS' && s.netDelta <= 0) return false;
              if (progressionDirection === 'FALLERS' && s.netDelta >= 0) return false;
              if (!showMinorProgressionShifts && s.meaningfulDeltas.length === 0 && !s.isDeparted) {
                return false;
              }
              return true;
            });
            const hiddenMinorOnlyPlayers = !showMinorProgressionShifts
              ? activeSummaries.filter((s) => s.meaningfulDeltas.length === 0 && !s.isDeparted)
                  .length
              : 0;

            return (
              <div className="space-y-4">
                {/* Compact Progression KPI Strip */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 surface-recessed p-3">
                    <div className="type-meta text-slate-500 dark:text-slate-400">
                      Players Developing
                    </div>
                    <div className="text-base font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-500 mt-0.5">
                      {netPositivePlayers} / {totalPlayersChanged}
                    </div>
                    <div className="type-meta text-slate-500 dark:text-slate-400 mt-0.5">
                      Net positive attribute shift
                    </div>
                  </div>
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 surface-recessed p-3">
                    <div className="type-meta text-slate-500 dark:text-slate-400">
                      Major Shifts (|&Delta;| &ge; 2)
                    </div>
                    <div className="text-base font-bold font-mono tabular-nums text-sky-700 dark:text-sky-400 mt-0.5">
                      {progressionDiff.majorShiftsCount}
                    </div>
                    <div className="type-meta text-slate-500 dark:text-slate-400 mt-0.5">
                      High-impact growth/decline
                    </div>
                  </div>
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 surface-recessed p-3">
                    <div className="type-meta text-slate-500 dark:text-slate-400">
                      Mentoring Det Jumps
                    </div>
                    <div className="text-base font-bold font-mono tabular-nums text-amber-700 dark:text-amber-400 mt-0.5">
                      {progressionDiff.mentoringDeterminationJumps.length}
                    </div>
                    <div className="type-meta text-slate-500 dark:text-slate-400 mt-0.5">
                      Determination +2 or higher
                    </div>
                  </div>
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 surface-recessed p-3">
                    <div className="type-meta text-slate-500 dark:text-slate-400">
                      Noise Filtered Out
                    </div>
                    <div className="text-base font-bold font-mono tabular-nums text-slate-700 dark:text-slate-300 mt-0.5">
                      {progressionDiff.filteredIrrelevantCount}
                    </div>
                    <div className="type-meta text-slate-500 dark:text-slate-400 mt-0.5">
                      Irrelevant GK/outfield stats
                    </div>
                  </div>
                </div>

                {/* Mentoring Determination Jumps */}
                {progressionDiff.mentoringDeterminationJumps.length > 0 && (
                  <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-4 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <SectionHeading
                        level={2}
                        scale="section"
                        className="text-amber-700 dark:text-amber-400 flex items-center gap-1.5"
                      >
                        <Sparkles className="w-3.5 h-3.5 shrink-0" />
                        Mentoring Determination Jumps (+2 or more)
                      </SectionHeading>
                      <span className="text-xs font-mono tabular-nums text-amber-700 dark:text-amber-400">
                        {progressionDiff.mentoringDeterminationJumps.length}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {progressionDiff.mentoringDeterminationJumps.map((j) => (
                        <span
                          key={`${j.uid}-${j.attributeName}`}
                          className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-medium border ${STATUS_TONE_CLASSES.warning.badge}`}
                        >
                          <span>{j.playerName}</span>
                          <span className="font-mono tabular-nums font-bold">
                            {j.fromValue}&rarr;{j.toValue} (+{j.delta})
                          </span>
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {/* Mentoring Impact & Visible Personality Transitions */}
                {progressionDiff.mentoringProgress?.hasMentoringData && (
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <SectionHeading
                        level={2}
                        scale="section"
                        className="text-slate-900 dark:text-slate-100"
                      >
                        Mentoring Progress &amp; Personality Shifts
                      </SectionHeading>
                      <span className="type-meta text-slate-600 dark:text-slate-400">
                        U22 Determination &amp; visible personality labels only
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {[
                        {
                          label: 'Mentored Youngsters (U22)',
                          metrics: progressionDiff.mentoringProgress.mentored,
                          accent: 'border-emerald-500/35 bg-emerald-500/10',
                          valueTone: 'text-emerald-800 dark:text-emerald-300',
                        },
                        {
                          label: 'Unmentored Youngsters (U22)',
                          metrics: progressionDiff.mentoringProgress.unmentored,
                          accent: 'border-slate-200 dark:border-slate-800 surface-recessed',
                          valueTone: 'text-slate-800 dark:text-slate-200',
                        },
                      ].map((cohort) => {
                        const avg = cohort.metrics.avgDeterminationDelta;
                        const avgText =
                          avg === null
                            ? 'No Det delta'
                            : `${avg > 0 ? '+' : ''}${avg.toFixed(2)} avg Det`;
                        return (
                          <div
                            key={cohort.label}
                            className={`rounded-lg border p-3 space-y-1 ${cohort.accent}`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                                {cohort.label}
                              </span>
                              <span className="type-meta font-mono text-slate-600 dark:text-slate-400">
                                {cohort.metrics.youngsterCount} tracked
                              </span>
                            </div>
                            <div
                              className={`text-sm font-bold font-mono tabular-nums ${cohort.valueTone}`}
                            >
                              {avgText}
                            </div>
                            <div className="type-meta text-slate-600 dark:text-slate-400">
                              {cohort.metrics.improvedCount} rose · {cohort.metrics.declinedCount}{' '}
                              slipped · {cohort.metrics.personalityShiftCount} personality shift
                              {cohort.metrics.personalityShiftCount === 1 ? '' : 's'}
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    {progressionDiff.mentoringProgress.byGroup.length > 0 && (
                      <div className="flex flex-wrap gap-2">
                        {progressionDiff.mentoringProgress.byGroup.map((grp) => (
                          <span
                            key={grp.groupLabel}
                            className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 dark:border-slate-700 surface-recessed px-2 py-1 type-meta text-slate-700 dark:text-slate-300"
                          >
                            <span className="font-semibold text-slate-900 dark:text-slate-100">
                              {grp.groupLabel}
                            </span>
                            <span className="font-mono tabular-nums">
                              ({grp.youngsterCount} U22 ·{' '}
                              {grp.avgDeterminationDelta === null
                                ? '0.00'
                                : `${grp.avgDeterminationDelta > 0 ? '+' : ''}${grp.avgDeterminationDelta.toFixed(2)}`}{' '}
                              Det)
                            </span>
                          </span>
                        ))}
                      </div>
                    )}

                    {progressionDiff.mentoringProgress.personalityTransitions.length > 0 && (
                      <div className="space-y-1.5">
                        <div className="type-label font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400">
                          Visible Personality Transitions (
                          {progressionDiff.mentoringProgress.personalityTransitions.length})
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {progressionDiff.mentoringProgress.personalityTransitions.map((t) => (
                            <StatusBadge
                              key={`personality-${t.uid}`}
                              tone="info"
                              size="sm"
                              wrap
                              className="flex-wrap gap-1.5 px-3 py-1"
                            >
                              <span className="font-semibold">{t.playerName}</span>
                              <span>
                                {t.fromPersonality} &rarr;{' '}
                                <span className="font-semibold">{t.toPersonality}</span>
                              </span>
                              {t.mentoringGroupLabel && (
                                <StatusBadge tone="positive">{t.mentoringGroupLabel}</StatusBadge>
                              )}
                              {t.determinationDelta !== null && t.determinationDelta !== 0 && (
                                <span className="font-mono tabular-nums font-bold">
                                  Det{' '}
                                  {t.determinationDelta > 0
                                    ? `+${t.determinationDelta}`
                                    : t.determinationDelta}
                                </span>
                              )}
                            </StatusBadge>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Player-Grouped Progression Controls */}
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 dark:border-slate-800 surface-recessed px-3 py-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {(
                      [
                        { id: 'ALL', label: 'All Players' },
                        { id: 'RISERS', label: 'Net Risers' },
                        { id: 'FALLERS', label: 'Net Decliners' },
                      ] as const
                    ).map((opt) => (
                      <ToggleButton
                        key={opt.id}
                        pressed={progressionDirection === opt.id}
                        onClick={() => setProgressionDirection(opt.id)}
                        className={`target-min rounded-lg px-3 py-1.5 text-xs font-semibold border transition cursor-pointer ${
                          progressionDirection === opt.id
                            ? 'bg-emerald-500/15 dark:bg-emerald-500/20 text-emerald-800 dark:text-emerald-300 border-emerald-500/40'
                            : 'bg-white dark:bg-slate-900/70 text-slate-600 dark:text-slate-400 border-slate-200 dark:border-slate-800 hover:text-slate-900 dark:hover:text-slate-200'
                        }`}
                      >
                        {opt.label}
                      </ToggleButton>
                    ))}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {departedSummaries.length > 0 && (
                      <ToggleButton
                        pressed={includeDeparted}
                        onClick={() => setIncludeDeparted((prev) => !prev)}
                        className={`target-min rounded-lg px-3 py-1.5 text-xs font-semibold border transition cursor-pointer ${
                          includeDeparted
                            ? 'bg-amber-500/15 dark:bg-amber-500/20 text-amber-800 dark:text-amber-300 border-amber-500/40'
                            : 'bg-white dark:bg-slate-900/70 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-slate-400 dark:hover:border-slate-600'
                        }`}
                      >
                        Include Departed ({departedSummaries.length})
                      </ToggleButton>
                    )}
                    <ToggleButton
                      pressed={showMinorProgressionShifts}
                      onClick={() => setShowMinorProgressionShifts((prev) => !prev)}
                      className={`target-min rounded-lg px-3 py-1.5 text-xs font-semibold border transition cursor-pointer ${
                        showMinorProgressionShifts
                          ? 'bg-sky-500/15 dark:bg-sky-500/20 text-sky-800 dark:text-sky-300 border-sky-500/40'
                          : 'bg-white dark:bg-slate-900/70 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-slate-400 dark:hover:border-slate-600'
                      }`}
                    >
                      {showMinorProgressionShifts
                        ? 'Showing All Relevant Shifts (incl. minor ±1)'
                        : `Meaningful Shifts First${hiddenMinorOnlyPlayers > 0 ? ` (+${hiddenMinorOnlyPlayers} minor-only hidden)` : ''}`}
                    </ToggleButton>
                  </div>
                </div>

                {/* Player-Grouped Impact Cards */}
                {filteredSummaries.length === 0 ? (
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-6 text-center space-y-2">
                    <p className="text-xs text-slate-600 dark:text-slate-400">
                      {totalPlayersChanged === 0
                        ? 'No relevant attribute changes recorded between these two saves.'
                        : 'No players match this filter with meaningful shifts (|Δ| ≥ 2 or key role attributes).'}
                    </p>
                    {!showMinorProgressionShifts && totalPlayersChanged > 0 && (
                      <button
                        type="button"
                        onClick={() => setShowMinorProgressionShifts(true)}
                        className="target-min px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-xs font-semibold text-emerald-700 dark:text-emerald-300 border border-slate-300 dark:border-slate-700 cursor-pointer"
                      >
                        Show All {totalPlayersChanged} Players (Including Minor ±1 Shifts)
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {filteredSummaries.map((summary) => {
                      const matchedPlayer = players.find((p) => p.uid === summary.uid);
                      const isExpanded = Boolean(expandedMinorUids[summary.uid]);
                      const visibleDeltas =
                        showMinorProgressionShifts || isExpanded
                          ? summary.deltas
                          : summary.meaningfulDeltas;
                      const deltasPanelId = `${minorShiftsPanelPrefix}-deltas-${summary.uid}`;

                      return (
                        <div
                          key={summary.uid}
                          className="rounded-xl border border-slate-200 dark:border-slate-800 surface-elevated p-4 space-y-3"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => matchedPlayer && onSelectPlayer?.(matchedPlayer)}
                              className={`text-left min-w-0 flex-1 ${
                                matchedPlayer && onSelectPlayer ? 'cursor-pointer group' : ''
                              }`}
                            >
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="text-sm font-bold text-slate-900 dark:text-white group-hover:text-emerald-700 dark:group-hover:text-emerald-400 transition break-words">
                                  {summary.playerName}
                                </span>
                                {summary.isDeparted && (
                                  <StatusBadge tone="warning" size="sm">
                                    Left
                                  </StatusBadge>
                                )}
                              </div>
                              <div className="type-meta font-mono text-slate-500 dark:text-slate-400 mt-0.5">
                                {summary.position} · Age {formatAge(summary.age)}
                                {summary.isDeparted
                                  ? ` · ${
                                      summary.formerStatus === 'on_loan'
                                        ? `On Loan at ${summary.currentClub || 'Loan Club'}`
                                        : summary.formerStatus === 'free_agent'
                                          ? 'Free Agent'
                                          : summary.formerStatus === 'retired_or_removed'
                                            ? 'Retired / Removed'
                                            : `Now at ${summary.currentClub || 'New Club'}`
                                    }`
                                  : ''}
                                {summary.majorCount > 0
                                  ? ` · ${summary.majorCount} major shift${summary.majorCount === 1 ? '' : 's'}`
                                  : ''}
                              </div>
                            </button>

                            <div className="flex items-center gap-1.5 shrink-0">
                              <span
                                className={`rounded-md border px-2 py-0.5 text-xs font-mono tabular-nums font-bold ${
                                  summary.netDelta > 0
                                    ? STATUS_TONE_CLASSES.positive.badge
                                    : summary.netDelta < 0
                                      ? STATUS_TONE_CLASSES.critical.badge
                                      : STATUS_TONE_CLASSES.neutral.badge
                                }`}
                              >
                                Net{' '}
                                {summary.netDelta > 0 ? `+${summary.netDelta}` : summary.netDelta}
                              </span>
                            </div>
                          </div>

                          {/* Humanized Attribute Delta Chips */}
                          <div id={deltasPanelId} className="flex flex-wrap gap-1.5">
                            {visibleDeltas.length === 0 && summary.isDeparted ? (
                              <span className="type-meta text-slate-600 dark:text-slate-400">
                                No visible attribute changes recorded since departure.
                              </span>
                            ) : (
                              visibleDeltas.map((d) => {
                                const isMajor = d.impactTier === 'major';
                                const isRise = d.delta > 0;
                                return (
                                  <StatusBadge
                                    key={`${summary.uid}-${d.attributeName}`}
                                    tone={isRise ? 'positive' : 'critical'}
                                    className={`gap-1.5 ${isMajor ? 'font-semibold' : ''}`}
                                  >
                                    <span>{d.attributeLabel}</span>
                                    <span className="font-mono tabular-nums font-bold">
                                      {d.fromValue}&rarr;{d.toValue} (
                                      {d.delta > 0 ? `+${d.delta}` : d.delta})
                                    </span>
                                  </StatusBadge>
                                );
                              })
                            )}
                          </div>

                          {!showMinorProgressionShifts && summary.minorDeltas.length > 0 && (
                            <DisclosureButton
                              expanded={isExpanded}
                              controlsId={deltasPanelId}
                              alwaysMounted
                              onClick={() =>
                                setExpandedMinorUids((prev) => ({
                                  ...prev,
                                  [summary.uid]: !isExpanded,
                                }))
                              }
                              className={`target-min inline-flex items-center type-meta font-medium text-slate-600 dark:text-slate-400 ${
                                isExpanded
                                  ? 'hover:text-slate-900 dark:hover:text-slate-200'
                                  : 'hover:text-emerald-700 dark:hover:text-emerald-300'
                              } cursor-pointer`}
                            >
                              {isExpanded ? (
                                <>Hide minor &plusmn;1 shifts</>
                              ) : (
                                <>
                                  + Show {summary.minorDeltas.length} minor &plusmn;1 shift
                                  {summary.minorDeltas.length === 1 ? '' : 's'}
                                </>
                              )}
                            </DisclosureButton>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })()}

          {/* Youth Intake / Newgen Radar */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <SectionHeading
                  level={2}
                  scale="section"
                  className="text-sky-700 dark:text-sky-400"
                >
                  Youth Intake &amp; Newgen Radar (Ranked by Stars · Club DNA Fit % · Physical
                  Score)
                </SectionHeading>
                <p className="type-body text-slate-500 dark:text-slate-400">
                  Brand-new player UIDs since {progressionDiff.baselineSaveDate} — strictly zero raw
                  CA/PA.
                </p>
              </div>
              <span className="text-xs font-mono text-sky-700 dark:text-sky-400">
                {progressionDiff.youthIntakeHighlights.length} U18 /{' '}
                {progressionDiff.newgenRadar.length} total
              </span>
            </div>
            {progressionDiff.newgenRadar.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                No new player UIDs added since {progressionDiff.baselineSaveDate}.
              </p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                {progressionDiff.newgenRadar.map((n, idx) => {
                  const matchedPlayer = players.find((p) => p.uid === n.uid);
                  return (
                    <button
                      key={n.uid}
                      type="button"
                      onClick={() => matchedPlayer && onSelectPlayer?.(matchedPlayer)}
                      className={`text-left rounded-xl p-3 text-xs border transition ${
                        n.isYouthIntakeHighlight
                          ? 'bg-sky-50 dark:bg-sky-500/10 text-sky-900 dark:text-sky-200 border-sky-300 dark:border-sky-500/40 hover:border-sky-500 dark:hover:border-sky-400'
                          : 'bg-slate-50 dark:bg-slate-800/70 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-slate-400 dark:hover:border-slate-600'
                      } ${matchedPlayer && onSelectPlayer ? 'cursor-pointer' : ''}`}
                    >
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="font-bold text-slate-900 dark:text-white truncate">
                          #{idx + 1} {n.playerName}
                        </span>
                        {n.isYouthIntakeHighlight && (
                          <span className="px-1.5 py-0.5 type-meta font-bold rounded-md bg-sky-100 text-sky-800 dark:bg-sky-500/30 dark:text-sky-100 shrink-0">
                            U18 INTAKE
                          </span>
                        )}
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5 type-meta font-mono">
                        <span className="text-slate-600 dark:text-slate-300">
                          {n.position} · Age {formatAge(n.age)}
                        </span>
                        <span className="text-amber-700 dark:text-amber-400 font-bold">
                          {n.abilityStars.toFixed(1)}★/{n.potentialStars.toFixed(1)}★
                        </span>
                      </div>
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5 type-meta font-mono">
                        <StatusBadge tone="positive" className="font-mono">
                          DNA Fit {n.clubDnaFitPct !== null ? `${n.clubDnaFitPct}%` : '--'} (
                          {n.bestArchetypeShortLabel})
                        </StatusBadge>
                        <StatusBadge tone="info" className="font-mono">
                          Phys {n.physicalEngineScore}/100
                        </StatusBadge>
                        <span className="text-slate-600 dark:text-slate-400">
                          Det {n.determination} · Pac {n.pace}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
};
