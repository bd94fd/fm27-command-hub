import React, { useId, useMemo, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import {
  AlertTriangle,
  BookmarkCheck,
  BookmarkPlus,
  ChevronDown,
  ChevronUp,
  Eye,
  Radar,
  Sparkles,
  Trash2,
  TrendingUp,
  Upload,
} from 'lucide-react';
import { DisclosureButton } from '../DisclosureButton';
import { ToggleButton } from '../ToggleButton';
import { FilterResultsStatus } from '../ui/FilterResultsStatus';
import { PrimaryButton } from '../ui/PrimaryButton';
import { SectionHeading } from '../ui/SectionHeading';
import { StatusBadge } from '../ui/StatusBadge';
import { useCurrency } from '../../context/CurrencyContext';
import { useInlineFocusHandoff } from '../../hooks/useInlineFocusHandoff';
import {
  getClubDnaFitTone,
  getPhysicalScoreTone,
  STATUS_TONE_CLASSES,
} from '../../design/statusTokens';
import type { PlayerRecord } from '../../types/fm27';
import type { RecruitmentTarget } from '../../types/fmSave';
import { parseFmDate } from '../../utils/fmDate';
import {
  formatClubMoney,
  formatDisplayDate,
  formatPlayedMinutes,
  MISSING_VALUE,
} from '../../utils/formatting';
import { nextWindowLimit, takeLeadingWindow } from '../../utils/listWindow';
import { matchesPositionGroup, type PositionGroupFilter } from '../../utils/positionGroup';
import { MAX_PROGRESSION_SNAPSHOTS } from '../../utils/progressionArchiveSchema';
import { formatAge, formatNation } from '../../utils/displayValue';
import { isLoanedOutSquadPlayer, resolveSquadUnitFromPlayer } from '../../utils/squadPoolSummary';
import { captureEvent, type YouthIntakeRadarTriggerValue } from '../../utils/telemetry';
import { readValidTransferValue } from '../../utils/valuationGuards';
import type {
  ProgressionDiffReport,
  ProgressionSnapshot,
  StalledU23ActionTag,
  StalledU23Prospect,
  WorldwideNewgenRadarEntry,
} from '../../utils/progressionDiff';
import type { InlineConfirmStatusRegionProps } from '../../hooks/useInlineConfirm';

export type ProgressionDirectionFilter = 'ALL' | 'RISERS' | 'FALLERS' | 'STALLED_U23';

type IntakeRadarScope = 'MANAGED_CLUB' | 'WORLDWIDE_U18';

const WORLDWIDE_U18_PAGE_SIZE = 36;
const PROGRESSION_CARD_PAGE_SIZE = 24;
const STALLED_U23_MIN_DAYS = 90;

function stalledActionTone(actionTag: StalledU23ActionTag): 'info' | 'warning' | 'critical' {
  if (actionTag === 'Loan Out') return 'info';
  if (actionTag === 'Sell-High') return 'critical';
  return 'warning';
}

function formatSignedDelta(value: number, suffix = ''): string {
  return `${value > 0 ? `+${value}` : value}${suffix}`;
}

function formatSignedFixed(value: number): string {
  return `${value > 0 ? '+' : ''}${value.toFixed(2)}`;
}

function indexByUid<T extends { uid?: number }>(items: readonly T[]): Map<number, T> {
  const map = new Map<number, T>();
  for (const item of items) {
    if (typeof item.uid === 'number') map.set(item.uid, item);
  }
  return map;
}

const INTAKE_POSITION_FILTERS: ReadonlyArray<PositionGroupFilter> = [
  'ALL',
  'GK',
  'DEF',
  'MID',
  'FWD',
];

const EMPTY_WORLDWIDE_WAVE = {
  available: false,
  totalNewArrivals: 0,
  clubCount: 0,
  topProspect: null,
} as const;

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
  progressionDirection: ProgressionDirectionFilter;
  setProgressionDirection: Dispatch<SetStateAction<ProgressionDirectionFilter>>;
  showMinorProgressionShifts: boolean;
  setShowMinorProgressionShifts: Dispatch<SetStateAction<boolean>>;
  expandedMinorUids: Record<number, boolean>;
  setExpandedMinorUids: Dispatch<SetStateAction<Record<number, boolean>>>;
  players: PlayerRecord[];
  onSelectPlayer?: (player: PlayerRecord) => void;
  onOpenShortlistTarget?: (target: RecruitmentTarget) => void;
  recruitmentTargets?: RecruitmentTarget[];
  trackedTargets?: RecruitmentTarget[];
  onToggleTrackTarget?: (target: RecruitmentTarget) => void;
  onRequestImport?: () => void;
}

const EMPTY_RECRUITMENT_TARGETS: RecruitmentTarget[] = [];

