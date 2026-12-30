/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Single-player Season Recap spotlight view (R884) with Active Squad / Loaned Out
 * scope switching, player picker, Previous/Next + arrow-key stepping, and
 * client-side HTML5 canvas PNG season card export.
 */

import React, { useCallback, useRef, useState } from 'react';
import {
  Award,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  ImageDown,
  PlaneTakeoff,
  ShieldCheck,
  Star,
  TrendingUp,
  Users,
} from 'lucide-react';
import type { PlayerRecord } from '../types/fm27';
import type { BestXiLineup } from '../utils/bestXiPitch';
import { formatAge } from '../utils/displayValue';
import { feedback } from '../utils/feedbackBus';
import {
  MISSING_VALUE,
  formatDisplayDate,
  formatPlayedMinutes,
  formatStarRating,
} from '../utils/formatting';
import { captureEvent, reportWorkflowFailure } from '../utils/telemetry';
import { useInlineFocusHandoff } from '../hooks/useInlineFocusHandoff';
import type {
  GradedLoanedOutPlayer,
  GradedSquadPlayer,
  SeasonAwardCard,
  SeasonGradeLetter,
} from '../utils/seasonRecapAwards';
import type { SeasonSpotlightScope } from '../utils/seasonPlayerCardExport';
import { getStatusTextClass, type SemanticTone } from '../design/statusTokens';
import { ToggleButton } from './ToggleButton';
import { FilterResultsStatus } from './ui/FilterResultsStatus';
import { PartialSaveNotice } from './ui/PartialSaveNotice';
import { PrimaryButton } from './ui/PrimaryButton';
import { SectionHeading } from './ui/SectionHeading';
import { StatusBadge } from './ui/StatusBadge';

export interface SeasonPlayerSpotlightPanelProps {
  clubName: string;
  saveDate: string;
  scope: SeasonSpotlightScope;
  onScopeChange: (scope: SeasonSpotlightScope) => void;
  squadPlayers: ReadonlyArray<GradedSquadPlayer>;
  totalSquadCount: number;
  loanedOutPlayers: ReadonlyArray<GradedLoanedOutPlayer>;
  selectedSquadId: string | null;
  selectedLoaneeUid: number | null;
  onSelectSquadId: (id: string) => void;
  onSelectLoaneeUid: (uid: number) => void;
  awards: ReadonlyArray<SeasonAwardCard>;
  bestXiLineup: BestXiLineup | null;
  hasActiveSquadFilters: boolean;
  onResetSquadFilters: () => void;
  statsPending?: boolean;
  isDemoMode?: boolean;
  onRequestFullSync?: () => void;
  resolveFullProfile?: (player: GradedSquadPlayer) => PlayerRecord | null;
  onOpenFullProfile?: (player: PlayerRecord) => void;
}

function getGradeBadgeTone(grade: SeasonGradeLetter): SemanticTone {
  if (grade === 'S' || grade === 'A') return 'positive';
  if (grade === 'B') return 'info';
  if (grade === 'C') return 'warning';
  return 'critical';
}

function getScoreBarColor(grade: SeasonGradeLetter): string {
  if (grade === 'S' || grade === 'A') return 'bg-emerald-400';
  if (grade === 'B') return 'bg-sky-400';
  if (grade === 'C') return 'bg-amber-400';
  return 'bg-rose-400';
}

function getRatingTextClass(rating: number | null): string {
  if (rating === null) return 'text-slate-400';
  if (rating >= 7.15) return 'text-emerald-300';
  if (rating >= 6.85) return 'text-slate-100';
  return 'text-slate-400';
}

function isPlayerInBestXi(player: GradedSquadPlayer, lineup: BestXiLineup | null): boolean {
  if (!lineup) return false;
  return lineup.slots.some(
    (slot) =>
      (typeof player.uid === 'number' && player.uid > 0 && slot.uid === player.uid) ||
      slot.name === player.name,
  );
}

function renderStarIcons(abilityStars: number): React.ReactNode {
  const filledCount = Math.max(0, Math.min(5, Math.round(abilityStars)));
  return (
    <div className="flex items-center gap-1 text-amber-400" aria-hidden="true">
      {[1, 2, 3, 4, 5].map((index) => (
        <Star
          key={index}
          className={`w-4 h-4 ${
            index <= filledCount ? 'fill-amber-400 text-amber-400' : 'text-slate-400'
          }`}
        />
      ))}
    </div>
  );
}

