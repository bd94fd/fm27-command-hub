/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Interactive round-by-round Standings Race Replay (R950).
 * Lazy-loaded inside LeagueReportPanel Season Charts with Play/Pause, matchday
 * scrubber, 1x/2x speed, Follow Our Club / Top 10 focus toggle, 5-round rank
 * deltas, zone cutlines, keyboard stepping, and reduced-motion support.
 * Strictly read-only, ephemeral state only (zero localStorage, zero raw CA/PA).
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Pause, Play, SkipBack, SkipForward } from 'lucide-react';
import {
  formatOrdinal,
  type StandingsRaceClubEntry,
  type StandingsRaceResult,
  type StandingsRaceZoneCutline,
} from '../utils/leagueProjections';
import type { TrajectoryChartMode } from './LeagueTrajectoryChart';
import { StatusBadge } from './ui/StatusBadge';

export interface StandingsRaceReplayProps {
  race: StandingsRaceResult;
  competitionName: string;
  onSelectChartMode?: (mode: TrajectoryChartMode) => void;
}

type PlaybackSpeed = 1 | 2;
type FocusMode = 'club' | 'top10';

const VISIBLE_SLICE_LIMIT = 10;
const BASE_INTERVAL_MS = 700;
const FAST_INTERVAL_MS = 350;

