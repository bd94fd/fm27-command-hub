/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Sparkles, ChevronDown, ChevronUp, Pencil, Star, Trash2 } from 'lucide-react';
import { createRetryableLazy } from '../utils/lazyModuleCache';
import { DisclosureButton } from './DisclosureButton';
import { ToggleButton } from './ToggleButton';
import { StatusBadge } from './ui/StatusBadge';
import { LazyBoundary } from './LazyBoundary';
import { ActionButton, PrimaryButton } from './ui/PrimaryButton';
import { useWorkspaceSession } from '../context/WorkspaceSessionContext';
import { useInlineConfirm } from '../hooks/useInlineConfirm';
import { useInlineFocusHandoff } from '../hooks/useInlineFocusHandoff';
import type { MatchLogEntry } from '../types/fm27';
import type { PostMatchDebriefData } from './MatchLogArchive';
import {
  formatCompactMatchStatsSummary,
  formatMatchScoreBadgeLabel,
  getCupOutcomeNote,
  MANAGER_NOTE_MAX_LENGTH,
  normalizeManagerNote,
  normalizeMatchFormation,
} from '../utils/matchScopeHelpers';
import { MISSING_VALUE } from '../utils/formatting';
import { formatDisplayDate } from '../utils/dateFormat';
import { getStatusBadgeClass } from '../design/statusTokens';
import { captureEvent } from '../utils/telemetry';
import type {
  MatchLogManagerNoteLengthBucketValue,
  MatchLogManagerNoteSurfaceValue,
} from '../utils/telemetryCatalog';

function getManagerNoteLengthBucket(
  note: string | undefined,
): MatchLogManagerNoteLengthBucketValue {
  if (!note) return 'empty';
  if (note.length <= Math.floor(MANAGER_NOTE_MAX_LENGTH / 4)) return 'short';
  if (note.length <= Math.floor((MANAGER_NOTE_MAX_LENGTH * 2) / 3)) return 'medium';
  return 'long';
}

function emitManagerNoteUpdated(
  previousRaw: string | undefined,
  nextNormalized: string | undefined,
  surface: MatchLogManagerNoteSurfaceValue,
): void {
  const prevNormalized = normalizeManagerNote(previousRaw);
  if (prevNormalized === nextNormalized) return;
  captureEvent('match_log_manager_note_updated', {
    action: nextNormalized ? 'saved' : 'cleared',
    surface,
    had_existing_note: Boolean(prevNormalized),
    note_length_bucket: getManagerNoteLengthBucket(nextNormalized),
  });
}

const MatchLogDebriefPanel = createRetryableLazy(
  () =>
    import('./MatchLogDebriefPanel').then((m) => ({
      default: m.MatchLogDebriefPanel,
    })),
  'MatchLogCard:MatchLogDebriefPanel',
);

interface MatchLogCardProps {
  match: MatchLogEntry;
  seasonLabel: string;
  compBucket: 'league' | 'cup' | 'friendly';
  isDebriefOpen: boolean;
  onToggleDebrief: (matchId: string) => void;
  debrief: PostMatchDebriefData | null;
  hasAiDebrief: boolean;
  isLoadingAi: boolean;
  aiError?: string;
  onRequestAiDebrief: (match: MatchLogEntry) => void;
  onDismissAiError?: (matchId: string) => void;
  onUpdateMatch?: (updatedMatch: MatchLogEntry) => void;
  onDeleteMatch?: (matchId: string) => void;
  formationSuggestions?: string[];
  cardFocusRef?: React.Ref<HTMLButtonElement>;
}

const EMPTY_FORMATION_SUGGESTIONS: string[] = [];

interface MatchEditDraft {
  opponent: string;
  venue: 'H' | 'A';
  result: 'W' | 'D' | 'L';
  score: string;
  formation: string;
  xGFor: string;
  xGAgainst: string;
  possession: string;
  passCompletion: string;
  shotsFor: string;
  shotsAgainst: string;
  managerNote: string;
}

function createDraftFromMatch(m: MatchLogEntry): MatchEditDraft {
  return {
    opponent: m.opponent,
    venue: m.venue,
    result: m.result,
    score: m.score,
    formation: m.formation ?? '',
    xGFor: m.xGFor !== null ? String(m.xGFor) : '',
    xGAgainst: m.xGAgainst !== null ? String(m.xGAgainst) : '',
    possession: m.possession !== null ? String(m.possession) : '',
    passCompletion: m.passCompletion !== null ? String(m.passCompletion) : '',
    shotsFor: m.shotsFor && m.shotsFor !== '—' ? m.shotsFor : '',
    shotsAgainst: m.shotsAgainst && m.shotsAgainst !== '—' ? m.shotsAgainst : '',
    managerNote: m.managerNote ?? '',
  };
}

function isMatchDraftDirty(draft: MatchEditDraft, initial: MatchEditDraft): boolean {
  return (
    draft.opponent !== initial.opponent ||
    draft.venue !== initial.venue ||
    draft.result !== initial.result ||
    draft.score !== initial.score ||
    draft.formation !== initial.formation ||
    draft.xGFor !== initial.xGFor ||
    draft.xGAgainst !== initial.xGAgainst ||
    draft.possession !== initial.possession ||
    draft.passCompletion !== initial.passCompletion ||
    draft.shotsFor !== initial.shotsFor ||
    draft.shotsAgainst !== initial.shotsAgainst ||
    draft.managerNote !== initial.managerNote
  );
}