export const SeasonPlayerSpotlightPanel: React.FC<SeasonPlayerSpotlightPanelProps> = ({
  clubName,
  saveDate,
  scope,
  onScopeChange,
  squadPlayers,
  totalSquadCount,
  loanedOutPlayers,
  selectedSquadId,
  selectedLoaneeUid,
  onSelectSquadId,
  onSelectLoaneeUid,
  awards,
  bestXiLineup,
  hasActiveSquadFilters,
  onResetSquadFilters,
  statsPending = false,
  isDemoMode = false,
  onRequestFullSync,
  resolveFullProfile,
  onOpenFullProfile,
}) => {
  const focusHandoff = useInlineFocusHandoff();
  const [exportingPng, setExportingPng] = useState(false);
  const exportInFlightRef = useRef(false);

  const isSquadScope = scope === 'squad';
  const activeCount = isSquadScope ? squadPlayers.length : loanedOutPlayers.length;

  const activeSquadIndex = isSquadScope
    ? Math.max(
        0,
        squadPlayers.findIndex((p) => p.id === selectedSquadId),
      )
    : -1;
  const activeLoaneeIndex = !isSquadScope
    ? Math.max(
        0,
        loanedOutPlayers.findIndex((p) => p.uid === selectedLoaneeUid),
      )
    : -1;

  const currentIndex = isSquadScope ? activeSquadIndex : activeLoaneeIndex;
  const activeSquadPlayer: GradedSquadPlayer | null =
    isSquadScope && squadPlayers.length > 0
      ? (squadPlayers[currentIndex] ?? squadPlayers[0])
      : null;
  const activeLoaneePlayer: GradedLoanedOutPlayer | null =
    !isSquadScope && loanedOutPlayers.length > 0
      ? (loanedOutPlayers[currentIndex] ?? loanedOutPlayers[0])
      : null;
  const activePlayer = activeSquadPlayer ?? activeLoaneePlayer;

  const canStepPrev = activeCount > 1 && currentIndex > 0;
  const canStepNext = activeCount > 1 && currentIndex < activeCount - 1;

  const handleScopeSelect = useCallback(
    (nextScope: SeasonSpotlightScope, inputMethod: 'toggle' | 'empty_state') => {
      if (nextScope === scope) return;
      if (inputMethod === 'empty_state') {
        focusHandoff.requestFocus([
          'player-picker',
          nextScope === 'squad' ? 'scope:squad' : 'scope:loaned_out',
        ]);
      }
      captureEvent('season_recap_spotlight_interacted', {
        action: 'scope_changed',
        scope: nextScope,
        input_method: inputMethod,
      });
      onScopeChange(nextScope);
    },
    [focusHandoff, onScopeChange, scope],
  );

  const handleResetSquadFiltersClick = useCallback(() => {
    focusHandoff.requestFocus(['player-picker', 'scope:squad', 'scope:loaned_out']);
    onResetSquadFilters();
  }, [focusHandoff, onResetSquadFilters]);

  const stepBy = useCallback(
    (delta: -1 | 1, inputMethod: 'button' | 'keyboard') => {
      if (isSquadScope) {
        if (squadPlayers.length <= 1) return;
        const nextIdx = Math.max(0, Math.min(squadPlayers.length - 1, currentIndex + delta));
        if (nextIdx !== currentIndex && squadPlayers[nextIdx]) {
          if (nextIdx === 0) {
            focusHandoff.requestFocus(['step-next', 'player-picker', 'scope:squad']);
          } else if (nextIdx === squadPlayers.length - 1) {
            focusHandoff.requestFocus(['step-prev', 'player-picker', 'scope:squad']);
          }
          captureEvent('season_recap_spotlight_interacted', {
            action: 'player_stepped',
            scope,
            input_method: inputMethod,
          });
          onSelectSquadId(squadPlayers[nextIdx].id);
        }
        return;
      }
      if (loanedOutPlayers.length <= 1) return;
      const nextIdx = Math.max(0, Math.min(loanedOutPlayers.length - 1, currentIndex + delta));
      if (nextIdx !== currentIndex && loanedOutPlayers[nextIdx]) {
        if (nextIdx === 0) {
          focusHandoff.requestFocus(['step-next', 'player-picker', 'scope:loaned_out']);
        } else if (nextIdx === loanedOutPlayers.length - 1) {
          focusHandoff.requestFocus(['step-prev', 'player-picker', 'scope:loaned_out']);
        }
        captureEvent('season_recap_spotlight_interacted', {
          action: 'player_stepped',
          scope,
          input_method: inputMethod,
        });
        onSelectLoaneeUid(loanedOutPlayers[nextIdx].uid);
      }
    },
    [
      currentIndex,
      focusHandoff,
      isSquadScope,
      loanedOutPlayers,
      onSelectLoaneeUid,
      onSelectSquadId,
      scope,
      squadPlayers,
    ],
  );

  const handlePanelKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'SELECT' ||
          target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (event.key === 'ArrowLeft' && canStepPrev) {
        event.preventDefault();
        stepBy(-1, 'keyboard');
      } else if (event.key === 'ArrowRight' && canStepNext) {
        event.preventDefault();
        stepBy(1, 'keyboard');
      }
    },
    [canStepNext, canStepPrev, stepBy],
  );

  const earnedAwards = activeSquadPlayer
    ? awards.filter((a) => a.playerId !== null && a.playerId === activeSquadPlayer.id)
    : [];
  const inBestXi = activeSquadPlayer ? isPlayerInBestXi(activeSquadPlayer, bestXiLineup) : false;
  const matchedFullProfile =
    activeSquadPlayer && resolveFullProfile ? resolveFullProfile(activeSquadPlayer) : null;

  const handleExportPng = async () => {
    if (!activePlayer || exportInFlightRef.current) return;
    exportInFlightRef.current = true;
    setExportingPng(true);
    try {
      const { buildSeasonPlayerCardModel, exportSeasonPlayerCardPng } =
        await import('../utils/seasonPlayerCardExport');
      const model = buildSeasonPlayerCardModel({
        clubName,
        saveDate,
        scope,
        player: activePlayer,
        awards: earnedAwards,
        bestXiFormation: inBestXi && bestXiLineup ? bestXiLineup.formation : null,
        isDemoMode,
      });
      if (exportSeasonPlayerCardPng(model)) {
        captureEvent('report_exported', { report_kind: 'season_recap', format: 'png' });
        feedback.success(`Saved ${activePlayer.name} season card PNG.`);
      } else {
        reportWorkflowFailure({
          scope: 'season_recap.player_spotlight_export',
          stage: 'render',
          message: 'Season Recap player spotlight PNG export failed',
          context: { operation: 'season_recap_player_spotlight', fileType: 'png' },
          event: {
            name: 'report_export_failed',
            properties: { report_kind: 'season_recap', format: 'png', stage: 'render' },
          },
        });
        feedback.error('Could not render the Season Recap PNG card in this browser.');
      }
    } catch (error) {
      reportWorkflowFailure({
        scope: 'season_recap.player_spotlight_export',
        stage: 'load_export_module',
        message: 'Season Recap player spotlight PNG export failed',
        error,
        context: { operation: 'season_recap_player_spotlight', fileType: 'png' },
        event: {
          name: 'report_export_failed',
          properties: { report_kind: 'season_recap', format: 'png', stage: 'prepare' },
        },
      });
      feedback.error('Could not render the Season Recap PNG card in this browser.');
    } finally {
      exportInFlightRef.current = false;
      setExportingPng(false);
    }
  };

  const spotlightStatusMessage =
    activeCount === 0 || !activePlayer
      ? `No ${isSquadScope ? 'active squad' : 'loaned out'} players in spotlight.`
      : `Player ${currentIndex + 1} of ${activeCount}: ${activePlayer.name}, ${activePlayer.position}.`;
  const spotlightStatusKey = `${scope}|${currentIndex}|${activeCount}|${activeSquadPlayer?.id ?? activeLoaneePlayer?.uid ?? 'none'}`;

  return (
    <div
      data-testid="season-recap-player-spotlight"
      onKeyDown={handlePanelKeyDown}
      className="space-y-4"
    >
      <FilterResultsStatus
        message={spotlightStatusMessage}
        changeKey={spotlightStatusKey}
        testId="season-recap-spotlight-status"
      />
      {/* Single-Row Stepper Bar */}
      <div className="rounded-xl border border-slate-800 bg-slate-900/50 px-3 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3 min-w-0 max-w-full">
          <div
            role="group"
            aria-label="Spotlight player scope"
            className="inline-flex flex-wrap max-w-full items-center gap-1 rounded-lg border border-slate-800 bg-slate-900 p-1"
          >
            <ToggleButton
              ref={focusHandoff.registerTarget('scope:squad')}
              pressed={isSquadScope}
              onClick={() => handleScopeSelect('squad', 'toggle')}
              className={`min-h-[44px] desktop-shell:min-h-[36px] max-w-full px-3 py-1 rounded-md font-mono type-meta transition cursor-pointer ${
                isSquadScope
                  ? 'bg-sky-500/15 text-sky-300 font-semibold'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              Active Squad ({squadPlayers.length})
            </ToggleButton>
            <ToggleButton
              ref={focusHandoff.registerTarget('scope:loaned_out')}
              pressed={!isSquadScope}
              onClick={() => handleScopeSelect('loaned_out', 'toggle')}
              className={`min-h-[44px] desktop-shell:min-h-[36px] max-w-full px-3 py-1 rounded-md font-mono type-meta transition cursor-pointer ${
                !isSquadScope
                  ? 'bg-sky-500/15 text-sky-300 font-semibold'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              Loaned Out ({loanedOutPlayers.length})
            </ToggleButton>
          </div>

          {activeCount > 0 && (
            <div className="min-w-0 flex-1 sm:flex-initial sm:min-w-[260px]">
              <label className="sr-only" htmlFor="season-recap-spotlight-picker">
                Select player in spotlight
              </label>
              <select
                ref={focusHandoff.registerTarget('player-picker')}
                id="season-recap-spotlight-picker"
                value={
                  isSquadScope
                    ? (activeSquadPlayer?.id ?? '')
                    : String(activeLoaneePlayer?.uid ?? '')
                }
                onChange={(e) => {
                  if (isSquadScope) {
                    captureEvent('season_recap_spotlight_interacted', {
                      action: 'player_picked',
                      scope,
                      input_method: 'select',
                    });
                    onSelectSquadId(e.target.value);
                  } else {
                    const nextUid = Number(e.target.value);
                    if (Number.isFinite(nextUid)) {
                      captureEvent('season_recap_spotlight_interacted', {
                        action: 'player_picked',
                        scope,
                        input_method: 'select',
                      });
                      onSelectLoaneeUid(nextUid);
                    }
                  }
                }}
                className="w-full min-h-[44px] desktop-shell:min-h-[36px] rounded-lg border border-slate-700 bg-slate-900 px-3 py-1 text-xs font-medium text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
              >
                {isSquadScope
                  ? squadPlayers.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.position} · Grade {p.grade})
                      </option>
                    ))
                  : loanedOutPlayers.map((l) => (
                      <option key={l.uid} value={String(l.uid)}>
                        {l.name} ({l.position} · Grade {l.grade})
                      </option>
                    ))}
              </select>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3 min-w-0 max-w-full sm:ml-auto">
          {activeCount > 0 && (
            <span
              data-testid="season-recap-spotlight-counter"
              className="font-mono type-meta text-slate-400 tabular-nums whitespace-nowrap"
            >
              {currentIndex + 1} of {activeCount}
            </span>
          )}
          <div className="flex flex-wrap items-center gap-2 max-w-full">
            <button
              ref={focusHandoff.registerTarget('step-prev')}
              type="button"
              onClick={() => stepBy(-1, 'button')}
              disabled={!canStepPrev}
              className="min-h-[44px] desktop-shell:min-h-[36px] px-3 py-1 rounded-lg border border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed text-xs font-semibold inline-flex items-center gap-1 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
            >
              <ChevronLeft className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Previous</span>
            </button>
            <button
              ref={focusHandoff.registerTarget('step-next')}
              type="button"
              onClick={() => stepBy(1, 'button')}
              disabled={!canStepNext}
              className="min-h-[44px] desktop-shell:min-h-[36px] px-3 py-1 rounded-lg border border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed text-xs font-semibold inline-flex items-center gap-1 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
            >
              <span>Next</span>
              <ChevronRight className="w-4 h-4 shrink-0" aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>

      {/* Inline Squad Grades Filter Notice */}
      {isSquadScope &&
        hasActiveSquadFilters &&
        squadPlayers.length < totalSquadCount &&
        activePlayer && (
          <div
            data-testid="season-recap-spotlight-filter-notice"
            className="rounded-xl border border-sky-500/35 bg-sky-500/10 px-3 py-2 flex flex-wrap items-center justify-between gap-2"
          >
            <span className="text-xs text-sky-100">
              Filtered by Squad Grades: showing {squadPlayers.length} of {totalSquadCount} players.
            </span>
            <button
              type="button"
              onClick={handleResetSquadFiltersClick}
              className="min-h-[44px] desktop-shell:min-h-[36px] px-3 py-1 rounded-lg border border-sky-500/40 bg-slate-900 text-xs font-semibold text-sky-300 hover:bg-slate-800 cursor-pointer transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
            >
              Reset squad filters
            </button>
          </div>
        )}

      {/* Empty or Fast Sync Pending States */}
      {!activePlayer ? (
        statsPending && (isSquadScope ? totalSquadCount === 0 : loanedOutPlayers.length === 0) ? (
          <PartialSaveNotice
            variant="inline"
            tone="amber"
            testId="season-recap-spotlight-fast-sync-notice"
            title="Player spotlight stats pending (Fast Sync)"
            description="Fast Sync skips appearances, minutes, and match ratings. Run a Full Sync to review individual player season spotlights and export PNG cards."
            onAction={onRequestFullSync}
            telemetryEventName="full_sync_cta_clicked"
            telemetrySource="season_recap"
          />
        ) : (
          <div
            data-testid="season-recap-spotlight-empty"
            className="rounded-xl border border-slate-800 bg-slate-900/50 p-6 text-center space-y-3"
          >
            {isSquadScope ? (
              <Users className="w-5 h-5 mx-auto text-slate-400" aria-hidden="true" />
            ) : (
              <PlaneTakeoff className="w-5 h-5 mx-auto text-slate-400" aria-hidden="true" />
            )}
            <p className="heading-card text-slate-100">
              {isSquadScope
                ? hasActiveSquadFilters && totalSquadCount > 0
                  ? 'No squad players match your active Squad Grades filters.'
                  : 'No graded active squad players available yet.'
                : 'No graded loaned-out players recorded in this save.'}
            </p>
            <p className="type-body text-slate-400">
              {isSquadScope
                ? hasActiveSquadFilters && totalSquadCount > 0
                  ? 'Reset the Squad Grades grade or position filters to step through the full squad.'
                  : 'Play competitive matches or run a Full Sync to populate individual player season summaries.'
                : 'Switch back to Active Squad to review first-team player season spotlights.'}
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2">
              {isSquadScope && hasActiveSquadFilters && totalSquadCount > 0 && (
                <button
                  type="button"
                  onClick={handleResetSquadFiltersClick}
                  className="min-h-[44px] desktop-shell:min-h-[36px] px-3 py-2 rounded-lg border border-slate-700 bg-slate-900 text-xs font-semibold text-slate-100 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                >
                  Reset squad filters
                </button>
              )}
              {isSquadScope && loanedOutPlayers.length > 0 && (
                <button
                  type="button"
                  onClick={() => handleScopeSelect('loaned_out', 'empty_state')}
                  className="min-h-[44px] desktop-shell:min-h-[36px] px-3 py-2 rounded-lg border border-sky-500/40 bg-sky-500/10 text-xs font-semibold text-sky-300 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                >
                  View Loaned Out ({loanedOutPlayers.length})
                </button>
              )}
              {!isSquadScope && squadPlayers.length > 0 && (
                <button
                  type="button"
                  onClick={() => handleScopeSelect('squad', 'empty_state')}
                  className="min-h-[44px] desktop-shell:min-h-[36px] px-3 py-2 rounded-lg border border-sky-500/40 bg-sky-500/10 text-xs font-semibold text-sky-300 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                >
                  View Active Squad ({squadPlayers.length})
                </button>
              )}
            </div>
          </div>
        )
      ) : (
        /* Two-Column Editorial Single-Player Season Dossier Card */
        <div
          role="region"
          aria-label="Player season dossier"
          className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 lg:p-6"
        >
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
            {/* Left Column: Identity, Visible Stars, Grade, Loan Info, Awards & Best XI */}
            <div className="lg:col-span-5 flex flex-col justify-between gap-6 lg:border-r lg:border-slate-800 lg:pr-6">
              <div className="space-y-4">
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusBadge tone="info" size="xs" className="font-mono">
                      {activePlayer.position}
                    </StatusBadge>
                    <span className="font-mono type-label uppercase text-slate-400">
                      AGE <span className="text-slate-100">{formatAge(activePlayer.age)}</span>
                    </span>
                    {activeSquadPlayer?.onLoan && (
                      <StatusBadge tone="info" size="xs">
                        Loan In
                      </StatusBadge>
                    )}
                    {activeLoaneePlayer && (
                      <StatusBadge tone="neutral" size="xs">
                        Loaned Out
                      </StatusBadge>
                    )}
                  </div>
                  <SectionHeading
                    level={3}
                    scale="section"
                    className="text-white tracking-tight break-words"
                  >
                    {activePlayer.name}
                  </SectionHeading>
                </div>

                {/* Visible Star Rating (Zero Raw CA/PA) */}
                <div
                  role="group"
                  aria-label={`Ability ${formatStarRating(activePlayer.abilityStars)}, potential ${formatStarRating(activePlayer.potentialStars)}`}
                  className="inline-flex flex-wrap items-center gap-3 rounded-lg border border-slate-800 surface-recessed px-3 py-2"
                >
                  {renderStarIcons(activePlayer.abilityStars)}
                  <span className="font-mono type-meta font-semibold text-amber-300 tabular-nums">
                    {formatStarRating(activePlayer.abilityStars)} /{' '}
                    {formatStarRating(activePlayer.potentialStars)} Pot
                  </span>
                </div>

                {/* Season Grade Badge & 0-100 Performance Index Bar */}
                <div className="rounded-lg border border-slate-800 surface-recessed p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-3 min-w-0 max-w-full">
                      <StatusBadge
                        tone={getGradeBadgeTone(activePlayer.grade)}
                        size="sm"
                        data-testid="season-recap-spotlight-grade"
                        className="px-3 py-1 font-mono text-base font-bold"
                      >
                        Grade {activePlayer.grade}
                      </StatusBadge>
                      <span className="type-meta text-slate-400 min-w-0 break-words">
                        Season Performance Index
                      </span>
                    </div>
                    <span
                      className={`font-mono text-base font-bold ${getStatusTextClass(getGradeBadgeTone(activePlayer.grade))} tabular-nums`}
                    >
                      {activePlayer.score}/100
                    </span>
                  </div>
                  <div
                    className="w-full h-2 rounded-full bg-slate-800 overflow-hidden"
                    role="progressbar"
                    aria-label="Season performance score"
                    aria-valuenow={activePlayer.score}
                    aria-valuemin={0}
                    aria-valuemax={100}
                  >
                    <div
                      className={`h-full rounded-full ${getScoreBarColor(activePlayer.grade)}`}
                      style={{ width: `${Math.max(0, Math.min(100, activePlayer.score))}%` }}
                    />
                  </div>
                </div>

                {/* Loan Details for Loaned-Out Players */}
                {activeLoaneePlayer && (
                  <div
                    data-testid="season-recap-spotlight-loan-info"
                    className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 space-y-1"
                  >
                    <div className="flex items-center gap-2 font-mono type-label uppercase text-amber-300">
                      <PlaneTakeoff className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span>Loan Assignment</span>
                    </div>
                    <div className="heading-card text-slate-100">
                      {activeLoaneePlayer.loanClub ?? 'Loan Club'}
                    </div>
                    {activeLoaneePlayer.loanEnd && (
                      <div className="font-mono type-meta text-slate-300">
                        Loan ends {formatDisplayDate(activeLoaneePlayer.loanEnd)}
                      </div>
                    )}
                  </div>
                )}

                {/* Earned Club Awards & Best XI Badges */}
                {(earnedAwards.length > 0 || inBestXi) && (
                  <div className="space-y-2">
                    {earnedAwards.map((award) => (
                      <div
                        key={award.id}
                        className="flex items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-amber-300"
                      >
                        <Award className="w-4 h-4 shrink-0" aria-hidden="true" />
                        <span className="text-xs font-semibold">{award.title}</span>
                      </div>
                    ))}
                    {inBestXi && bestXiLineup && (
                      <div>
                        <StatusBadge
                          tone="info"
                          size="sm"
                          className="inline-flex items-center gap-2 px-3 py-1 font-mono"
                        >
                          <ShieldCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          <span>Best XI {bestXiLineup.formation}</span>
                        </StatusBadge>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* Right Column: Season Output Summary, Season Rationale & Actions */}
            <div className="lg:col-span-7 flex flex-col justify-between gap-6">
              <div className="space-y-4">
                <div className="space-y-3">
                  <SectionHeading level={4} scale="card" className="text-slate-300">
                    Season Output Summary
                  </SectionHeading>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                    <div className="rounded-lg border border-slate-800 surface-recessed p-3 flex flex-col gap-1">
                      <span className="type-label uppercase text-slate-400">Avg Rating</span>
                      <span
                        className={`type-kpi-value tabular-nums ${getRatingTextClass(activePlayer.rating)}`}
                      >
                        {activePlayer.rating !== null
                          ? activePlayer.rating.toFixed(2)
                          : MISSING_VALUE}
                      </span>
                    </div>
                    <div className="rounded-lg border border-slate-800 surface-recessed p-3 flex flex-col gap-1">
                      <span className="type-label uppercase text-slate-400">Apps</span>
                      <span className="type-kpi-value text-slate-100 tabular-nums">
                        {String(activePlayer.appearances ?? '').trim() || MISSING_VALUE}
                      </span>
                    </div>
                    <div className="rounded-lg border border-slate-800 surface-recessed p-3 flex flex-col gap-1">
                      <span className="type-label uppercase text-slate-400">Mins</span>
                      <span className="type-kpi-value text-slate-100 tabular-nums">
                        {formatPlayedMinutes(activePlayer.minutes)}
                      </span>
                    </div>
                    <div className="rounded-lg border border-slate-800 surface-recessed p-3 flex flex-col gap-1">
                      <span className="type-label uppercase text-slate-400">Goals</span>
                      <span className="type-kpi-value text-slate-100 tabular-nums">
                        {activePlayer.goals}
                      </span>
                    </div>
                    <div className="rounded-lg border border-slate-800 surface-recessed p-3 flex flex-col gap-1">
                      <span className="type-label uppercase text-slate-400">Assists</span>
                      <span className="type-kpi-value text-slate-100 tabular-nums">
                        {activePlayer.assists}
                      </span>
                    </div>
                    {activeSquadPlayer ? (
                      <div className="rounded-lg border border-slate-800 surface-recessed p-3 flex flex-col gap-1">
                        <span className="type-label uppercase text-slate-400">xG</span>
                        <span className="type-kpi-value text-sky-300 tabular-nums">
                          {Number.isFinite(activeSquadPlayer.xG)
                            ? activeSquadPlayer.xG.toFixed(2)
                            : MISSING_VALUE}
                        </span>
                      </div>
                    ) : (
                      <div className="rounded-lg border border-slate-800 surface-recessed p-3 flex flex-col gap-1">
                        <span className="type-label uppercase text-slate-400">Loan End</span>
                        <span className="type-kpi-value text-amber-300 tabular-nums">
                          {formatDisplayDate(activeLoaneePlayer?.loanEnd)}
                        </span>
                      </div>
                    )}
                  </div>
                </div>

                {/* Season Rationale Callout */}
                <div className="rounded-lg border border-slate-800 surface-recessed p-4 space-y-2">
                  <div className="flex items-center gap-2">
                    <TrendingUp className="w-4 h-4 text-sky-400 shrink-0" aria-hidden="true" />
                    <SectionHeading level={4} scale="card" className="text-slate-100">
                      Season Rationale
                    </SectionHeading>
                  </div>
                  <p className="type-body text-slate-300 leading-relaxed">
                    {activePlayer.rationale}
                  </p>
                </div>
              </div>

              {/* Bottom Action Bar */}
              <div className="flex flex-wrap items-center justify-end gap-3 pt-4 border-t border-slate-800">
                {activeSquadPlayer && matchedFullProfile && onOpenFullProfile && (
                  <button
                    type="button"
                    onClick={() => {
                      captureEvent('season_recap_spotlight_interacted', {
                        action: 'profile_opened',
                        scope,
                      });
                      onOpenFullProfile(matchedFullProfile);
                    }}
                    className="min-h-[44px] desktop-shell:min-h-[36px] px-4 py-2 rounded-lg border border-slate-700 bg-transparent text-slate-100 hover:bg-slate-800 text-xs font-semibold inline-flex items-center gap-2 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                  >
                    <ExternalLink className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>Open Full Profile</span>
                  </button>
                )}
                <PrimaryButton
                  variant="primary"
                  size="md"
                  onClick={() => void handleExportPng()}
                  disabled={exportingPng}
                  aria-busy={exportingPng}
                >
                  <ImageDown className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>{exportingPng ? 'Saving PNG…' : 'Save Season Card PNG'}</span>
                </PrimaryButton>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