function readReducedMotionPreference(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function formatSignedNumber(value: number): string {
  if (value > 0) return `+${value}`;
  return String(value);
}

function getCutlineStyles(zone: StandingsRaceZoneCutline['zone']): {
  lineClass: string;
  textClass: string;
} {
  if (zone === 'promotion') {
    return {
      lineClass: 'border-emerald-500/50',
      textClass: 'text-emerald-400',
    };
  }
  if (zone === 'playoff') {
    return {
      lineClass: 'border-amber-500/50',
      textClass: 'text-amber-400',
    };
  }
  return {
    lineClass: 'border-rose-500/50',
    textClass: 'text-rose-400',
  };
}

function getDeltaTone(delta: number): 'positive' | 'critical' | 'neutral' {
  if (delta > 0) return 'positive';
  if (delta < 0) return 'critical';
  return 'neutral';
}

function formatRankDeltaAriaLabel(delta: number): string {
  if (delta > 0) {
    return `5-round rank change: up ${delta} ${delta === 1 ? 'place' : 'places'}`;
  }
  if (delta < 0) {
    const places = Math.abs(delta);
    return `5-round rank change: down ${places} ${places === 1 ? 'place' : 'places'}`;
  }
  return '5-round rank change: unchanged';
}

export const StandingsRaceReplay: React.FC<StandingsRaceReplayProps> = ({
  race,
  competitionName,
  onSelectChartMode,
}) => {
  const maxCompletedMd = Math.max(1, race.frames.length);
  const [currentMd, setCurrentMd] = useState<number>(maxCompletedMd);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [playbackStatus, setPlaybackStatus] = useState<string>('');
  const [speed, setSpeed] = useState<PlaybackSpeed>(1);
  const [focusMode, setFocusMode] = useState<FocusMode>(
    race.managedClubUid !== null ? 'club' : 'top10',
  );
  const [prefersReducedMotion, setPrefersReducedMotion] = useState<boolean>(
    readReducedMotionPreference,
  );

  // Sync reduced-motion media query changes
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setPrefersReducedMotion(mq.matches);
    const handleChange = (event: MediaQueryListEvent) => {
      setPrefersReducedMotion(event.matches);
    };
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', handleChange);
      return () => mq.removeEventListener('change', handleChange);
    }
    return undefined;
  }, []);

  // Clamp currentMd if save data changes
  const activeMd = Math.min(maxCompletedMd, Math.max(1, currentMd));

  // Advance frame-by-frame while playing and stop cleanly at final completed matchday
  useEffect(() => {
    if (!isPlaying) return undefined;
    const intervalMs = speed === 2 ? FAST_INTERVAL_MS : BASE_INTERVAL_MS;
    const timer = window.setInterval(() => {
      setCurrentMd((prev) => {
        if (prev >= maxCompletedMd) {
          setIsPlaying(false);
          setPlaybackStatus(
            `Playback completed at Matchday ${maxCompletedMd} of ${maxCompletedMd}.`,
          );
          return maxCompletedMd;
        }
        const next = prev + 1;
        if (next >= maxCompletedMd) {
          setIsPlaying(false);
          setPlaybackStatus(
            `Playback completed at Matchday ${maxCompletedMd} of ${maxCompletedMd}.`,
          );
        }
        return next;
      });
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [isPlaying, speed, maxCompletedMd]);

  const setMatchday = useCallback(
    (md: number) => {
      setCurrentMd(Math.min(maxCompletedMd, Math.max(1, md)));
    },
    [maxCompletedMd],
  );

  const handleTogglePlay = useCallback(() => {
    if (isPlaying) {
      setIsPlaying(false);
      setPlaybackStatus(`Playback paused at Matchday ${activeMd} of ${maxCompletedMd}.`);
      return;
    }
    const startMd = activeMd >= maxCompletedMd ? 1 : activeMd;
    if (activeMd >= maxCompletedMd) {
      setCurrentMd(1);
    }
    setIsPlaying(true);
    setPlaybackStatus(`Playback started at Matchday ${startMd} of ${maxCompletedMd}.`);
  }, [isPlaying, activeMd, maxCompletedMd]);

  const handlePrev = useCallback(() => {
    if (activeMd <= 1) return;
    if (isPlaying) {
      setPlaybackStatus(`Playback paused at Matchday ${activeMd - 1} of ${maxCompletedMd}.`);
    }
    setIsPlaying(false);
    setMatchday(activeMd - 1);
  }, [activeMd, isPlaying, maxCompletedMd, setMatchday]);

  const handleNext = useCallback(() => {
    if (activeMd >= maxCompletedMd) return;
    if (isPlaying) {
      setPlaybackStatus(`Playback paused at Matchday ${activeMd + 1} of ${maxCompletedMd}.`);
    }
    setIsPlaying(false);
    setMatchday(activeMd + 1);
  }, [activeMd, isPlaying, maxCompletedMd, setMatchday]);

  const handleSliderChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const nextMd = Math.min(maxCompletedMd, Math.max(1, Number(event.target.value)));
      if (isPlaying) {
        setPlaybackStatus(`Playback paused at Matchday ${nextMd} of ${maxCompletedMd}.`);
      }
      setIsPlaying(false);
      setMatchday(nextMd);
    },
    [isPlaying, maxCompletedMd, setMatchday],
  );

  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      const target = event.target as HTMLElement | null;
      if (target && target.tagName === 'INPUT') return;
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        setIsPlaying(false);
        setMatchday(activeMd - 1);
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        setIsPlaying(false);
        setMatchday(activeMd + 1);
      } else if (event.key === 'Home') {
        event.preventDefault();
        setIsPlaying(false);
        setMatchday(1);
      } else if (event.key === 'End') {
        event.preventDefault();
        setIsPlaying(false);
        setMatchday(maxCompletedMd);
      }
    },
    [activeMd, maxCompletedMd, setMatchday],
  );

  const activeFrame = race.frames[activeMd - 1] ?? race.frames[race.frames.length - 1] ?? null;

  const { visibleEntries, pinnedManagedEntry, managedEntry, nextOpponentEntry, relegationEntries } =
    useMemo(() => {
      if (!activeFrame) {
        return {
          visibleEntries: [] as StandingsRaceClubEntry[],
          pinnedManagedEntry: null as StandingsRaceClubEntry | null,
          managedEntry: null as StandingsRaceClubEntry | null,
          nextOpponentEntry: null as StandingsRaceClubEntry | null,
          relegationEntries: [] as StandingsRaceClubEntry[],
        };
      }

      const entries = activeFrame.entries;
      const managed = entries.find((e) => e.isManagedClub) ?? null;
      const opponent = entries.find((e) => e.isNextOpponent) ?? null;
      const relegated = entries.filter((e) => e.zone === 'relegation');

      if (entries.length <= VISIBLE_SLICE_LIMIT) {
        return {
          visibleEntries: [...entries],
          pinnedManagedEntry: null,
          managedEntry: managed,
          nextOpponentEntry: opponent,
          relegationEntries: relegated,
        };
      }

      let slice: StandingsRaceClubEntry[];
      if (focusMode === 'club' && managed) {
        const managedIdx = managed.rank - 1;
        const start = Math.max(0, Math.min(entries.length - VISIBLE_SLICE_LIMIT, managedIdx - 4));
        slice = entries.slice(start, start + VISIBLE_SLICE_LIMIT);
      } else {
        slice = entries.slice(0, VISIBLE_SLICE_LIMIT);
      }

      const managedInSlice = managed ? slice.some((e) => e.clubUid === managed.clubUid) : true;

      return {
        visibleEntries: slice,
        pinnedManagedEntry: managed && !managedInSlice ? managed : null,
        managedEntry: managed,
        nextOpponentEntry: opponent,
        relegationEntries: relegated,
      };
    }, [activeFrame, focusMode]);

  const cutlineByAfterRank = useMemo(() => {
    const map = new Map<number, StandingsRaceZoneCutline>();
    for (const c of race.cutlines) {
      map.set(c.afterRank, c);
    }
    return map;
  }, [race.cutlines]);

  if (!activeFrame) {
    return null;
  }

  const leaderPoints = Math.max(1, activeFrame.leaderPoints);
  const maxMdLabel = String(maxCompletedMd).padStart(2, '0');
  const barTransitionClass = prefersReducedMotion
    ? 'transition-none'
    : 'transition-all duration-300';

  const renderClubRow = (club: StandingsRaceClubEntry, isPinned = false) => {
    const widthPct =
      club.points <= 0
        ? 0
        : Math.max(8, Math.min(100, Math.round((club.points / leaderPoints) * 100)));
    const gdLabel = formatSignedNumber(club.goalDifference);
    const deltaLabel = formatSignedNumber(club.rankDelta5);

    const rowStyle = club.isManagedClub
      ? 'bg-emerald-500/10 border-l-2 border-emerald-500'
      : club.isNextOpponent
        ? 'bg-amber-500/10 border-l-2 border-amber-500'
        : 'hover:bg-slate-800/70 border-l-2 border-transparent';

    const barColor = club.isManagedClub
      ? 'bg-emerald-500'
      : club.isNextOpponent
        ? 'bg-amber-500'
        : 'bg-slate-600/80';

    const nameColor = club.isManagedClub
      ? 'text-emerald-300 font-semibold'
      : club.isNextOpponent
        ? 'text-amber-300 font-semibold'
        : 'text-slate-200';

    return (
      <div
        key={`${isPinned ? 'pinned-' : ''}${club.clubUid}`}
        data-testid={
          isPinned
            ? 'standings-race-pinned-managed-row'
            : club.isManagedClub
              ? 'standings-race-managed-row'
              : `standings-race-row-${club.rank}`
        }
        className={`flex items-center gap-3 px-3 py-2 rounded-lg ${rowStyle}`}
      >
        <span className="w-7 text-right font-mono tabular-nums text-xs text-slate-400 shrink-0">
          {String(club.rank).padStart(2, '0')}
        </span>
        <span className={`w-32 sm:w-44 truncate text-xs sm:text-sm shrink-0 ${nameColor}`}>
          {club.clubName}
        </span>
        <div className="flex-1 min-w-[60px] h-4 surface-recessed rounded-md overflow-hidden">
          <div
            data-testid={`standings-race-bar-${club.clubUid}`}
            className={`h-full rounded-md ${barColor} ${barTransitionClass}`}
            style={{ width: `${widthPct}%` }}
          />
        </div>
        <span className="w-24 sm:w-28 text-right font-mono tabular-nums text-xs text-slate-200 shrink-0">
          {club.points} pts <span className="text-slate-400">{gdLabel}</span>
        </span>
        <StatusBadge
          tone={getDeltaTone(club.rankDelta5)}
          size="xs"
          wrap={false}
          title="5-round rank change"
          ariaLabel={formatRankDeltaAriaLabel(club.rankDelta5)}
          className="w-10 justify-center font-mono tabular-nums shrink-0"
        >
          {deltaLabel}
        </StatusBadge>
      </div>
    );
  };

  const relegationCutline = race.cutlines.find((c) => c.zone === 'relegation');

  return (
    <div data-testid="standings-race-replay" onKeyDown={handleKeyDown} className="space-y-3">
      {/* Top Row: Matchday Heading + Season Charts Mode Switch */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          data-testid="standings-race-heading"
          aria-live={isPlaying ? 'off' : 'polite'}
          aria-atomic="true"
          className="heading-card text-slate-200 font-mono tabular-nums"
        >
          {competitionName} · Matchday {activeFrame.matchday} of {race.totalMatchdays}
        </div>
        <div
          data-testid="standings-race-playback-status"
          role="status"
          aria-live="polite"
          aria-atomic="true"
          className="sr-only"
        >
          {playbackStatus}
        </div>
        {onSelectChartMode && (
          <div
            role="group"
            aria-label="Season trajectory chart mode"
            className="inline-flex flex-wrap max-w-full rounded-lg border border-slate-700 bg-slate-900/70 p-1 gap-1"
          >
            <button
              type="button"
              aria-pressed={false}
              onClick={() => onSelectChartMode('points')}
              className="min-h-[44px] desktop-shell:min-h-[36px] px-3 py-1 rounded-md border border-transparent text-xs font-medium text-slate-400 hover:text-white transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
            >
              Points Race
            </button>
            <button
              type="button"
              aria-pressed={false}
              onClick={() => onSelectChartMode('position')}
              className="min-h-[44px] desktop-shell:min-h-[36px] px-3 py-1 rounded-md border border-transparent text-xs font-medium text-slate-400 hover:text-white transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
            >
              Matchday Position
            </button>
            <button
              type="button"
              aria-pressed={false}
              onClick={() => onSelectChartMode('elo')}
              className="min-h-[44px] desktop-shell:min-h-[36px] px-3 py-1 rounded-md border border-transparent text-xs font-medium text-slate-400 hover:text-white transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
            >
              Elo Power Rating
            </button>
            <button
              type="button"
              aria-pressed={true}
              className="min-h-[44px] desktop-shell:min-h-[36px] px-3 py-1 rounded-md border border-emerald-500/40 bg-emerald-500/15 text-xs font-semibold text-emerald-300 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
            >
              Standings Race
            </button>
          </div>
        )}
      </div>

      {/* Main Replay Card */}
      <div data-surface="elevated" className="surface-elevated border rounded-xl overflow-hidden">
        {/* Playback Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 bg-slate-900/50 border-b border-slate-800">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleTogglePlay}
              className={`min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center gap-2 px-3 py-1 rounded-lg border text-xs font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                isPlaying
                  ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25'
                  : 'border-slate-700 bg-slate-800/70 text-slate-100 hover:border-emerald-500/50 hover:text-emerald-300'
              }`}
            >
              {isPlaying ? (
                <Pause aria-hidden="true" className="w-4 h-4" />
              ) : (
                <Play aria-hidden="true" className="w-4 h-4" />
              )}
              <span>{isPlaying ? 'Pause' : 'Play'}</span>
            </button>
            <button
              type="button"
              aria-label="Previous matchday"
              aria-disabled={activeMd <= 1}
              onClick={handlePrev}
              className="min-h-[44px] min-w-[44px] desktop-shell:min-h-[36px] desktop-shell:min-w-[36px] inline-flex items-center justify-center rounded-lg bg-slate-800/70 border border-slate-700 text-slate-300 hover:text-white aria-disabled:opacity-40 aria-disabled:cursor-not-allowed transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
            >
              <SkipBack aria-hidden="true" className="w-4 h-4" />
            </button>
            <button
              type="button"
              aria-label="Next matchday"
              aria-disabled={activeMd >= maxCompletedMd}
              onClick={handleNext}
              className="min-h-[44px] min-w-[44px] desktop-shell:min-h-[36px] desktop-shell:min-w-[36px] inline-flex items-center justify-center rounded-lg bg-slate-800/70 border border-slate-700 text-slate-300 hover:text-white aria-disabled:opacity-40 aria-disabled:cursor-not-allowed transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
            >
              <SkipForward aria-hidden="true" className="w-4 h-4" />
            </button>
          </div>

          {/* Matchday Scrubber Slider */}
          <div className="flex items-center gap-3 flex-1 min-w-[180px] max-w-md">
            <span className="font-mono tabular-nums text-xs text-slate-400 shrink-0">MD 01</span>
            <input
              type="range"
              aria-label="Matchday scrubber"
              aria-valuetext={`Matchday ${activeFrame.matchday} of ${maxCompletedMd}`}
              min={1}
              max={maxCompletedMd}
              value={activeMd}
              onChange={handleSliderChange}
              className="w-full fm-range-slider role-weight-slider cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 rounded-md"
            />
            <span className="font-mono tabular-nums text-xs text-slate-400 shrink-0">
              MD {maxMdLabel}
            </span>
          </div>

          {/* Speed & Focus Toggles */}
          <div className="flex flex-wrap items-center gap-2">
            <div
              role="group"
              aria-label="Playback speed"
              className="inline-flex items-center rounded-lg border border-slate-700 bg-slate-900/70 p-1 gap-1"
            >
              <button
                type="button"
                aria-pressed={speed === 1}
                onClick={() => setSpeed(1)}
                className={`min-h-[44px] desktop-shell:min-h-[36px] px-2 rounded-md border font-mono tabular-nums text-xs transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                  speed === 1
                    ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300 font-semibold'
                    : 'border-transparent text-slate-400 hover:text-white'
                }`}
              >
                1x
              </button>
              <button
                type="button"
                aria-pressed={speed === 2}
                onClick={() => setSpeed(2)}
                className={`min-h-[44px] desktop-shell:min-h-[36px] px-2 rounded-md border font-mono tabular-nums text-xs transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                  speed === 2
                    ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300 font-semibold'
                    : 'border-transparent text-slate-400 hover:text-white'
                }`}
              >
                2x
              </button>
            </div>

            <div
              role="group"
              aria-label="Standings race focus"
              className="inline-flex items-center rounded-lg border border-slate-700 bg-slate-900/70 p-1 gap-1"
            >
              <button
                type="button"
                aria-pressed={focusMode === 'club'}
                onClick={() => setFocusMode('club')}
                className={`min-h-[44px] desktop-shell:min-h-[36px] px-3 rounded-md text-xs font-medium transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                  focusMode === 'club'
                    ? 'bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 font-semibold'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                Follow Our Club
              </button>
              <button
                type="button"
                aria-pressed={focusMode === 'top10'}
                onClick={() => setFocusMode('top10')}
                className={`min-h-[44px] desktop-shell:min-h-[36px] px-3 rounded-md text-xs font-medium transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                  focusMode === 'top10'
                    ? 'bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 font-semibold'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                Top 10
              </button>
            </div>
          </div>
        </div>

        {/* Horizontal Club Bar Race List */}
        <div data-testid="standings-race-bars" className="px-4 py-3 space-y-2">
          {visibleEntries.map((club, index) => {
            const nextClub = visibleEntries[index + 1];
            const cutline = nextClub ? cutlineByAfterRank.get(club.rank) : undefined;
            const cutlineStyle = cutline ? getCutlineStyles(cutline.zone) : null;

            return (
              <React.Fragment key={club.clubUid}>
                {renderClubRow(club)}
                {cutline && cutlineStyle && (
                  <div
                    data-testid={`standings-race-cutline-${cutline.zone}`}
                    className="flex items-center gap-3 px-3 py-1"
                  >
                    <div className={`flex-1 border-t border-dashed ${cutlineStyle.lineClass}`} />
                    <span className={`text-xs font-medium ${cutlineStyle.textClass}`}>
                      {cutline.label}
                    </span>
                    <div className={`w-8 border-t border-dashed ${cutlineStyle.lineClass}`} />
                  </div>
                )}
              </React.Fragment>
            );
          })}

          {/* Pinned Managed Club Row when outside visible slice */}
          {pinnedManagedEntry && (
            <>
              <div
                data-testid="standings-race-pinned-divider"
                className="flex items-center gap-3 px-3 py-1"
              >
                <div className="flex-1 border-t border-dashed border-slate-700" />
                <span className="text-xs text-slate-400">Your Club</span>
                <div className="flex-1 border-t border-dashed border-slate-700" />
              </div>
              {renderClubRow(pinnedManagedEntry, true)}
            </>
          )}
        </div>

        {/* Footer Summary Strip */}
        <div className="px-4 py-3 border-t border-slate-800 bg-slate-900/50 flex flex-wrap items-center justify-between gap-3 text-xs">
          {relegationEntries.length > 0 ? (
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge tone="critical" size="sm" wrap={false}>
                {relegationCutline?.label ?? 'Relegation'}
              </StatusBadge>
              <span className="text-slate-400 font-mono tabular-nums">
                {relegationEntries
                  .map((e) => `${formatOrdinal(e.rank)} ${e.clubName} (${e.points} pts)`)
                  .join(' · ')}
              </span>
            </div>
          ) : (
            <span className="text-slate-400">
              5-round rank delta shown at right · Use arrow keys or slider to step rounds
            </span>
          )}

          <div className="flex flex-wrap items-center gap-3 font-mono tabular-nums">
            {managedEntry && (
              <span className="text-emerald-400">
                Managed: {managedEntry.clubName} ({formatOrdinal(managedEntry.rank)} ·{' '}
                {managedEntry.points} pts)
              </span>
            )}
            {nextOpponentEntry && (
              <span className="text-amber-400">
                Next: {nextOpponentEntry.clubName} ({formatOrdinal(nextOpponentEntry.rank)})
              </span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