function parseOptionalNumber(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

/**
 * Complete-KPI Match Card for mobile & desktop Match Log Archive.
 * Surfaces Result/Score, xG Battle & delta, Shots, Possession, and Pass %
 * in a clean 2×2 mobile / 4-column desktop KPI block with 44px touch targets.
 */
const MatchLogCardInner: React.FC<MatchLogCardProps> = ({
  match: m,
  seasonLabel,
  compBucket,
  isDebriefOpen,
  onToggleDebrief,
  debrief,
  hasAiDebrief,
  isLoadingAi,
  aiError,
  onRequestAiDebrief,
  onDismissAiError,
  onUpdateMatch,
  onDeleteMatch,
  formationSuggestions = EMPTY_FORMATION_SUGGESTIONS,
  cardFocusRef,
}) => {
  const handleToggleDebriefClick = () => onToggleDebrief(m.id);
  const handleRequestAiDebriefClick = () => onRequestAiDebrief(m);
  const handleDismissAiErrorClick = () => onDismissAiError?.(m.id);
  const debriefPanelId = useId();
  const editPanelId = useId();
  const formationListId = useId();
  const { isDemoMode, sessionResetNonce } = useWorkspaceSession();
  const [isEditing, setIsEditing] = useState(false);
  const [draft, setDraft] = useState<MatchEditDraft>(() => createDraftFromMatch(m));
  const [isQuickEditingNote, setIsQuickEditingNote] = useState(false);
  const [quickNoteDraft, setQuickNoteDraft] = useState(m.managerNote ?? '');
  const [saveStatus, setSaveStatus] = useState<{ message: string; nonce: number }>({
    message: '',
    nonce: 0,
  });
  const quickNoteInputRef = useRef<HTMLInputElement | null>(null);

  const announceSaveStatus = (message: string) => {
    setSaveStatus((prev) => ({ message, nonce: prev.nonce + 1 }));
  };
  const { registerTarget: registerNoteFocusTarget, requestFocus: requestNoteFocus } =
    useInlineFocusHandoff();
  const editNoteButtonRef = useMemo(
    () => registerNoteFocusTarget('edit-note-btn'),
    [registerNoteFocusTarget],
  );
  const editDesktopButtonRef = useMemo(
    () => registerNoteFocusTarget('edit-btn-desktop'),
    [registerNoteFocusTarget],
  );
  const editMobileButtonRef = useMemo(
    () => registerNoteFocusTarget('edit-btn-mobile'),
    [registerNoteFocusTarget],
  );
  const lastEditTriggerKeyRef = useRef<'edit-btn-desktop' | 'edit-btn-mobile'>('edit-btn-desktop');
  const requestEditButtonFocus = () => {
    const primary = lastEditTriggerKeyRef.current;
    const secondary = primary === 'edit-btn-desktop' ? 'edit-btn-mobile' : 'edit-btn-desktop';
    requestNoteFocus([primary, secondary]);
  };
  const initialDraft = useMemo(() => createDraftFromMatch(m), [m]);
  const isDraftDirty = useMemo(() => isMatchDraftDirty(draft, initialDraft), [draft, initialDraft]);
  const discardConfirm = useInlineConfirm<boolean>({
    armedMessage:
      'You have unsaved match edits. Activate Discard Changes to close without saving, or press Escape or Keep Editing.',
    cancelledMessage: 'Discard cancelled. Keeping your match edits.',
    confirmedMessage: 'Unsaved match edits discarded.',
    focusConfirmOnArm: true,
    restoreFocusOnCancel: true,
    escapeEnabled: true,
  });
  const cancelDiscardConfirm = discardConfirm.cancel;
  const lastSessionKeyRef = useRef<string>(`${isDemoMode}::${sessionResetNonce}`);

  useEffect(() => {
    if (!isEditing) {
      setDraft(createDraftFromMatch(m));
    }
  }, [m, isEditing]);

  useEffect(() => {
    if (!isQuickEditingNote) {
      setQuickNoteDraft(m.managerNote ?? '');
    }
  }, [m.managerNote, isQuickEditingNote]);

  useEffect(() => {
    if ((!isEditing || !isDraftDirty) && discardConfirm.armed) {
      cancelDiscardConfirm({ restoreFocus: false, silent: true });
    }
  }, [isEditing, isDraftDirty, discardConfirm.armed, cancelDiscardConfirm]);

  useEffect(() => {
    const nextSessionKey = `${isDemoMode}::${sessionResetNonce}`;
    if (lastSessionKeyRef.current !== nextSessionKey) {
      lastSessionKeyRef.current = nextSessionKey;
      cancelDiscardConfirm({ restoreFocus: false, silent: true });
      setIsEditing(false);
      setDraft(createDraftFromMatch(m));
      setIsQuickEditingNote(false);
      setQuickNoteDraft(m.managerNote ?? '');
      setSaveStatus({ message: '', nonce: 0 });
    }
  }, [isDemoMode, sessionResetNonce, m, cancelDiscardConfirm]);

  const handleOpenEdit = (triggerKey: 'edit-btn-desktop' | 'edit-btn-mobile') => {
    lastEditTriggerKeyRef.current = triggerKey;
    if (isEditing) {
      if (isDraftDirty) {
        discardConfirm.arm(true);
        return;
      }
      discardConfirm.cancel({ restoreFocus: false, silent: true });
      setDraft(createDraftFromMatch(m));
      setIsEditing(false);
      return;
    }
    setDraft(createDraftFromMatch(m));
    setIsEditing(true);
  };

  const handleCancelEdit = () => {
    if (isEditing && isDraftDirty) {
      discardConfirm.arm(true);
      return;
    }
    discardConfirm.cancel({ restoreFocus: false, silent: true });
    requestEditButtonFocus();
    setDraft(createDraftFromMatch(m));
    setIsEditing(false);
  };

  const handleConfirmDiscard = () => {
    discardConfirm.complete('Unsaved match edits discarded.');
    requestEditButtonFocus();
    setDraft(createDraftFromMatch(m));
    setIsEditing(false);
  };

  const handleKeepEditing = () => {
    discardConfirm.cancel({ restoreFocus: true });
  };

  const handleSaveEdit = (event: React.SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!onUpdateMatch) return;
    const trimmedOpponent = draft.opponent.trim() || m.opponent;
    const trimmedScore = draft.score.trim() || m.score;
    const normalizedFormation = normalizeMatchFormation(draft.formation);
    const nextMatch: MatchLogEntry = {
      ...m,
      opponent: trimmedOpponent,
      venue: draft.venue,
      result: draft.result,
      score: trimmedScore,
      xGFor: parseOptionalNumber(draft.xGFor),
      xGAgainst: parseOptionalNumber(draft.xGAgainst),
      possession: parseOptionalNumber(draft.possession),
      passCompletion: parseOptionalNumber(draft.passCompletion),
      shotsFor: draft.shotsFor.trim() || MISSING_VALUE,
      shotsAgainst: draft.shotsAgainst.trim() || MISSING_VALUE,
    };
    if (normalizedFormation) {
      nextMatch.formation = normalizedFormation;
    } else {
      delete nextMatch.formation;
    }
    const normalizedNote = normalizeManagerNote(draft.managerNote);
    if (normalizedNote) {
      nextMatch.managerNote = normalizedNote;
    } else {
      delete nextMatch.managerNote;
    }
    const editedResultOrScore = nextMatch.result !== m.result || nextMatch.score !== m.score;
    const editedMetadata = nextMatch.opponent !== m.opponent || nextMatch.venue !== m.venue;
    const editedStats =
      nextMatch.xGFor !== m.xGFor ||
      nextMatch.xGAgainst !== m.xGAgainst ||
      nextMatch.possession !== m.possession ||
      nextMatch.passCompletion !== m.passCompletion ||
      nextMatch.shotsFor !== m.shotsFor ||
      nextMatch.shotsAgainst !== m.shotsAgainst;
    const editedFormation =
      normalizeMatchFormation(m.formation) !== normalizeMatchFormation(nextMatch.formation);
    const editedManagerNote = normalizeManagerNote(m.managerNote) !== normalizedNote;
    if (editedResultOrScore || editedMetadata || editedStats || editedFormation) {
      captureEvent('match_log_match_edited', {
        edited_result_or_score: editedResultOrScore,
        edited_stats: editedStats,
        edited_formation: editedFormation,
        edited_manager_note: editedManagerNote,
      });
    }
    emitManagerNoteUpdated(m.managerNote, normalizedNote, 'edit_form');
    discardConfirm.cancel({ restoreFocus: false, silent: true });
    requestEditButtonFocus();
    onUpdateMatch(nextMatch);
    announceSaveStatus(`Saved match edits for ${trimmedOpponent}.`);
    setIsEditing(false);
  };

  const handleOpenQuickNote = () => {
    setQuickNoteDraft(m.managerNote ?? '');
    setIsQuickEditingNote(true);
    requestAnimationFrame(() => {
      quickNoteInputRef.current?.focus();
    });
  };

  const handleCancelQuickNote = () => {
    requestNoteFocus('edit-note-btn');
    setQuickNoteDraft(m.managerNote ?? '');
    setIsQuickEditingNote(false);
  };

  const handleSaveQuickNote = (event: React.SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!onUpdateMatch) return;
    const normalizedNote = normalizeManagerNote(quickNoteDraft);
    const nextMatch: MatchLogEntry = { ...m };
    if (normalizedNote) {
      nextMatch.managerNote = normalizedNote;
    } else {
      delete nextMatch.managerNote;
    }
    emitManagerNoteUpdated(m.managerNote, normalizedNote, 'quick_note');
    requestNoteFocus('edit-note-btn');
    onUpdateMatch(nextMatch);
    announceSaveStatus(
      normalizedNote
        ? `Saved manager note for ${m.opponent}.`
        : `Cleared manager note for ${m.opponent}.`,
    );
    setIsQuickEditingNote(false);
  };

  const handleToggleMatchOfTheSeason = () => {
    if (!onUpdateMatch) return;
    const nextPinned = !m.isMatchOfTheSeason;
    const nextMatch: MatchLogEntry = { ...m };
    if (nextPinned) {
      nextMatch.isMatchOfTheSeason = true;
    } else {
      delete nextMatch.isMatchOfTheSeason;
    }
    onUpdateMatch(nextMatch);
    announceSaveStatus(
      nextPinned
        ? `Pinned match vs ${m.opponent} as Match of the Season.`
        : `Unpinned match vs ${m.opponent} as Match of the Season.`,
    );
  };

  const isPinnedMatchOfSeason = Boolean(m.isMatchOfTheSeason);
  const pinToggleAriaLabel = `Match of Season — ${m.opponent}`;

  const hasXg = typeof m.xGFor === 'number' && typeof m.xGAgainst === 'number';
  const xgDelta = hasXg ? Number(((m.xGFor ?? 0) - (m.xGAgainst ?? 0)).toFixed(2)) : null;

  const resultBadge = getStatusBadgeClass(
    m.result === 'W' ? 'positive' : m.result === 'D' ? 'warning' : 'critical',
  );

  const resultHairlineBorder =
    m.result === 'W'
      ? 'border-emerald-500/25'
      : m.result === 'D'
        ? 'border-amber-500/25'
        : 'border-rose-500/25';

  const hasShots = Boolean(m.shotsFor && m.shotsFor !== '—' && m.shotsFor !== '-');
  const hasMetrics = hasXg || m.possession !== null || hasShots || m.passCompletion !== null;
  const cupOutcomeNote = getCupOutcomeNote(m, undefined, compBucket);
  const compactMatchStats = formatCompactMatchStatsSummary(m);
  const normalizedFormation = normalizeMatchFormation(m.formation);

  return (
    <div
      title={compactMatchStats || undefined}
      data-pinned-match-of-season={isPinnedMatchOfSeason ? 'true' : undefined}
      className={`rounded-xl border ${
        isPinnedMatchOfSeason
          ? 'border-amber-500/50 ring-1 ring-amber-500/20'
          : resultHairlineBorder
      } surface-elevated p-3 sm:p-4 space-y-2`}
    >
      <div {...discardConfirm.statusRegionProps} className="sr-only">
        {discardConfirm.statusMessage}
      </div>
      <div
        role="status"
        aria-live="polite"
        aria-atomic="true"
        data-testid="match-log-card-save-status"
        className="sr-only"
      >
        {saveStatus.message
          ? saveStatus.nonce % 2 === 1
            ? `${saveStatus.message}\u00A0`
            : saveStatus.message
          : ''}
      </div>
      {/* Top Row: Clean unboxed metadata + crisp scoreline badge */}
      <div className="flex items-start justify-between gap-2">
        <div className="space-y-1 min-w-0">
          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 type-meta text-slate-400">
            <span className="font-mono tabular-nums">{formatDisplayDate(m.date)}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono text-slate-300">{seasonLabel}</span>
            <span aria-hidden="true">·</span>
            <span
              className={`font-semibold truncate max-w-[165px] sm:max-w-none ${
                compBucket === 'league'
                  ? 'text-slate-300'
                  : compBucket === 'cup'
                    ? 'text-sky-300'
                    : 'text-amber-300'
              }`}
            >
              {m.competition}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="text-sm font-bold text-white leading-snug">vs {m.opponent}</span>
            <span className="type-meta font-medium text-slate-400">
              {m.venue === 'H' ? 'Home' : 'Away'}
            </span>
            {normalizedFormation && (
              <span className="rounded-md border border-slate-700 bg-slate-800/70 px-2 py-0.5 type-meta font-medium text-slate-200">
                {normalizedFormation}
              </span>
            )}
            {isPinnedMatchOfSeason && (
              <StatusBadge
                tone="warning"
                size="sm"
                data-testid="match-of-the-season-badge"
                className="inline-flex items-center gap-1"
              >
                <Star className="w-3 h-3 fill-current shrink-0" aria-hidden="true" />
                <span>Match of the Season</span>
              </StatusBadge>
            )}
            {xgDelta !== null && (
              <>
                <span aria-hidden="true" className="type-meta text-slate-400">
                  ·
                </span>
                <span
                  className={`type-meta font-mono font-bold tabular-nums ${
                    xgDelta >= 0.35
                      ? 'text-emerald-300'
                      : xgDelta <= -0.35
                        ? 'text-rose-300'
                        : 'text-slate-300'
                  }`}
                >
                  xG {xgDelta >= 0 ? '+' : ''}
                  {xgDelta.toFixed(2)}
                </span>
              </>
            )}
          </div>
        </div>

        <span
          className={`shrink-0 rounded-lg border px-3 py-1 text-sm font-mono font-bold tabular-nums whitespace-nowrap ${resultBadge}`}
        >
          {formatMatchScoreBadgeLabel(m)}
        </span>
      </div>

      {cupOutcomeNote && (
        <div className="rounded-lg border border-sky-500/25 bg-sky-500/10 px-3 py-1.5 type-meta text-sky-200 leading-snug">
          {cupOutcomeNote}
        </div>
      )}

      {/* Mobile (< sm): Compact unboxed 1-line stat strip + Action controls */}
      {hasMetrics ? (
        <>
          <div className="desktop-shell:hidden flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-slate-800/70">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 type-meta font-mono tabular-nums text-slate-300 min-w-0">
              {hasXg && (
                <span>
                  xG{' '}
                  <strong className="text-slate-100">
                    {m.xGFor?.toFixed(2)}–{m.xGAgainst?.toFixed(2)}
                  </strong>
                </span>
              )}
              {hasShots && (
                <span>
                  Sh{' '}
                  <strong className="text-slate-100">
                    {m.shotsFor}
                    {m.shotsAgainst && m.shotsAgainst !== '—' ? `/${m.shotsAgainst}` : ''}
                  </strong>
                </span>
              )}
              {m.possession !== null && (
                <span>
                  <strong className="text-slate-100">
                    {Number(m.possession).toFixed(Number.isInteger(m.possession) ? 0 : 1)}%
                  </strong>{' '}
                  poss
                </span>
              )}
              {m.passCompletion !== null && (
                <span>
                  <strong className="text-slate-100">{m.passCompletion}%</strong> pass
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-1.5 min-w-0 max-w-full">
              {onUpdateMatch && (
                <ToggleButton
                  pressed={isPinnedMatchOfSeason}
                  aria-label={pinToggleAriaLabel}
                  title="Match of the Season"
                  data-purpose="match-of-the-season-toggle"
                  onClick={handleToggleMatchOfTheSeason}
                  className={`min-h-[44px] inline-flex items-center justify-center gap-1 rounded-lg border px-3 py-1 type-meta font-semibold transition cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 ${
                    isPinnedMatchOfSeason
                      ? 'bg-amber-500/15 text-amber-300 border-amber-500/45'
                      : 'bg-slate-900/70 text-slate-300 border-slate-700 hover:text-amber-300 hover:border-amber-500/40'
                  }`}
                >
                  <Star
                    className={`w-3 h-3 shrink-0 ${isPinnedMatchOfSeason ? 'fill-current' : ''}`}
                    aria-hidden="true"
                  />
                  <span>Match of Season</span>
                </ToggleButton>
              )}
              {onUpdateMatch && (
                <DisclosureButton
                  ref={editMobileButtonRef}
                  expanded={isEditing}
                  controlsId={editPanelId}
                  onClick={() => handleOpenEdit('edit-btn-mobile')}
                  className={`min-h-[44px] inline-flex items-center justify-center gap-1 rounded-lg border px-3 py-1 type-meta font-semibold transition cursor-pointer whitespace-nowrap ${
                    isEditing
                      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                      : 'bg-slate-900/70 text-slate-200 border-slate-700'
                  }`}
                >
                  <Pencil className="w-3 h-3 shrink-0" aria-hidden="true" />
                  <span>Edit</span>
                </DisclosureButton>
              )}
              {onDeleteMatch && (
                <button
                  type="button"
                  onClick={() => onDeleteMatch(m.id)}
                  className="min-h-[44px] inline-flex items-center justify-center gap-1 rounded-lg border border-slate-700 bg-slate-900/70 px-3 py-1 type-meta font-semibold text-slate-300 hover:text-rose-400 hover:border-rose-500/40 transition cursor-pointer whitespace-nowrap"
                >
                  <Trash2 className="w-3 h-3 shrink-0" aria-hidden="true" />
                  <span>Delete</span>
                </button>
              )}
              <DisclosureButton
                expanded={isDebriefOpen}
                controlsId={debrief ? debriefPanelId : undefined}
                onClick={handleToggleDebriefClick}
                className={`min-h-[44px] inline-flex items-center justify-center gap-1 rounded-lg border px-3 py-1 type-meta font-semibold transition cursor-pointer whitespace-nowrap max-w-full ${
                  isDebriefOpen
                    ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                    : 'bg-slate-900/70 text-slate-200 border-slate-700 hover:border-emerald-500/40'
                }`}
              >
                <Sparkles className="w-3 h-3 text-emerald-400 shrink-0" />
                <span>{isDebriefOpen ? 'Hide' : 'Debrief'}</span>
                {isDebriefOpen ? (
                  <ChevronUp className="w-3 h-3 shrink-0" />
                ) : (
                  <ChevronDown className="w-3 h-3 shrink-0" />
                )}
              </DisclosureButton>
            </div>
          </div>

          {/* Desktop (desktop-shell): Complete 4-column Match Stat Grid */}
          <div className="hidden desktop-shell:grid desktop-shell:grid-cols-4 gap-1.5">
            <div className="rounded-lg border surface-recessed px-3 py-1.5 min-w-0">
              <div className="type-label text-slate-400">xG Battle</div>
              <div className="mt-0.5 font-mono text-base font-bold tabular-nums text-white truncate">
                {hasXg ? `${m.xGFor?.toFixed(2)} – ${m.xGAgainst?.toFixed(2)}` : MISSING_VALUE}
              </div>
            </div>

            <div className="rounded-lg border surface-recessed px-3 py-1.5 min-w-0">
              <div className="type-label text-slate-400">Shots</div>
              <div className="mt-0.5 font-mono text-base font-bold tabular-nums text-white truncate">
                {hasShots
                  ? `${m.shotsFor}${
                      m.shotsAgainst && m.shotsAgainst !== '—' ? ` vs ${m.shotsAgainst}` : ''
                    }`
                  : MISSING_VALUE}
              </div>
            </div>

            <div className="rounded-lg border surface-recessed px-3 py-1.5 min-w-0">
              <div className="type-label text-slate-400">Possession</div>
              <div className="mt-0.5 font-mono text-base font-bold tabular-nums text-white truncate">
                {m.possession !== null
                  ? `${Number(m.possession).toFixed(Number.isInteger(m.possession) ? 0 : 1)}%`
                  : MISSING_VALUE}
              </div>
            </div>

            <div className="rounded-lg border surface-recessed px-3 py-1.5 min-w-0">
              <div className="type-label text-slate-400">Pass Acc.</div>
              <div className="mt-0.5 font-mono text-base font-bold tabular-nums text-white truncate">
                {m.passCompletion !== null ? `${m.passCompletion}%` : MISSING_VALUE}
              </div>
            </div>
          </div>
        </>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-slate-800/70">
          <span className="type-meta text-slate-400 truncate">
            Scoreline recorded · Detailed stats unavailable in save
          </span>
          <div className="desktop-shell:hidden flex items-center gap-1.5 shrink-0">
            {onUpdateMatch && (
              <ToggleButton
                pressed={isPinnedMatchOfSeason}
                aria-label={pinToggleAriaLabel}
                title="Match of the Season"
                data-purpose="match-of-the-season-toggle"
                onClick={handleToggleMatchOfTheSeason}
                className={`min-h-[44px] inline-flex items-center gap-1 rounded-lg border px-3 py-1 type-meta font-semibold transition cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 ${
                  isPinnedMatchOfSeason
                    ? 'bg-amber-500/15 text-amber-300 border-amber-500/45'
                    : 'bg-slate-900/70 text-slate-300 border-slate-700 hover:text-amber-300 hover:border-amber-500/40'
                }`}
              >
                <Star
                  className={`w-3 h-3 shrink-0 ${isPinnedMatchOfSeason ? 'fill-current' : ''}`}
                  aria-hidden="true"
                />
                <span>Match of Season</span>
              </ToggleButton>
            )}
            {onUpdateMatch && (
              <DisclosureButton
                ref={editMobileButtonRef}
                expanded={isEditing}
                controlsId={editPanelId}
                onClick={() => handleOpenEdit('edit-btn-mobile')}
                className="min-h-[44px] inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900/70 px-3 py-1 type-meta font-semibold text-slate-200 cursor-pointer"
              >
                <Pencil className="w-3 h-3 shrink-0" aria-hidden="true" />
                <span>Edit</span>
              </DisclosureButton>
            )}
            {onDeleteMatch && (
              <button
                type="button"
                onClick={() => onDeleteMatch(m.id)}
                className="min-h-[44px] inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900/70 px-3 py-1 type-meta font-semibold text-slate-300 hover:text-rose-400 cursor-pointer"
              >
                <Trash2 className="w-3 h-3 shrink-0" aria-hidden="true" />
                <span>Delete</span>
              </button>
            )}
            <DisclosureButton
              expanded={isDebriefOpen}
              controlsId={debrief ? debriefPanelId : undefined}
              onClick={handleToggleDebriefClick}
              className="min-h-[44px] inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900/70 px-3 py-1 type-meta font-semibold text-slate-200 shrink-0 cursor-pointer"
            >
              <span>{isDebriefOpen ? 'Hide' : 'Debrief'}</span>
            </DisclosureButton>
          </div>
        </div>
      )}

      {/* Desktop Action Row: Pin Match of Season, Edit, Delete, and Post-Match Debrief */}
      <div className="hidden desktop-shell:flex items-center justify-end gap-2 pt-0.5">
        {onUpdateMatch && (
          <ToggleButton
            pressed={isPinnedMatchOfSeason}
            aria-label={pinToggleAriaLabel}
            title="Match of the Season"
            data-purpose="match-of-the-season-toggle"
            onClick={handleToggleMatchOfTheSeason}
            className={`min-h-[36px] inline-flex items-center justify-center gap-2 rounded-lg border px-3 py-1 text-xs font-semibold transition cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 ${
              isPinnedMatchOfSeason
                ? 'bg-amber-500/15 text-amber-300 border-amber-500/45'
                : 'bg-slate-900/70 text-slate-200 border-slate-700 hover:text-amber-300 hover:border-amber-500/40'
            }`}
          >
            <Star
              className={`w-3.5 h-3.5 shrink-0 ${isPinnedMatchOfSeason ? 'fill-current' : ''}`}
              aria-hidden="true"
            />
            <span>Match of Season</span>
          </ToggleButton>
        )}
        {onUpdateMatch && (
          <DisclosureButton
            ref={editDesktopButtonRef}
            expanded={isEditing}
            controlsId={editPanelId}
            onClick={() => handleOpenEdit('edit-btn-desktop')}
            className={`min-h-[36px] inline-flex items-center justify-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition cursor-pointer whitespace-nowrap ${
              isEditing
                ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                : 'bg-slate-900/70 text-slate-200 border-slate-700 hover:border-emerald-500/40'
            }`}
          >
            <Pencil className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>{isEditing ? 'Close Edit' : 'Edit'}</span>
          </DisclosureButton>
        )}
        {onDeleteMatch && (
          <button
            type="button"
            onClick={() => onDeleteMatch(m.id)}
            className="min-h-[36px] inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900/70 px-3 py-1.5 text-xs font-semibold text-slate-300 hover:text-rose-400 hover:border-rose-500/40 transition cursor-pointer whitespace-nowrap"
          >
            <Trash2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>Delete</span>
          </button>
        )}
        <DisclosureButton
          ref={cardFocusRef}
          expanded={isDebriefOpen}
          controlsId={debrief ? debriefPanelId : undefined}
          onClick={handleToggleDebriefClick}
          className={`min-h-[36px] inline-flex items-center justify-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition cursor-pointer whitespace-nowrap ${
            isDebriefOpen
              ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
              : 'bg-slate-900/70 text-slate-200 border-slate-700 hover:border-emerald-500/40'
          }`}
        >
          <Sparkles className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
          <span>{isDebriefOpen ? 'Hide Post-Match Debrief' : 'Post-Match Debrief'}</span>
          {isDebriefOpen ? (
            <ChevronUp className="w-3.5 h-3.5 shrink-0" />
          ) : (
            <ChevronDown className="w-3.5 h-3.5 shrink-0" />
          )}
        </DisclosureButton>
      </div>

      {/* One-Line Manager Note Strip (read & inline quick-edit states) */}
      {(Boolean(m.managerNote) || Boolean(onUpdateMatch)) &&
        (isQuickEditingNote && onUpdateMatch ? (
          <form
            onSubmit={handleSaveQuickNote}
            data-purpose="inline-manager-note-form"
            className="rounded-lg border border-emerald-500/60 surface-recessed px-3 py-2 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2"
          >
            <div className="flex flex-col sm:flex-row sm:items-center gap-2 w-full sm:flex-1 min-w-0">
              <div className="flex items-center gap-2 shrink-0">
                <Pencil className="w-3.5 h-3.5 text-emerald-400 shrink-0" aria-hidden="true" />
                <span className="type-label text-slate-400 shrink-0">Manager Note:</span>
              </div>
              <input
                ref={quickNoteInputRef}
                type="text"
                maxLength={MANAGER_NOTE_MAX_LENGTH}
                aria-label="Manager Note"
                value={quickNoteDraft}
                onChange={(e) => setQuickNoteDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.preventDefault();
                    handleCancelQuickNote();
                  }
                }}
                placeholder="One-line tactical takeaway (max 160 chars)..."
                className="w-full sm:flex-1 min-w-0 min-h-[44px] desktop-shell:min-h-[36px] rounded-md border border-slate-700 surface-elevated px-3 py-1 text-xs text-white focus:outline-none focus:ring-1 focus:ring-emerald-500 focus:border-emerald-500"
              />
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2 sm:shrink-0 min-w-0">
              <span className="font-mono type-meta tabular-nums text-slate-400">
                {quickNoteDraft.length}/{MANAGER_NOTE_MAX_LENGTH}
              </span>
              <PrimaryButton type="submit" size="sm">
                Save
              </PrimaryButton>
              <button
                type="button"
                onClick={handleCancelQuickNote}
                className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center rounded-lg border border-slate-700 surface-elevated px-3 py-1.5 text-xs font-semibold text-slate-300 hover:text-white transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
              >
                Cancel
              </button>
            </div>
          </form>
        ) : (
          <div
            data-purpose="manager-note-strip"
            className="rounded-lg border surface-recessed px-3 py-2 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 sm:gap-3"
          >
            <div className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-2 min-w-0 w-full sm:flex-1">
              <div className="flex items-center gap-2 shrink-0">
                <Pencil className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
                <span className="type-label text-slate-400 shrink-0">Manager Note:</span>
              </div>
              {m.managerNote ? (
                <span
                  title={m.managerNote}
                  className="text-xs text-slate-200 min-w-0 break-words sm:truncate"
                >
                  {m.managerNote}
                </span>
              ) : (
                <span className="text-xs text-slate-400 min-w-0 break-words sm:truncate">
                  Add a one-line match takeaway...
                </span>
              )}
            </div>
            {onUpdateMatch && (
              <button
                ref={editNoteButtonRef}
                type="button"
                onClick={handleOpenQuickNote}
                className="min-h-[44px] desktop-shell:min-h-[32px] px-2 py-1 rounded-lg text-xs font-semibold text-emerald-300 hover:underline self-end sm:self-auto shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
              >
                {m.managerNote ? 'Edit Note' : 'Add Note'}
              </button>
            )}
          </div>
        ))}

      {/* Inline Edit Match Details Form */}
      {isEditing && onUpdateMatch && (
        <form
          id={editPanelId}
          onSubmit={handleSaveEdit}
          data-purpose="inline-edit-panel"
          className="rounded-xl border surface-recessed p-4 space-y-3"
        >
          <div className="text-xs font-semibold text-slate-200">Edit Match Details</div>

          <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-5 gap-3">
            <label className="block space-y-1 min-w-0">
              <span className="block type-meta font-medium text-slate-400">Opponent</span>
              <input
                type="text"
                value={draft.opponent}
                onChange={(e) => setDraft((prev) => ({ ...prev, opponent: e.target.value }))}
                className="w-full min-h-[44px] desktop-shell:min-h-[36px] rounded-md border border-slate-700 surface-elevated px-3 py-1.5 text-xs text-white focus:outline-none focus:ring-1 focus:ring-emerald-500 focus:border-emerald-500"
              />
            </label>

            <label className="block space-y-1 min-w-0">
              <span className="block type-meta font-medium text-slate-400">Score</span>
              <input
                type="text"
                value={draft.score}
                onChange={(e) => setDraft((prev) => ({ ...prev, score: e.target.value }))}
                placeholder="2 - 1"
                className="w-full min-h-[44px] desktop-shell:min-h-[36px] rounded-md border border-slate-700 surface-elevated px-3 py-1.5 text-xs font-mono text-white focus:outline-none focus:ring-1 focus:ring-emerald-500 focus:border-emerald-500"
              />
            </label>

            <label className="block space-y-1 min-w-0">
              <span className="block type-meta font-medium text-slate-400">Venue</span>
              <select
                value={draft.venue}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, venue: e.target.value === 'H' ? 'H' : 'A' }))
                }
                className="w-full min-h-[44px] desktop-shell:min-h-[36px] rounded-md border border-slate-700 surface-elevated px-3 py-1.5 text-xs text-white focus:outline-none focus:ring-1 focus:ring-emerald-500 focus:border-emerald-500"
              >
                <option value="H">Home</option>
                <option value="A">Away</option>
              </select>
            </label>

            <label className="block space-y-1 min-w-0">
              <span className="block type-meta font-medium text-slate-400">Result</span>
              <select
                value={draft.result}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    result: e.target.value === 'W' || e.target.value === 'L' ? e.target.value : 'D',
                  }))
                }
                className="w-full min-h-[44px] desktop-shell:min-h-[36px] rounded-md border border-slate-700 surface-elevated px-3 py-1.5 text-xs text-white focus:outline-none focus:ring-1 focus:ring-emerald-500 focus:border-emerald-500"
              >
                <option value="W">Win (W)</option>
                <option value="D">Draw (D)</option>
                <option value="L">Loss (L)</option>
              </select>
            </label>

            <label className="block space-y-1 min-w-0 col-span-1">
              <span className="block type-meta font-medium text-slate-400">Formation</span>
              <input
                type="text"
                list={formationListId}
                value={draft.formation}
                onChange={(e) => setDraft((prev) => ({ ...prev, formation: e.target.value }))}
                placeholder="Untagged (e.g. 4-3-3 DM Wide)"
                className="w-full min-h-[44px] desktop-shell:min-h-[36px] rounded-md border border-slate-700 surface-elevated px-3 py-1.5 text-xs text-white focus:outline-none focus:ring-1 focus:ring-emerald-500 focus:border-emerald-500"
              />
              <datalist id={formationListId}>
                {formationSuggestions.map((f) => (
                  <option key={f} value={f} />
                ))}
              </datalist>
            </label>

            <label className="block space-y-1 min-w-0">
              <span className="block type-meta font-medium text-slate-400">xG For</span>
              <input
                type="number"
                step="0.01"
                min="0"
                value={draft.xGFor}
                onChange={(e) => setDraft((prev) => ({ ...prev, xGFor: e.target.value }))}
                placeholder="—"
                className="w-full min-h-[44px] desktop-shell:min-h-[36px] rounded-md border border-slate-700 surface-elevated px-3 py-1.5 text-xs font-mono text-white focus:outline-none focus:ring-1 focus:ring-emerald-500 focus:border-emerald-500"
              />
            </label>

            <label className="block space-y-1 min-w-0">
              <span className="block type-meta font-medium text-slate-400">xG Against</span>
              <input
                type="number"
                step="0.01"
                min="0"
                value={draft.xGAgainst}
                onChange={(e) => setDraft((prev) => ({ ...prev, xGAgainst: e.target.value }))}
                placeholder="—"
                className="w-full min-h-[44px] desktop-shell:min-h-[36px] rounded-md border border-slate-700 surface-elevated px-3 py-1.5 text-xs font-mono text-white focus:outline-none focus:ring-1 focus:ring-emerald-500 focus:border-emerald-500"
              />
            </label>

            <label className="block space-y-1 min-w-0">
              <span className="block type-meta font-medium text-slate-400">Possession %</span>
              <input
                type="number"
                step="1"
                min="0"
                max="100"
                value={draft.possession}
                onChange={(e) => setDraft((prev) => ({ ...prev, possession: e.target.value }))}
                placeholder="—"
                className="w-full min-h-[44px] desktop-shell:min-h-[36px] rounded-md border border-slate-700 surface-elevated px-3 py-1.5 text-xs font-mono text-white focus:outline-none focus:ring-1 focus:ring-emerald-500 focus:border-emerald-500"
              />
            </label>

            <label className="block space-y-1 min-w-0">
              <span className="block type-meta font-medium text-slate-400">Pass Acc. %</span>
              <input
                type="number"
                step="1"
                min="0"
                max="100"
                value={draft.passCompletion}
                onChange={(e) => setDraft((prev) => ({ ...prev, passCompletion: e.target.value }))}
                placeholder="—"
                className="w-full min-h-[44px] desktop-shell:min-h-[36px] rounded-md border border-slate-700 surface-elevated px-3 py-1.5 text-xs font-mono text-white focus:outline-none focus:ring-1 focus:ring-emerald-500 focus:border-emerald-500"
              />
            </label>

            <label className="block space-y-1 min-w-0">
              <span className="block type-meta font-medium text-slate-400">Shots For</span>
              <input
                type="text"
                value={draft.shotsFor}
                onChange={(e) => setDraft((prev) => ({ ...prev, shotsFor: e.target.value }))}
                placeholder="e.g. 16 (6)"
                className="w-full min-h-[44px] desktop-shell:min-h-[36px] rounded-md border border-slate-700 surface-elevated px-3 py-1.5 text-xs font-mono text-white focus:outline-none focus:ring-1 focus:ring-emerald-500 focus:border-emerald-500"
              />
            </label>

            <label className="block space-y-1 min-w-0">
              <span className="block type-meta font-medium text-slate-400">Shots Against</span>
              <input
                type="text"
                value={draft.shotsAgainst}
                onChange={(e) => setDraft((prev) => ({ ...prev, shotsAgainst: e.target.value }))}
                placeholder="e.g. 7 (2)"
                className="w-full min-h-[44px] desktop-shell:min-h-[36px] rounded-md border border-slate-700 surface-elevated px-3 py-1.5 text-xs font-mono text-white focus:outline-none focus:ring-1 focus:ring-emerald-500 focus:border-emerald-500"
              />
            </label>

            <label className="block space-y-1 min-w-0 col-span-1 sm:col-span-3 lg:col-span-5">
              <span className="flex items-center justify-between gap-2 type-meta font-medium text-slate-400">
                <span>Manager Note</span>
                <span className="font-mono tabular-nums">
                  {draft.managerNote.length}/{MANAGER_NOTE_MAX_LENGTH}
                </span>
              </span>
              <input
                type="text"
                maxLength={MANAGER_NOTE_MAX_LENGTH}
                value={draft.managerNote}
                onChange={(e) => setDraft((prev) => ({ ...prev, managerNote: e.target.value }))}
                placeholder="One-line tactical takeaway (max 160 chars)..."
                className="w-full min-h-[44px] desktop-shell:min-h-[36px] rounded-md border border-slate-700 surface-elevated px-3 py-1 text-xs text-white focus:outline-none focus:ring-1 focus:ring-emerald-500 focus:border-emerald-500"
              />
            </label>
          </div>

          {discardConfirm.armed && (
            <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 flex flex-wrap items-center justify-between gap-2 min-w-0 max-w-full">
              <p className="text-xs font-medium text-amber-200 min-w-0">
                You have unsaved match edits. Discard them?
              </p>
              <div className="flex flex-wrap items-center gap-2 min-w-0 max-w-full desktop-shell:shrink-0">
                <ActionButton
                  ref={discardConfirm.confirmRef}
                  variant="danger"
                  size="sm"
                  onClick={handleConfirmDiscard}
                  className="border border-rose-400"
                >
                  Discard Changes
                </ActionButton>
                <button
                  type="button"
                  onClick={handleKeepEditing}
                  className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center rounded-lg border border-slate-700 bg-slate-800/70 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-slate-800 transition cursor-pointer"
                >
                  Keep Editing
                </button>
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-end gap-2 pt-1 min-w-0 max-w-full">
            <button
              ref={discardConfirm.triggerRef}
              type="button"
              onClick={handleCancelEdit}
              className="min-h-[44px] desktop-shell:min-h-[36px] rounded-lg border border-slate-700 bg-slate-800/70 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-slate-800 transition cursor-pointer"
            >
              Cancel
            </button>
            <PrimaryButton type="submit">Save Changes</PrimaryButton>
          </div>
        </form>
      )}

      {/* Expanded Debrief Panel */}
      {isDebriefOpen && debrief && (
        <LazyBoundary
          scopeLabel="Match Debrief"
          fallback={
            <div
              id={debriefPanelId}
              className="rounded-xl border border-emerald-500/30 surface-recessed p-4 text-xs text-slate-400"
            >
              Loading debrief…
            </div>
          }
        >
          <MatchLogDebriefPanel
            debriefPanelId={debriefPanelId}
            debrief={debrief}
            hasAiDebrief={hasAiDebrief}
            isLoadingAi={isLoadingAi}
            aiError={aiError}
            onRequestAiDebriefClick={handleRequestAiDebriefClick}
            onDismissAiErrorClick={handleDismissAiErrorClick}
          />
        </LazyBoundary>
      )}
    </div>
  );
};

export const MatchLogCard = React.memo(MatchLogCardInner);