function buildFallbackRadarTarget(prospect: WorldwideNewgenRadarEntry): RecruitmentTarget {
  return {
    uid: prospect.uid,
    name: prospect.playerName,
    age: prospect.age,
    nationality: prospect.nationality ?? '',
    primaryPosition: prospect.position,
    currentClub: prospect.currentClub ?? undefined,
    shortlistOrigin: 'save_market_scan',
    transferValue: prospect.transferValue,
    transferValueState: prospect.transferValueState,
    isFreeAgent: !prospect.currentClub,
    contractExpiryMonths: -1,
    demandedWageEur: 0,
    attributes: {
      determination: prospect.determination,
      pace: prospect.pace,
      keyPace: prospect.pace,
    },
  };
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
  onOpenShortlistTarget,
  recruitmentTargets = EMPTY_RECRUITMENT_TARGETS,
  trackedTargets = EMPTY_RECRUITMENT_TARGETS,
  onToggleTrackTarget,
  onRequestImport,
}) => {
  const idPrefix = useId();
  const { currencySymbol } = useCurrency();
  const [showMentoringDetails, setShowMentoringDetails] = useState(false);
  const [includeDeparted, setIncludeDeparted] = useState(false);
  const [intakeScope, setIntakeScope] = useState<IntakeRadarScope>('MANAGED_CLUB');
  const [intakePositionFilter, setIntakePositionFilter] = useState<PositionGroupFilter>('ALL');
  const [intakeFilterAnnouncement, setIntakeFilterAnnouncement] = useState('');
  const { registerTarget, requestFocus } = useInlineFocusHandoff();
  const [worldwideWindowState, setWorldwideWindowState] = useState<{
    diff: ProgressionDiffReport | null;
    limit: number;
  }>(() => ({
    diff: progressionDiff,
    limit: WORLDWIDE_U18_PAGE_SIZE,
  }));
  const [progressionWindowState, setProgressionWindowState] = useState<{
    diff: ProgressionDiffReport | null;
    direction: ProgressionDirectionFilter;
    includeDeparted: boolean;
    showMinor: boolean;
    limit: number;
  }>(() => ({
    diff: progressionDiff,
    direction: progressionDirection,
    includeDeparted,
    showMinor: showMinorProgressionShifts,
    limit: PROGRESSION_CARD_PAGE_SIZE,
  }));

  const visibleWorldwideLimit =
    worldwideWindowState.diff === progressionDiff
      ? worldwideWindowState.limit
      : WORLDWIDE_U18_PAGE_SIZE;
  if (
    progressionWindowState.diff !== progressionDiff ||
    progressionWindowState.direction !== progressionDirection ||
    progressionWindowState.includeDeparted !== includeDeparted ||
    progressionWindowState.showMinor !== showMinorProgressionShifts
  ) {
    setProgressionWindowState({
      diff: progressionDiff,
      direction: progressionDirection,
      includeDeparted,
      showMinor: showMinorProgressionShifts,
      limit: PROGRESSION_CARD_PAGE_SIZE,
    });
  }

  const visibleProgressionLimit =
    progressionWindowState.diff === progressionDiff &&
    progressionWindowState.direction === progressionDirection &&
    progressionWindowState.includeDeparted === includeDeparted &&
    progressionWindowState.showMinor === showMinorProgressionShifts
      ? progressionWindowState.limit
      : PROGRESSION_CARD_PAGE_SIZE;

  const worldwideRadar = progressionDiff?.worldwideNewgenRadar ?? [];
  const worldwideWave = progressionDiff?.worldwideIntakeWave ?? EMPTY_WORLDWIDE_WAVE;
  const matchesIntakePos = (entry: { position: string }, pos = intakePositionFilter) =>
    matchesPositionGroup(entry.position, pos, { multiPosition: true });
  const filteredManagedRadar = progressionDiff
    ? progressionDiff.newgenRadar.filter((entry) => matchesIntakePos(entry))
    : [];
  const filteredWorldwideRadar = worldwideRadar.filter((entry) => matchesIntakePos(entry));
  const visibleWorldwideRadar = takeLeadingWindow(filteredWorldwideRadar, visibleWorldwideLimit);
  const expandWorldwideRadar = (limit: number) => {
    const firstRevealed = filteredWorldwideRadar[visibleWorldwideRadar.length];
    requestFocus(
      firstRevealed
        ? [
            `worldwide-u18-action:${firstRevealed.uid}`,
            `worldwide-u18-card:${firstRevealed.uid}`,
            'intake-position-all',
          ]
        : ['intake-position-all'],
    );
    setWorldwideWindowState({ diff: progressionDiff, limit });
  };
  const playerByUid = useMemo(() => indexByUid(players), [players]);
  const recruitmentTargetByUid = useMemo(
    () => indexByUid(recruitmentTargets),
    [recruitmentTargets],
  );

  const trackedUidSet = useMemo(
    () =>
      new Set(trackedTargets.map((t) => t.uid).filter((u): u is number => typeof u === 'number')),
    [trackedTargets],
  );

  const resolveWorldwideProspectTarget = (prospect: WorldwideNewgenRadarEntry): RecruitmentTarget =>
    recruitmentTargetByUid.get(prospect.uid) ?? buildFallbackRadarTarget(prospect);

  const elapsedDays = progressionDiff?.elapsedDays ?? null;
  const isShortStalledWindow = elapsedDays !== null && elapsedDays < STALLED_U23_MIN_DAYS;
  const hasQualifyingOlderBaseline = useMemo(() => {
    const oldestDate = parseFmDate(progressionArchive[0]?.saveDate, { allowBareYear: false });
    const latestDate = parseFmDate(progressionDiff?.latestSaveDate, { allowBareYear: false });
    if (!oldestDate || !latestDate) return false;
    const archiveSpanDays = Math.round((latestDate.getTime() - oldestDate.getTime()) / 86_400_000);
    return archiveSpanDays >= STALLED_U23_MIN_DAYS;
  }, [progressionArchive, progressionDiff?.latestSaveDate]);
  const elapsedWindowLabel =
    elapsedDays !== null ? `${elapsedDays} days` : `${progressionArchive.length} archived saves`;

  const stalledProspects = useMemo<StalledU23Prospect[]>(
    () =>
      (progressionDiff?.stalledU23Prospects ?? []).map((prospect) => {
        const matched = playerByUid.get(prospect.uid);
        if (!matched) return prospect;
        const minutes =
          prospect.minutes ??
          (typeof matched.minutes === 'number' &&
          Number.isFinite(matched.minutes) &&
          matched.minutes >= 0
            ? Math.round(matched.minutes)
            : null);
        const squadUnit = prospect.squadUnit ?? resolveSquadUnitFromPlayer(matched);
        const onLoan = prospect.onLoan || isLoanedOutSquadPlayer(matched);
        return minutes === prospect.minutes &&
          squadUnit === prospect.squadUnit &&
          onLoan === prospect.onLoan
          ? prospect
          : { ...prospect, minutes, squadUnit, onLoan };
      }),
    [progressionDiff, playerByUid],
  );

  const {
    departedSummaries,
    totalPlayersChanged,
    netPositivePlayers,
    filteredSummaries,
    hiddenMinorOnlyPlayers,
  } = useMemo(() => {
    if (!progressionDiff) {
      return {
        departedSummaries: [],
        totalPlayersChanged: 0,
        netPositivePlayers: 0,
        filteredSummaries: [],
        hiddenMinorOnlyPlayers: 0,
      };
    }
    const departed = progressionDiff.departedPlayerSummaries ?? [];
    const active = includeDeparted
      ? [...progressionDiff.playerSummaries, ...departed]
      : progressionDiff.playerSummaries;
    let netPositive = 0;
    let hiddenMinor = 0;
    const filtered: typeof active = [];
    for (const s of active) {
      if (s.netDelta > 0) netPositive += 1;
      const minorOnly =
        !showMinorProgressionShifts && s.meaningfulDeltas.length === 0 && !s.isDeparted;
      if (minorOnly) hiddenMinor += 1;
      if (
        !minorOnly &&
        (progressionDirection !== 'RISERS' || s.netDelta > 0) &&
        (progressionDirection !== 'FALLERS' || s.netDelta < 0)
      ) {
        filtered.push(s);
      }
    }
    return {
      departedSummaries: departed,
      totalPlayersChanged: active.length,
      netPositivePlayers: netPositive,
      filteredSummaries: filtered,
      hiddenMinorOnlyPlayers: hiddenMinor,
    };
  }, [progressionDiff, includeDeparted, progressionDirection, showMinorProgressionShifts]);

  const visibleSummaries = takeLeadingWindow(filteredSummaries, visibleProgressionLimit);
  const expandProgressionCards = (limit: number) => {
    const firstRevealed = filteredSummaries[visibleSummaries.length];
    requestFocus(
      firstRevealed
        ? [
            `progression-player-action:${firstRevealed.uid}`,
            `progression-player-card:${firstRevealed.uid}`,
            'progression-direction-all',
          ]
        : ['progression-direction-all'],
    );
    setProgressionWindowState({
      diff: progressionDiff,
      direction: progressionDirection,
      includeDeparted,
      showMinor: showMinorProgressionShifts,
      limit,
    });
  };

  const updateIntakeFilter = (
    nextScope: IntakeRadarScope,
    nextPosition: PositionGroupFilter,
    trigger: YouthIntakeRadarTriggerValue = 'scope_toggle',
  ) => {
    if (nextScope === intakeScope && nextPosition === intakePositionFilter) {
      return;
    }
    const scopeChanged = nextScope !== intakeScope;
    setIntakeScope(nextScope);
    setIntakePositionFilter(nextPosition);
    setWorldwideWindowState({
      diff: progressionDiff,
      limit: WORLDWIDE_U18_PAGE_SIZE,
    });
    const isWorldwide = nextScope === 'WORLDWIDE_U18';
    const unavailableWorldwide = isWorldwide && !worldwideWave.available;
    const sourceRadar = unavailableWorldwide
      ? []
      : isWorldwide
        ? worldwideRadar
        : (progressionDiff?.newgenRadar ?? []);
    const matchCount =
      nextPosition === 'ALL'
        ? sourceRadar.length
        : sourceRadar.filter((entry) => matchesIntakePos(entry, nextPosition)).length;
    setIntakeFilterAnnouncement(
      unavailableWorldwide
        ? 'Worldwide U18 scouting requires two newer save snapshots.'
        : `Showing ${matchCount} of ${sourceRadar.length} ${
            isWorldwide ? 'worldwide U18 intake prospects' : 'managed club new arrivals'
          }${nextPosition === 'ALL' ? '' : ` for ${nextPosition}`}.`,
    );
    if (scopeChanged) {
      captureEvent('youth_intake_radar_scope_changed', {
        scope: nextScope,
        trigger,
        worldwide_available: worldwideWave.available,
        prospect_count: sourceRadar.length,
      });
    } else {
      captureEvent('youth_intake_radar_filtered', {
        scope: nextScope,
        position: nextPosition,
        result_count: matchCount,
      });
    }
  };
  const effectiveBaselineIdx = Math.min(baselineIdx, Math.max(0, progressionArchive.length - 2));
  const emitProgressionControl = (
    control: 'baseline' | 'direction' | 'departed' | 'minor_shifts',
    extra?: { direction?: ProgressionDirectionFilter; enabled?: boolean },
  ) => {
    captureEvent('squad_progression_controls_changed', {
      control,
      ...extra,
      snapshot_count: progressionArchive.length,
    });
  };
  const handleBaselineChange = (nextIdx: number) => {
    if (nextIdx === effectiveBaselineIdx) return;
    setBaselineIdx(nextIdx);
    emitProgressionControl('baseline');
  };
  const handleDirectionChange = (nextDirection: ProgressionDirectionFilter) => {
    if (nextDirection === progressionDirection) return;
    setProgressionDirection(nextDirection);
    emitProgressionControl('direction', { direction: nextDirection });
  };
  const handleToggleDeparted = () => {
    const nextEnabled = !includeDeparted;
    setIncludeDeparted(nextEnabled);
    emitProgressionControl('departed', { enabled: nextEnabled });
  };
  const handleSetMinorShifts = (nextEnabled: boolean) => {
    if (nextEnabled === showMinorProgressionShifts) return;
    setShowMinorProgressionShifts(nextEnabled);
    emitProgressionControl('minor_shifts', { enabled: nextEnabled });
  };
  const clearButtonClass = (idleSurface: string, padding: string) =>
    `target-min inline-flex items-center justify-center gap-1.5 rounded-lg border ${padding} text-xs font-semibold transition-colors cursor-pointer ${
      confirmClearProgression
        ? 'border-rose-500/60 bg-rose-950/80 text-rose-200 hover:bg-rose-900/80'
        : `border-slate-700 ${idleSurface} text-slate-300 hover:border-rose-500/40 hover:text-rose-400`
    }`;
  const renderClearControls = (
    surface: string,
    padding: string,
    idleLabel: string,
    confirmLabel: string,
    icon: React.ReactNode,
  ) => (
    <>
      <button
        ref={clearTriggerRef}
        type="button"
        onClick={() => void handleClearProgressionSnapshots()}
        className={clearButtonClass(surface, padding)}
      >
        {icon}
        {confirmClearProgression ? confirmLabel : idleLabel}
      </button>
      {confirmClearProgression && (
        <button
          type="button"
          onClick={() => onCancelClearProgression?.()}
          className={`target-min inline-flex items-center justify-center rounded-lg border border-slate-700 ${surface} ${padding} text-xs font-semibold text-slate-200 hover:bg-slate-800 transition-colors cursor-pointer`}
        >
          Cancel
        </button>
      )}
    </>
  );
  const renderIntakeMetrics = (entry: {
    clubDnaFitPct: number | null;
    bestArchetypeShortLabel: string;
    physicalEngineScore: number;
    determination: number;
    pace: number;
  }) => (
    <>
      <StatusBadge
        tone={getClubDnaFitTone(entry.clubDnaFitPct)}
        wrap
        className="font-mono text-left"
      >
        DNA Fit {entry.clubDnaFitPct !== null ? `${entry.clubDnaFitPct}%` : '--'} (
        {entry.bestArchetypeShortLabel})
      </StatusBadge>
      <StatusBadge
        tone={getPhysicalScoreTone(entry.physicalEngineScore)}
        wrap
        className="font-mono"
      >
        Phys {entry.physicalEngineScore}/100
      </StatusBadge>
      <span className="text-slate-400">
        Det {entry.determination} · Pac {entry.pace}
      </span>
    </>
  );
  const renderIntakeEmpty = (message: string) => (
    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
      <span>{message}</span>
      {intakePositionFilter !== 'ALL' && (
        <button
          type="button"
          onClick={() => {
            requestFocus('intake-position-all');
            updateIntakeFilter(intakeScope, 'ALL');
          }}
          className="target-min rounded-lg border border-slate-700 px-3 py-1 text-xs font-semibold text-slate-200 hover:bg-slate-800 transition-colors cursor-pointer"
        >
          Show All Positions
        </button>
      )}
    </div>
  );
  const shortStalledWindowStatusMessage = hasQualifyingOlderBaseline
    ? `Baseline interval is ${elapsedDays} days (under ${STALLED_U23_MIN_DAYS} days). Pick an older baseline snapshot to inspect stalled U23 prospects.`
    : `Baseline interval is ${elapsedDays} days (under ${STALLED_U23_MIN_DAYS} days). Sync a later save once at least ${STALLED_U23_MIN_DAYS} in-game days have elapsed to inspect stalled U23 prospects.`;
  const progressionStatusMessage = !progressionDiff
    ? ''
    : progressionDirection === 'STALLED_U23'
      ? stalledProspects.length === 0
        ? isShortStalledWindow
          ? shortStalledWindowStatusMessage
          : 'No stalled U23 prospects detected across this comparison window.'
        : `Showing ${stalledProspects.length} stalled U23 prospect${stalledProspects.length === 1 ? '' : 's'}.`
      : filteredSummaries.length === 0
        ? totalPlayersChanged === 0
          ? 'No relevant attribute changes recorded between these two saves.'
          : 'No players match this filter with meaningful shifts (|Δ| ≥ 2 or key role attributes).'
        : `Showing ${filteredSummaries.length} of ${totalPlayersChanged} player${totalPlayersChanged === 1 ? '' : 's'} with progression shifts${
            progressionDirection === 'RISERS'
              ? ' (Net Risers)'
              : progressionDirection === 'FALLERS'
                ? ' (Net Decliners)'
                : ''
          }.`;
  const detJumps = progressionDiff?.mentoringDeterminationJumps ?? [];
  const mp = progressionDiff?.mentoringProgress;
  const mentoredAvgDet = mp?.mentored.avgDeterminationDelta ?? null;
  const progressionStatusKey = progressionDiff
    ? `${progressionDiff.baselineSaveDate}|${progressionDirection}|${includeDeparted ? '1' : '0'}|${showMinorProgressionShifts ? '1' : '0'}|${filteredSummaries.length}|${totalPlayersChanged}|${stalledProspects.length}`
    : '';
  return (
    <div className="pt-4 space-y-5">
      <div {...clearStatusRegionProps} className="sr-only">
        {clearStatusMessage || intakeFilterAnnouncement}
      </div>
      {progressionArchive.length < 2 || !progressionDiff ? (
        <div className="rounded-xl border border-slate-800 surface-recessed p-6 text-center space-y-3">
          <TrendingUp className="w-6 h-6 text-emerald-500 mx-auto" />
          <SectionHeading level={2} scale="section" className="text-slate-100">
            Awaiting Multi-Save Progression Baseline
          </SectionHeading>
          <p className="text-xs text-slate-400 max-w-md mx-auto">
            {progressionArchive.length === 1
              ? `1 snapshot captured (${formatDisplayDate(progressionArchive[0].saveDate)}). Sync a second .fm save from a later in-game date to unlock attribute risers/fallers, Mentoring Determination Jumps, and Youth Intake Radar.`
              : `Sync at least two .fm saves from different in-game dates to track rolling ${MAX_PROGRESSION_SNAPSHOTS}-save progression diffs.`}
          </p>
          {(onRequestImport || progressionArchive.length === 1) && (
            <div className="flex flex-wrap items-center justify-center gap-2">
              {onRequestImport && (
                <PrimaryButton onClick={onRequestImport} className="gap-2">
                  <Upload aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
                  <span>Import Save</span>
                </PrimaryButton>
              )}
              {progressionArchive.length === 1 &&
                renderClearControls(
                  'surface-elevated',
                  'px-3 py-1.5',
                  'Clear Stored Snapshot',
                  'Tap Again to Clear Snapshot',
                  <Trash2 aria-hidden="true" className="w-3.5 h-3.5" />,
                )}
            </div>
          )}
        </div>
      ) : (
        <>
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="text-xs text-slate-400">
              Comparing{' '}
              <span className="font-mono font-semibold text-slate-100">
                {formatDisplayDate(progressionDiff.baselineSaveDate)}
              </span>{' '}
              &rarr;{' '}
              <span className="font-mono font-semibold text-emerald-400">
                {formatDisplayDate(progressionDiff.latestSaveDate)}
              </span>{' '}
              ({elapsedDays !== null ? `${elapsedDays} days · ` : ''}
              {progressionArchive.length}/{MAX_PROGRESSION_SNAPSHOTS} archived saves)
            </div>
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <label className="inline-flex items-center gap-2 text-xs text-slate-400 w-full sm:w-auto max-w-full min-w-0">
                <span className="shrink-0">Baseline:</span>
                <select
                  aria-label="Baseline snapshot"
                  value={effectiveBaselineIdx}
                  onChange={(e) => handleBaselineChange(Number(e.target.value))}
                  className="target-min w-full sm:w-auto max-w-full min-w-0 flex-1 sm:flex-none px-3 py-1 text-xs font-mono surface-recessed border border-slate-700 rounded-lg text-slate-100"
                >
                  {progressionArchive.slice(0, -1).map((snap, idx) => (
                    <option key={snap.saveDate} value={idx}>
                      {formatDisplayDate(snap.saveDate)} ({Object.keys(snap.players).length}{' '}
                      players)
                    </option>
                  ))}
                </select>
              </label>
              {renderClearControls(
                'surface-recessed',
                'px-3 py-1',
                'Clear Snapshots',
                'Confirm Clear?',
                <Trash2 aria-hidden="true" className="w-3.5 h-3.5" />,
              )}
            </div>
          </div>

          {/* Progression Signal Summary & Filter Controls */}
          <div className="space-y-4">
            {/* Compact Progression KPI Strip */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="rounded-xl border border-slate-800 surface-recessed p-3">
                <div className="type-meta text-slate-400">Players Developing</div>
                <div className="text-base font-bold font-mono tabular-nums mt-0.5 text-emerald-500">
                  {netPositivePlayers} / {totalPlayersChanged}
                </div>
                <div className="type-meta text-slate-400 mt-0.5">Net positive attribute shift</div>
              </div>
              <div className="rounded-xl border border-slate-800 surface-recessed p-3">
                <div className="type-meta text-slate-400">Major Shifts (|Δ| ≥ 2)</div>
                <div className="text-base font-bold font-mono tabular-nums mt-0.5 text-sky-400">
                  {progressionDiff.majorShiftsCount}
                </div>
                <div className="type-meta text-slate-400 mt-0.5">High-impact growth/decline</div>
              </div>
              <div className="rounded-xl border border-slate-800 surface-recessed p-3">
                <div className="type-meta text-slate-400">Mentoring Det Jumps</div>
                <div className="text-base font-bold font-mono tabular-nums mt-0.5 text-amber-400">
                  {progressionDiff.mentoringDeterminationJumps.length}
                </div>
                <div className="type-meta text-slate-400 mt-0.5">Determination +2 or higher</div>
              </div>
              <div className="rounded-xl border border-slate-800 surface-recessed p-3">
                <div className="type-meta text-slate-400">Noise Filtered Out</div>
                <div className="text-base font-bold font-mono tabular-nums mt-0.5 text-slate-300">
                  {progressionDiff.filteredIrrelevantCount}
                </div>
                <div className="type-meta text-slate-400 mt-0.5">Irrelevant GK/outfield stats</div>
              </div>
            </div>

            {/* Collapsible Mentoring Determination Jumps & Personality Shifts */}
            {(detJumps.length > 0 || mp?.hasMentoringData) && (
              <section
                aria-label="Mentoring and Personality Shifts"
                className="rounded-xl border border-amber-500/30 bg-amber-500/5 px-3 py-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 min-w-0 text-xs">
                    <Sparkles aria-hidden="true" className="w-4 h-4 text-amber-400 shrink-0" />
                    <SectionHeading level={2} scale="section" className="text-amber-300">
                      Mentoring &amp; Personality Shifts
                    </SectionHeading>
                    <span className="font-mono tabular-nums text-slate-300">
                      {detJumps.length} Det jump{detJumps.length === 1 ? '' : 's'}
                      {mp?.hasMentoringData && (
                        <>
                          {' · '}
                          <span className="text-emerald-400 font-semibold">
                            {mentoredAvgDet === null
                              ? 'No Det delta'
                              : `${formatSignedFixed(mentoredAvgDet)} avg Det`}
                          </span>{' '}
                          (mentored U22)
                          {' · '}
                          <span className="text-sky-400 font-semibold">
                            {mp.personalityTransitions.length}
                          </span>{' '}
                          personality shift{mp.personalityTransitions.length === 1 ? '' : 's'}
                        </>
                      )}
                    </span>
                  </div>
                  <DisclosureButton
                    expanded={showMentoringDetails}
                    controlsId={`${idPrefix}-mentoring`}
                    onClick={() => setShowMentoringDetails((prev) => !prev)}
                    className="target-min desktop-shell:min-h-[32px] inline-flex items-center gap-1.5 rounded-lg border border-slate-700 surface-elevated px-3 py-1 text-xs font-semibold text-slate-200 hover:bg-slate-800 transition-colors cursor-pointer"
                  >
                    <span>{showMentoringDetails ? 'Hide' : 'Expand'}</span>
                    {showMentoringDetails ? (
                      <ChevronUp aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
                    ) : (
                      <ChevronDown aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
                    )}
                  </DisclosureButton>
                </div>

                {showMentoringDetails && (
                  <div
                    id={`${idPrefix}-mentoring`}
                    className="mt-3 pt-3 border-t border-amber-500/20 space-y-3"
                  >
                    {detJumps.length > 0 && (
                      <div className="space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <SectionHeading level={3} scale="card" className="text-amber-400">
                            Mentoring Determination Jumps (+2 or more)
                          </SectionHeading>
                          <span className="text-xs font-mono tabular-nums text-amber-400">
                            {detJumps.length}
                          </span>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {detJumps.map((j) => (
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

                    {mp?.hasMentoringData && (
                      <div className="rounded-xl border border-slate-800 surface-elevated p-3 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <SectionHeading level={3} scale="card" className="text-slate-100">
                            Mentoring Progress &amp; Personality Shifts
                          </SectionHeading>
                          <span className="type-meta text-slate-400">
                            U22 Determination &amp; visible personality labels only
                          </span>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          {[
                            {
                              label: 'Mentored Youngsters (U22)',
                              metrics: mp.mentored,
                              accent: 'border-emerald-500/35 bg-emerald-500/10',
                              valueTone: 'text-emerald-300',
                            },
                            {
                              label: 'Unmentored Youngsters (U22)',
                              metrics: mp.unmentored,
                              accent: 'border-slate-800 surface-recessed',
                              valueTone: 'text-slate-200',
                            },
                          ].map((cohort) => {
                            const avg = cohort.metrics.avgDeterminationDelta;
                            return (
                              <div
                                key={cohort.label}
                                className={`rounded-lg border p-3 space-y-1 ${cohort.accent}`}
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span className="text-xs font-semibold text-slate-100">
                                    {cohort.label}
                                  </span>
                                  <span className="type-meta font-mono text-slate-400">
                                    {cohort.metrics.youngsterCount} tracked
                                  </span>
                                </div>
                                <div
                                  className={`text-sm font-bold font-mono tabular-nums ${cohort.valueTone}`}
                                >
                                  {avg === null
                                    ? 'No Det delta'
                                    : `${formatSignedFixed(avg)} avg Det`}
                                </div>
                                <div className="type-meta text-slate-400">
                                  {cohort.metrics.improvedCount} rose ·{' '}
                                  {cohort.metrics.declinedCount} slipped ·{' '}
                                  {cohort.metrics.personalityShiftCount} personality shift
                                  {cohort.metrics.personalityShiftCount === 1 ? '' : 's'}
                                </div>
                              </div>
                            );
                          })}
                        </div>

                        {mp.byGroup.length > 0 && (
                          <div className="flex flex-wrap gap-2">
                            {mp.byGroup.map((grp) => (
                              <span
                                key={grp.groupLabel}
                                className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 surface-recessed px-2 py-1 type-meta text-slate-300"
                              >
                                <span className="font-semibold text-slate-100">
                                  {grp.groupLabel}
                                </span>
                                <span className="font-mono tabular-nums">
                                  ({grp.youngsterCount} U22 ·{' '}
                                  {grp.avgDeterminationDelta === null
                                    ? '0.00'
                                    : formatSignedFixed(grp.avgDeterminationDelta)}{' '}
                                  Det)
                                </span>
                              </span>
                            ))}
                          </div>
                        )}

                        {mp.personalityTransitions.length > 0 && (
                          <div className="space-y-1.5">
                            <div className="type-label font-semibold uppercase tracking-wider text-slate-400">
                              Visible Personality Transitions ({mp.personalityTransitions.length})
                            </div>
                            <div className="flex flex-wrap gap-2">
                              {mp.personalityTransitions.map((t) => (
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
                                    <StatusBadge tone="positive">
                                      {t.mentoringGroupLabel}
                                    </StatusBadge>
                                  )}
                                  {t.determinationDelta !== null && t.determinationDelta !== 0 && (
                                    <span className="font-mono tabular-nums font-bold">
                                      Det {formatSignedDelta(t.determinationDelta)}
                                    </span>
                                  )}
                                </StatusBadge>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </section>
            )}

            {/* R821: Compact Stalled U23 Alert Strip / Short-Window / Zero Summary */}
            {(isShortStalledWindow ||
              stalledProspects.length === 0 ||
              progressionDirection !== 'STALLED_U23') && (
              <section
                aria-label="Stalled U23 Prospects"
                className={`rounded-xl border px-3 py-2 ${
                  !isShortStalledWindow && stalledProspects.length > 0
                    ? 'border-amber-500/35 bg-amber-500/5 flex flex-wrap items-center justify-between gap-2'
                    : isShortStalledWindow
                      ? 'border-slate-800 surface-recessed space-y-1'
                      : 'border-slate-800 surface-recessed flex flex-wrap items-center justify-between gap-2'
                }`}
              >
                {isShortStalledWindow ? (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <SectionHeading level={2} scale="section" className="text-slate-100">
                        Stalled U23 Prospects
                      </SectionHeading>
                      <StatusBadge tone="neutral" size="sm" className="font-mono tabular-nums">
                        {elapsedDays}d window
                      </StatusBadge>
                    </div>
                    <p className="text-xs text-slate-400">
                      Only <span className="font-mono font-semibold">{elapsedDays}</span> in-game
                      day{elapsedDays === 1 ? '' : 's'} elapsed between{' '}
                      {formatDisplayDate(progressionDiff.baselineSaveDate)} and{' '}
                      {formatDisplayDate(progressionDiff.latestSaveDate)}.{' '}
                      {hasQualifyingOlderBaseline
                        ? `Select an older baseline snapshot spanning at least ${STALLED_U23_MIN_DAYS} days to flag stalled U23 prospects without short-term noise.`
                        : `Sync a later save once at least ${STALLED_U23_MIN_DAYS} in-game days have elapsed to flag stalled U23 prospects without short-term noise.`}
                    </p>
                  </>
                ) : stalledProspects.length > 0 ? (
                  <>
                    <div className="flex flex-wrap items-center gap-2 min-w-0 text-xs">
                      <AlertTriangle
                        aria-hidden="true"
                        className="w-4 h-4 text-amber-400 shrink-0"
                      />
                      <SectionHeading level={2} scale="section" className="text-slate-100">
                        Stalled U23 Prospects
                      </SectionHeading>
                      <StatusBadge tone="warning" size="sm" className="font-mono tabular-nums">
                        {stalledProspects.length}
                      </StatusBadge>
                      <span className="text-slate-400">
                        Flat or negative visible growth across {elapsedWindowLabel}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        requestFocus('progression-direction-stalled');
                        handleDirectionChange('STALLED_U23');
                      }}
                      className="target-min desktop-shell:min-h-[32px] rounded-lg border border-amber-500/50 bg-amber-500/15 px-3 py-1 text-xs font-semibold text-amber-200 hover:bg-amber-500/25 transition-colors cursor-pointer"
                    >
                      Review Stalled U23
                    </button>
                  </>
                ) : (
                  <>
                    <SectionHeading level={2} scale="section" className="text-slate-100">
                      Stalled U23 Prospects
                    </SectionHeading>
                    <span className="text-xs text-slate-400">
                      0 stalled U23 prospects across {elapsedWindowLabel}.
                    </span>
                  </>
                )}
              </section>
            )}

            {/* Player-Grouped Progression Controls */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 surface-recessed px-3 py-2">
              <div
                role="group"
                aria-label="Progression direction filter"
                className="flex flex-wrap items-center gap-2"
              >
                {(
                  [
                    { id: 'ALL', label: 'All Players' },
                    { id: 'RISERS', label: 'Net Risers' },
                    { id: 'FALLERS', label: 'Net Decliners' },
                    {
                      id: 'STALLED_U23',
                      label:
                        stalledProspects.length > 0
                          ? `Stalled U23 (${stalledProspects.length})`
                          : 'Stalled U23',
                    },
                  ] as const
                ).map((opt) => (
                  <ToggleButton
                    key={opt.id}
                    ref={
                      opt.id === 'ALL'
                        ? registerTarget('progression-direction-all')
                        : opt.id === 'STALLED_U23'
                          ? registerTarget('progression-direction-stalled')
                          : undefined
                    }
                    pressed={progressionDirection === opt.id}
                    onClick={() => handleDirectionChange(opt.id)}
                    className={`target-min desktop-shell:min-h-[32px] rounded-lg px-3 py-1 text-xs font-semibold border transition cursor-pointer ${
                      progressionDirection === opt.id
                        ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                        : 'bg-slate-900/70 text-slate-400 border-slate-800 hover:text-slate-200'
                    }`}
                  >
                    {opt.label}
                  </ToggleButton>
                ))}
              </div>

              {progressionDirection === 'STALLED_U23' ? (
                <span className="type-meta text-slate-400">
                  Visible U23 attributes &amp; minutes only
                </span>
              ) : (
                <div className="flex flex-wrap items-center gap-1.5">
                  {departedSummaries.length > 0 && (
                    <ToggleButton
                      pressed={includeDeparted}
                      onClick={handleToggleDeparted}
                      className={`target-min desktop-shell:min-h-[32px] rounded-lg px-3 py-1 text-xs font-semibold border transition cursor-pointer ${
                        includeDeparted
                          ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                          : 'bg-slate-900/70 text-slate-300 border-slate-700 hover:border-slate-600'
                      }`}
                    >
                      Include Departed ({departedSummaries.length})
                    </ToggleButton>
                  )}
                  <ToggleButton
                    ref={registerTarget('minor-shifts-toggle')}
                    pressed={showMinorProgressionShifts}
                    onClick={() => handleSetMinorShifts(!showMinorProgressionShifts)}
                    className={`target-min desktop-shell:min-h-[32px] rounded-lg px-3 py-1 text-xs font-semibold border transition cursor-pointer ${
                      showMinorProgressionShifts
                        ? 'bg-sky-500/20 text-sky-300 border-sky-500/40'
                        : 'bg-slate-900/70 text-slate-300 border-slate-700 hover:border-slate-600'
                    }`}
                  >
                    Include Minor Shifts (±1)
                  </ToggleButton>
                  {!showMinorProgressionShifts && hiddenMinorOnlyPlayers > 0 && (
                    <span className="type-meta font-mono tabular-nums text-slate-400">
                      {hiddenMinorOnlyPlayers} minor-only hidden
                    </span>
                  )}
                </div>
              )}
            </div>

            <FilterResultsStatus
              message={progressionStatusMessage}
              changeKey={progressionStatusKey}
              testId="squad-progression-filter-status"
            />

            {/* Player-Grouped Impact Cards / Aligned Stalled U23 Grid Table */}
            {progressionDirection === 'STALLED_U23' ? (
              stalledProspects.length === 0 ? (
                <div className="rounded-xl border border-slate-800 p-6 text-center space-y-2">
                  <p className="text-xs text-slate-400">{progressionStatusMessage}</p>
                </div>
              ) : (
                <div
                  data-testid="stalled-u23-table"
                  className="rounded-xl border border-slate-800 surface-elevated overflow-hidden"
                >
                  <div
                    aria-hidden="true"
                    className="hidden lg:grid lg:grid-cols-12 lg:items-center gap-3 px-4 py-2 border-b border-slate-800 surface-recessed type-label uppercase tracking-wider text-slate-400"
                  >
                    <span className="col-span-3">Player</span>
                    <span className="col-span-3">Rating &amp; Unit</span>
                    <span className="col-span-1 text-right">Attr &Delta;</span>
                    <span className="col-span-2 text-right">Role Fit &Delta;</span>
                    <span className="col-span-1 text-right">Minutes</span>
                    <span className="col-span-2 text-right">Action</span>
                  </div>
                  <div className="divide-y divide-slate-800">
                    {stalledProspects.map((prospect) => {
                      const matchedPlayer = playerByUid.get(prospect.uid);
                      const isSelectable = Boolean(matchedPlayer && onSelectPlayer);
                      const playerIdentity = (
                        <>
                          <span className="block text-sm font-semibold text-slate-100 group-hover:text-emerald-400 transition break-words">
                            {prospect.playerName}
                          </span>
                          <span className="block type-meta text-slate-400">
                            {prospect.position} · Age {formatAge(prospect.age)}
                          </span>
                        </>
                      );
                      return (
                        <div
                          key={prospect.uid}
                          className="min-w-0 px-4 py-2 grid grid-cols-1 lg:grid-cols-12 lg:items-center gap-2 lg:gap-3 hover:bg-slate-800/70 transition-colors"
                        >
                          <div className="min-w-0 lg:col-span-3">
                            {isSelectable && matchedPlayer ? (
                              <button
                                type="button"
                                onClick={() => onSelectPlayer?.(matchedPlayer)}
                                className="target-min text-left min-w-0 w-full cursor-pointer group"
                              >
                                {playerIdentity}
                              </button>
                            ) : (
                              <div className="text-left min-w-0">{playerIdentity}</div>
                            )}
                          </div>

                          <div className="lg:col-span-3 flex flex-wrap items-center gap-1.5 text-xs font-mono tabular-nums text-slate-300 min-w-0">
                            <span className="text-amber-400">
                              {prospect.abilityStars.toFixed(1)}&#9733;
                            </span>
                            <span className="text-slate-400">&rarr;</span>
                            <span className="text-emerald-400">
                              {prospect.potentialStars.toFixed(1)}&#9733;
                            </span>
                            {prospect.onLoan ? (
                              <StatusBadge tone="info" size="sm" wrap>
                                On Loan
                              </StatusBadge>
                            ) : prospect.squadUnit ? (
                              <span className="font-sans text-slate-400">
                                · {prospect.squadUnit}
                              </span>
                            ) : null}
                          </div>

                          <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,5rem),1fr))] gap-2 pt-2 border-t border-slate-800 lg:contents lg:pt-0 lg:border-0">
                            <div className="min-w-0 break-words lg:col-span-1 lg:text-right">
                              <span className="block lg:hidden type-meta text-slate-400">
                                Attr &Delta;
                              </span>
                              <span
                                className={`text-xs font-mono tabular-nums font-semibold ${
                                  prospect.netDelta < 0 ? 'text-rose-400' : 'text-slate-400'
                                }`}
                              >
                                {formatSignedDelta(prospect.netDelta)}
                              </span>
                            </div>

                            <div className="min-w-0 break-words lg:col-span-2 lg:text-right">
                              <span className="block lg:hidden type-meta text-slate-400">
                                Role Fit &Delta;
                              </span>
                              <span
                                title={
                                  prospect.roleFitPct !== null
                                    ? `${prospect.roleFitPct}% (${formatSignedDelta(prospect.roleFitDelta, '%')})`
                                    : undefined
                                }
                                className={`text-xs font-mono tabular-nums font-semibold ${
                                  prospect.roleFitDelta < 0 ? 'text-rose-400' : 'text-slate-400'
                                }`}
                              >
                                {formatSignedDelta(prospect.roleFitDelta, '%')}
                              </span>
                            </div>

                            <div className="min-w-0 break-words lg:col-span-1 lg:text-right">
                              <span className="block lg:hidden type-meta text-slate-400">
                                Minutes
                              </span>
                              <span className="text-xs font-mono tabular-nums text-slate-300">
                                {prospect.minutes !== null
                                  ? formatPlayedMinutes(prospect.minutes)
                                  : `Mins ${MISSING_VALUE}`}
                              </span>
                            </div>
                          </div>

                          <div className="min-w-0 lg:col-span-2 flex lg:justify-end">
                            <StatusBadge
                              tone={stalledActionTone(prospect.actionTag)}
                              size="sm"
                              wrap
                              className="text-left"
                            >
                              {prospect.actionTag}
                            </StatusBadge>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )
            ) : filteredSummaries.length === 0 ? (
              <div className="rounded-xl border border-slate-800 p-6 text-center space-y-2">
                <p className="text-xs text-slate-400">
                  {totalPlayersChanged === 0
                    ? 'No relevant attribute changes recorded between these two saves.'
                    : 'No players match this filter with meaningful shifts (|Δ| ≥ 2 or key role attributes).'}
                </p>
                {!showMinorProgressionShifts && totalPlayersChanged > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      requestFocus('minor-shifts-toggle');
                      handleSetMinorShifts(true);
                    }}
                    className="target-min px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-emerald-300 border border-slate-700 cursor-pointer"
                  >
                    Show All {totalPlayersChanged} Players (Including Minor ±1 Shifts)
                  </button>
                )}
              </div>
            ) : (
              <div className="space-y-3">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {visibleSummaries.map((summary) => {
                    const matchedPlayer = playerByUid.get(summary.uid);
                    const isSelectable = Boolean(matchedPlayer && onSelectPlayer);
                    const isExpanded = Boolean(expandedMinorUids[summary.uid]);
                    const visibleDeltas =
                      showMinorProgressionShifts || isExpanded
                        ? summary.deltas
                        : summary.meaningfulDeltas;
                    const deltasPanelId = `${idPrefix}-deltas-${summary.uid}`;
                    const playerCardHeaderContent = (
                      <>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-sm font-bold text-white group-hover:text-emerald-400 transition break-words">
                            {summary.playerName}
                          </span>
                          {summary.isDeparted && (
                            <StatusBadge tone="warning" size="sm">
                              Left
                            </StatusBadge>
                          )}
                        </div>
                        <div className="type-meta font-mono text-slate-400 mt-0.5">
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
                      </>
                    );

                    return (
                      <div
                        key={summary.uid}
                        ref={registerTarget(`progression-player-card:${summary.uid}`)}
                        tabIndex={-1}
                        data-testid={`progression-player-card-${summary.uid}`}
                        className="rounded-xl border border-slate-800 surface-elevated p-4 space-y-3 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          {isSelectable && matchedPlayer ? (
                            <button
                              ref={registerTarget(`progression-player-action:${summary.uid}`)}
                              type="button"
                              onClick={() => onSelectPlayer?.(matchedPlayer)}
                              className="target-min flex flex-col justify-center text-left min-w-0 flex-1 cursor-pointer group"
                            >
                              {playerCardHeaderContent}
                            </button>
                          ) : (
                            <div className="flex flex-col justify-center text-left min-w-0 flex-1">
                              {playerCardHeaderContent}
                            </div>
                          )}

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
                              Net {formatSignedDelta(summary.netDelta)}
                            </span>
                          </div>
                        </div>

                        {/* Humanized Attribute Delta Chips */}
                        <div id={deltasPanelId} className="flex flex-wrap gap-1.5">
                          {visibleDeltas.length === 0 && summary.isDeparted ? (
                            <span className="type-meta text-slate-400">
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
                            className={`target-min inline-flex items-center type-meta font-medium text-slate-400 ${
                              isExpanded ? 'hover:text-slate-200' : 'hover:text-emerald-300'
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
                {filteredSummaries.length > visibleSummaries.length && (
                  <div
                    data-testid="progression-cards-pagination"
                    className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800"
                  >
                    <span className="type-meta font-mono tabular-nums text-slate-400">
                      Showing {visibleSummaries.length} of {filteredSummaries.length} players
                    </span>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          expandProgressionCards(
                            nextWindowLimit(
                              visibleProgressionLimit,
                              PROGRESSION_CARD_PAGE_SIZE,
                              filteredSummaries.length,
                            ),
                          )
                        }
                        className="min-h-[44px] desktop-shell:min-h-[36px] px-3 py-1 rounded-lg text-xs font-semibold bg-slate-800 text-slate-200 hover:bg-slate-700 cursor-pointer transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                      >
                        Show{' '}
                        {Math.min(
                          PROGRESSION_CARD_PAGE_SIZE,
                          filteredSummaries.length - visibleSummaries.length,
                        )}{' '}
                        More
                      </button>
                      {filteredSummaries.length - visibleSummaries.length >
                        PROGRESSION_CARD_PAGE_SIZE && (
                        <button
                          type="button"
                          onClick={() => expandProgressionCards(filteredSummaries.length)}
                          className="min-h-[44px] desktop-shell:min-h-[36px] px-3 py-1 rounded-lg text-xs font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 hover:bg-emerald-500/25 cursor-pointer transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                        >
                          Show All ({filteredSummaries.length})
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Youth Intake / Newgen Radar (R768: Managed Club + Worldwide U18 scopes) */}
          <section
            aria-label="Youth Intake and Newgen Radar"
            className="rounded-xl border border-slate-800 p-4 space-y-3"
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 space-y-1">
                <SectionHeading level={2} scale="section" className="text-sky-400">
                  Youth Intake &amp; Newgen Radar
                </SectionHeading>
                <p className="type-body text-slate-400">
                  {intakeScope === 'WORLDWIDE_U18'
                    ? `New U18 arrivals across all scouted clubs since ${formatDisplayDate(progressionDiff.baselineSaveDate)} — visible scouting data only.`
                    : `New club arrivals and academy intakes since ${formatDisplayDate(progressionDiff.baselineSaveDate)} — visible scouting data only.`}
                </p>
              </div>
              <div
                role="group"
                aria-label="Youth intake radar scope"
                className="inline-flex flex-wrap items-center gap-1 rounded-lg border border-slate-700 surface-recessed p-1"
              >
                <ToggleButton
                  ref={registerTarget('intake-scope-managed')}
                  pressed={intakeScope === 'MANAGED_CLUB'}
                  onClick={() => updateIntakeFilter('MANAGED_CLUB', intakePositionFilter)}
                  className={`target-min px-3 py-1 rounded-md text-xs font-mono tabular-nums font-semibold transition-colors cursor-pointer ${
                    intakeScope === 'MANAGED_CLUB'
                      ? 'bg-sky-500/15 border border-sky-500/40 text-sky-300'
                      : 'border border-transparent text-slate-300 hover:bg-slate-800'
                  }`}
                >
                  Managed Club ({progressionDiff.newgenRadar.length})
                </ToggleButton>
                <ToggleButton
                  ref={registerTarget('intake-scope-worldwide')}
                  pressed={intakeScope === 'WORLDWIDE_U18'}
                  onClick={() => updateIntakeFilter('WORLDWIDE_U18', intakePositionFilter)}
                  className={`target-min px-3 py-1 rounded-md text-xs font-mono tabular-nums font-semibold transition-colors cursor-pointer ${
                    intakeScope === 'WORLDWIDE_U18'
                      ? 'bg-sky-500/15 border border-sky-500/40 text-sky-300'
                      : 'border border-transparent text-slate-300 hover:bg-slate-800'
                  }`}
                >
                  Worldwide U18 (
                  {worldwideWave.available ? worldwideWave.totalNewArrivals : 'Needs newer save'})
                </ToggleButton>
              </div>
            </div>

            {/* Slim Sky-Tinted Intake Wave Alert Strip */}
            {worldwideWave.available && worldwideWave.totalNewArrivals > 0 && (
              <div
                data-testid="worldwide-intake-wave-strip"
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-sky-500/40 bg-sky-500/10 px-3 py-2"
              >
                <div className="flex items-start sm:items-center gap-2 text-xs text-slate-100 min-w-0">
                  <Radar
                    aria-hidden="true"
                    className="w-4 h-4 text-sky-400 shrink-0 mt-0.5 sm:mt-0"
                  />
                  <span className="tabular-nums break-words">
                    Intake wave detected:{' '}
                    <strong className="font-semibold text-sky-300">
                      {worldwideWave.totalNewArrivals} new U18 prospect
                      {worldwideWave.totalNewArrivals === 1 ? '' : 's'}
                    </strong>
                    {worldwideWave.clubCount > 0 && (
                      <>
                        {' '}
                        across {worldwideWave.clubCount} club
                        {worldwideWave.clubCount === 1 ? '' : 's'}
                      </>
                    )}
                    {worldwideWave.topProspect && (
                      <>
                        {' '}
                        &middot; Top prospect:{' '}
                        <strong className="font-semibold text-white">
                          {worldwideWave.topProspect.playerName}
                        </strong>{' '}
                        ({worldwideWave.topProspect.position},{' '}
                        {formatAge(worldwideWave.topProspect.age)}
                        {worldwideWave.topProspect.currentClub
                          ? `, ${worldwideWave.topProspect.currentClub}`
                          : ''}{' '}
                        &middot; Meta{' '}
                        {worldwideWave.topProspect.metaScore !== null
                          ? worldwideWave.topProspect.metaScore.toFixed(1)
                          : '--'}{' '}
                        &middot; DNA Fit{' '}
                        {worldwideWave.topProspect.clubDnaFitPct !== null
                          ? `${worldwideWave.topProspect.clubDnaFitPct}%`
                          : '--'}
                        )
                      </>
                    )}
                  </span>
                </div>
                {intakeScope !== 'WORLDWIDE_U18' ? (
                  <button
                    type="button"
                    onClick={() => {
                      requestFocus('intake-scope-worldwide');
                      updateIntakeFilter('WORLDWIDE_U18', 'ALL', 'wave_alert_cta');
                    }}
                    className="target-min shrink-0 rounded-md border border-sky-400/60 bg-sky-500/20 px-3 py-1 text-xs font-mono font-semibold text-sky-200 hover:bg-sky-500/30 transition-colors cursor-pointer"
                  >
                    Filter U18
                  </button>
                ) : (
                  <StatusBadge tone="info" className="font-mono shrink-0">
                    Worldwide U18
                  </StatusBadge>
                )}
              </div>
            )}

            {/* Position Filters & Sort Summary Row */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div
                role="group"
                aria-label="Youth intake position filter"
                className="flex flex-wrap items-center gap-1"
              >
                {INTAKE_POSITION_FILTERS.map((posId) => {
                  const isActive = intakePositionFilter === posId;
                  return (
                    <ToggleButton
                      key={posId}
                      ref={posId === 'ALL' ? registerTarget('intake-position-all') : undefined}
                      pressed={isActive}
                      onClick={() => updateIntakeFilter(intakeScope, posId)}
                      className={`target-min px-3 py-1 rounded-lg text-xs font-mono font-semibold border transition-colors cursor-pointer ${
                        isActive
                          ? 'bg-sky-500/15 border-sky-500/40 text-sky-300'
                          : 'surface-recessed border-slate-700 text-slate-300 hover:border-slate-500'
                      }`}
                    >
                      {posId === 'ALL' ? 'All' : posId}
                    </ToggleButton>
                  );
                })}
              </div>
              <span className="type-meta font-mono text-slate-400">
                {intakeScope === 'WORLDWIDE_U18'
                  ? 'Sort: Meta Score → DNA Fit → Det'
                  : `Sort: Stars → DNA Fit → Phys (${progressionDiff.youthIntakeHighlights.length} U18 / ${progressionDiff.newgenRadar.length} total)`}
              </span>
            </div>

            {intakeScope === 'WORLDWIDE_U18' ? (
              !worldwideWave.available ? (
                <div
                  data-testid="worldwide-intake-legacy-fallback"
                  className="rounded-xl border border-slate-800 surface-recessed p-4 space-y-2"
                >
                  <p className="heading-card text-slate-200">
                    Worldwide U18 tracking starts on your next save import
                  </p>
                  <p className="type-body text-slate-400">
                    One or both selected snapshots were saved before worldwide U18 tracking was
                    added. Import a newer .fm save to compare external U18 arrivals using visible
                    scouting data.
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    {onRequestImport && (
                      <PrimaryButton size="sm" onClick={onRequestImport} className="gap-2">
                        <Upload aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
                        <span>Import Save</span>
                      </PrimaryButton>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        requestFocus('intake-scope-managed');
                        updateIntakeFilter(
                          'MANAGED_CLUB',
                          intakePositionFilter,
                          'legacy_fallback_back',
                        );
                      }}
                      className="target-min inline-flex items-center rounded-lg border border-slate-700 surface-elevated px-3 py-1 text-xs font-semibold text-slate-200 hover:bg-slate-800 transition-colors cursor-pointer"
                    >
                      Back to Managed Club ({progressionDiff.newgenRadar.length})
                    </button>
                  </div>
                </div>
              ) : filteredWorldwideRadar.length === 0 ? (
                renderIntakeEmpty(
                  worldwideRadar.length === 0
                    ? `No new worldwide U18 prospects detected since ${formatDisplayDate(progressionDiff.baselineSaveDate)}.`
                    : `No worldwide U18 prospects match the ${intakePositionFilter} filter.`,
                )
              ) : (
                <div className="space-y-3">
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                    {visibleWorldwideRadar.map((prospect, idx) => {
                      const validTransferValue = readValidTransferValue(prospect, {
                        requirePositive: true,
                      });
                      const formattedValue =
                        validTransferValue !== null
                          ? formatClubMoney(validTransferValue, currencySymbol)
                          : null;
                      const nationLabel = prospect.nationality
                        ? formatNation(prospect.nationality)
                        : null;
                      const metaParts = [
                        prospect.currentClub,
                        nationLabel && nationLabel !== '--' ? nationLabel : null,
                        prospect.position,
                        `Age ${formatAge(prospect.age)}`,
                        formattedValue,
                      ].filter((part): part is string => Boolean(part));
                      const isTracked = trackedUidSet.has(prospect.uid);
                      const showCardActions = Boolean(onOpenShortlistTarget || onToggleTrackTarget);

                      return (
                        <article
                          key={prospect.uid}
                          ref={registerTarget(`worldwide-u18-card:${prospect.uid}`)}
                          tabIndex={-1}
                          data-testid={`worldwide-u18-card-${prospect.uid}`}
                          className="min-w-0 rounded-xl border border-slate-700 bg-slate-800/70 p-3 flex flex-col justify-between gap-3 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                        >
                          <div className="space-y-1 min-w-0">
                            <div className="flex items-center justify-between gap-2 min-w-0">
                              <span className="text-sm font-bold text-white truncate tabular-nums">
                                #{idx + 1} {prospect.playerName}
                              </span>
                              <StatusBadge tone="info" className="font-mono shrink-0">
                                U18 INTAKE
                              </StatusBadge>
                            </div>
                            <p className="type-meta font-mono tabular-nums text-slate-300 break-words">
                              {metaParts.join(' · ')}
                            </p>
                          </div>
                          <div className="min-w-0 flex flex-wrap items-center gap-2 pt-2 border-t border-slate-700 type-meta font-mono tabular-nums">
                            <StatusBadge tone="neutral" wrap className="font-mono">
                              Meta{' '}
                              {prospect.metaScore !== null ? prospect.metaScore.toFixed(1) : '--'}
                            </StatusBadge>
                            {renderIntakeMetrics(prospect)}
                          </div>
                          {showCardActions && (
                            <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-700">
                              {onOpenShortlistTarget && (
                                <button
                                  ref={registerTarget(`worldwide-u18-action:${prospect.uid}`)}
                                  type="button"
                                  onClick={() =>
                                    onOpenShortlistTarget(resolveWorldwideProspectTarget(prospect))
                                  }
                                  aria-label={`Inspect ${prospect.playerName}`}
                                  className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1 text-xs font-semibold text-slate-200 hover:border-sky-500/50 hover:text-sky-300 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                                >
                                  <Eye className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                                  <span>Inspect</span>
                                </button>
                              )}
                              {onToggleTrackTarget && (
                                <ToggleButton
                                  ref={
                                    !onOpenShortlistTarget
                                      ? registerTarget(`worldwide-u18-action:${prospect.uid}`)
                                      : undefined
                                  }
                                  pressed={isTracked}
                                  aria-label={`Track ${prospect.playerName}`}
                                  onClick={() =>
                                    onToggleTrackTarget(resolveWorldwideProspectTarget(prospect))
                                  }
                                  className={`min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center gap-1 rounded-lg border px-3 py-1 text-xs font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                                    isTracked
                                      ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25'
                                      : 'border-slate-700 bg-slate-900 text-slate-200 hover:border-sky-500/50 hover:text-sky-300'
                                  }`}
                                >
                                  {isTracked ? (
                                    <BookmarkCheck
                                      className="w-3.5 h-3.5 shrink-0"
                                      aria-hidden="true"
                                    />
                                  ) : (
                                    <BookmarkPlus
                                      className="w-3.5 h-3.5 shrink-0"
                                      aria-hidden="true"
                                    />
                                  )}
                                  <span>Track</span>
                                </ToggleButton>
                              )}
                            </div>
                          )}
                        </article>
                      );
                    })}
                  </div>
                  {filteredWorldwideRadar.length > visibleWorldwideRadar.length && (
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800">
                      <span className="type-meta font-mono tabular-nums text-slate-400">
                        Showing {visibleWorldwideRadar.length} of {filteredWorldwideRadar.length}{' '}
                        prospects
                      </span>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            expandWorldwideRadar(
                              nextWindowLimit(
                                visibleWorldwideLimit,
                                WORLDWIDE_U18_PAGE_SIZE,
                                filteredWorldwideRadar.length,
                              ),
                            )
                          }
                          className="min-h-[44px] desktop-shell:min-h-[32px] px-3 py-1 rounded-lg text-xs font-semibold bg-slate-800 text-slate-200 hover:bg-slate-700 cursor-pointer transition"
                        >
                          Show{' '}
                          {Math.min(
                            WORLDWIDE_U18_PAGE_SIZE,
                            filteredWorldwideRadar.length - visibleWorldwideRadar.length,
                          )}{' '}
                          More
                        </button>
                        {filteredWorldwideRadar.length - visibleWorldwideRadar.length >
                          WORLDWIDE_U18_PAGE_SIZE && (
                          <button
                            type="button"
                            onClick={() => expandWorldwideRadar(filteredWorldwideRadar.length)}
                            className="min-h-[44px] desktop-shell:min-h-[32px] px-3 py-1 rounded-lg text-xs font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 hover:bg-emerald-500/25 cursor-pointer transition"
                          >
                            Show All ({filteredWorldwideRadar.length})
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )
            ) : filteredManagedRadar.length === 0 ? (
              renderIntakeEmpty(
                progressionDiff.newgenRadar.length === 0
                  ? `No new club arrivals added since ${formatDisplayDate(progressionDiff.baselineSaveDate)}.`
                  : `No managed club arrivals match the ${intakePositionFilter} filter.`,
              )
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                {filteredManagedRadar.map((n, idx) => {
                  const matchedPlayer = playerByUid.get(n.uid);
                  const isSelectable = Boolean(matchedPlayer && onSelectPlayer);
                  const managedToneClass = n.isYouthIntakeHighlight
                    ? 'bg-sky-500/10 text-sky-200 border-sky-500/40'
                    : 'bg-slate-800/70 text-slate-300 border-slate-700';
                  const managedHoverClass = n.isYouthIntakeHighlight
                    ? 'hover:border-sky-400'
                    : 'hover:border-slate-600';
                  const managedCardContent = (
                    <>
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-white truncate">
                          #{idx + 1} {n.playerName}
                        </span>
                        {n.isYouthIntakeHighlight && (
                          <StatusBadge tone="info" className="font-mono shrink-0">
                            U18 INTAKE
                          </StatusBadge>
                        )}
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-2 type-meta font-mono">
                        <span className="text-slate-300">
                          {n.position} · Age {formatAge(n.age)}
                        </span>
                        <span className="text-amber-400 font-bold">
                          {n.abilityStars.toFixed(1)}★/{n.potentialStars.toFixed(1)}★
                        </span>
                      </div>
                      <div className="mt-2 min-w-0 flex flex-wrap items-center gap-2 type-meta font-mono">
                        {renderIntakeMetrics(n)}
                      </div>
                    </>
                  );
                  if (isSelectable && matchedPlayer) {
                    return (
                      <button
                        key={n.uid}
                        type="button"
                        onClick={() => onSelectPlayer?.(matchedPlayer)}
                        className={`min-w-0 text-left rounded-xl p-3 text-xs border transition cursor-pointer ${managedToneClass} ${managedHoverClass}`}
                      >
                        {managedCardContent}
                      </button>
                    );
                  }
                  return (
                    <article
                      key={n.uid}
                      className={`min-w-0 text-left rounded-xl p-3 text-xs border ${managedToneClass}`}
                    >
                      {managedCardContent}
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
};
