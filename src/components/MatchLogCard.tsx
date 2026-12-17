/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useId, useState } from 'react';
import {
  BookOpen,
  Sparkles,
  ChevronDown,
  ChevronUp,
  Pencil,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { DisclosureButton } from './DisclosureButton';
import type { MatchLogEntry } from '../types/fm27';
import type { PostMatchDebriefData } from './MatchLogArchive';
import { InlineAiErrorBanner } from './InlineAiErrorBanner';
import { normalizeAnalystCitations } from '../utils/analystCitations';
import {
  formatCompactMatchStatsSummary,
  formatMatchScoreBadgeLabel,
  getCupOutcomeNote,
  normalizeMatchFormation,
} from '../utils/matchScopeHelpers';
import { MISSING_VALUE } from '../utils/formatting';

interface MatchLogCardProps {
  match: MatchLogEntry;
  seasonLabel: string;
  compBucket: 'league' | 'cup' | 'friendly';
  isDebriefOpen: boolean;
  onToggleDebrief: () => void;
  debrief: PostMatchDebriefData | null;
  hasAiDebrief: boolean;
  isLoadingAi: boolean;
  aiError?: string;
  onRequestAiDebrief: () => void;
  onDismissAiError?: () => void;
  onUpdateMatch?: (updatedMatch: MatchLogEntry) => void;
  onDeleteMatch?: (matchId: string) => void;
  formationSuggestions?: string[];
}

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
  };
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
export const MatchLogCard: React.FC<MatchLogCardProps> = ({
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
  formationSuggestions = [],
}) => {
  const debriefPanelId = useId();
  const editPanelId = useId();
  const formationListId = useId();
  const [isEditing, setIsEditing] = useState(false);
  const [draft, setDraft] = useState<MatchEditDraft>(() => createDraftFromMatch(m));

  useEffect(() => {
    if (!isEditing) {
      setDraft(createDraftFromMatch(m));
    }
  }, [m, isEditing]);

  const handleOpenEdit = () => {
    setDraft(createDraftFromMatch(m));
    setIsEditing((prev) => !prev);
  };

  const handleCancelEdit = () => {
    setDraft(createDraftFromMatch(m));
    setIsEditing(false);
  };

  const handleSaveEdit = (event: React.FormEvent) => {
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
    onUpdateMatch(nextMatch);
    setIsEditing(false);
  };

  const hasXg = typeof m.xGFor === 'number' && typeof m.xGAgainst === 'number';
  const xgDelta = hasXg ? Number(((m.xGFor ?? 0) - (m.xGAgainst ?? 0)).toFixed(2)) : null;

  const resultBadge =
    m.result === 'W'
      ? 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 border-emerald-500/40'
      : m.result === 'D'
        ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/40'
        : 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/40';

  const resultHairlineBorder =
    m.result === 'W'
      ? 'border-emerald-500/30 dark:border-emerald-500/25'
      : m.result === 'D'
        ? 'border-amber-500/30 dark:border-amber-500/25'
        : 'border-rose-500/30 dark:border-rose-500/25';

  const hasShots = Boolean(m.shotsFor && m.shotsFor !== '—' && m.shotsFor !== '-');
  const hasMetrics = hasXg || m.possession !== null || hasShots || m.passCompletion !== null;
  const cupOutcomeNote = getCupOutcomeNote(m, undefined, compBucket);
  const compactMatchStats = formatCompactMatchStatsSummary(m);
  const normalizedFormation = normalizeMatchFormation(m.formation);

  return (
    <div
      title={compactMatchStats || undefined}
      className={`rounded-xl border ${resultHairlineBorder} bg-white dark:bg-slate-950/60 p-3 sm:p-3.5 space-y-2`}
    >
      {/* Top Row: Clean unboxed metadata + crisp scoreline badge */}
      <div className="flex items-start justify-between gap-2">
        <div className="space-y-1 min-w-0">
          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 type-meta text-slate-600 dark:text-slate-400">
            <span className="font-mono tabular-nums">{m.date}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono text-slate-700 dark:text-slate-300">{seasonLabel}</span>
            <span aria-hidden="true">·</span>
            <span
              className={`font-semibold truncate max-w-[165px] sm:max-w-none ${
                compBucket === 'league'
                  ? 'text-slate-700 dark:text-slate-300'
                  : compBucket === 'cup'
                    ? 'text-sky-700 dark:text-sky-300'
                    : 'text-amber-700 dark:text-amber-300'
              }`}
            >
              {m.competition}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="text-sm font-bold text-slate-900 dark:text-white leading-snug">
              vs {m.opponent}
            </span>
            <span className="type-meta font-medium text-slate-500 dark:text-slate-400">
              {m.venue === 'H' ? 'Home' : 'Away'}
            </span>
            {normalizedFormation && (
              <span className="rounded-md border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800/70 px-2 py-0.5 type-meta font-medium text-slate-700 dark:text-slate-200">
                {normalizedFormation}
              </span>
            )}
            {xgDelta !== null && (
              <>
                <span aria-hidden="true" className="type-meta text-slate-400 dark:text-slate-400">
                  ·
                </span>
                <span
                  className={`type-meta font-mono font-bold tabular-nums ${
                    xgDelta >= 0.35
                      ? 'text-emerald-800 dark:text-emerald-300'
                      : xgDelta <= -0.35
                        ? 'text-rose-700 dark:text-rose-300'
                        : 'text-slate-600 dark:text-slate-300'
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
          className={`shrink-0 rounded-lg border px-2.5 py-1 text-sm font-mono font-bold tabular-nums whitespace-nowrap ${resultBadge}`}
        >
          {formatMatchScoreBadgeLabel(m)}
        </span>
      </div>

      {cupOutcomeNote && (
        <div className="rounded-lg border border-sky-500/25 bg-sky-500/10 px-2.5 py-1.5 type-meta text-sky-900 dark:text-sky-200 leading-snug">
          {cupOutcomeNote}
        </div>
      )}

      {/* Mobile (< sm): Compact unboxed 1-line stat strip + Action controls */}
      {hasMetrics ? (
        <>
          <div className="desktop-shell:hidden flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-slate-200/70 dark:border-slate-800/70">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 type-meta font-mono tabular-nums text-slate-600 dark:text-slate-300 min-w-0">
              {hasXg && (
                <span>
                  xG{' '}
                  <strong className="text-slate-900 dark:text-slate-100">
                    {m.xGFor?.toFixed(2)}–{m.xGAgainst?.toFixed(2)}
                  </strong>
                </span>
              )}
              {hasShots && (
                <span>
                  Sh{' '}
                  <strong className="text-slate-900 dark:text-slate-100">
                    {m.shotsFor}
                    {m.shotsAgainst && m.shotsAgainst !== '—' ? `/${m.shotsAgainst}` : ''}
                  </strong>
                </span>
              )}
              {m.possession !== null && (
                <span>
                  <strong className="text-slate-900 dark:text-slate-100">
                    {Number(m.possession).toFixed(Number.isInteger(m.possession) ? 0 : 1)}%
                  </strong>{' '}
                  poss
                </span>
              )}
              {m.passCompletion !== null && (
                <span>
                  <strong className="text-slate-900 dark:text-slate-100">
                    {m.passCompletion}%
                  </strong>{' '}
                  pass
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
              {onUpdateMatch && (
                <button
                  type="button"
                  aria-expanded={isEditing}
                  aria-controls={editPanelId}
                  onClick={handleOpenEdit}
                  className={`min-h-[44px] inline-flex items-center justify-center gap-1 rounded-lg border px-2.5 py-1 type-meta font-semibold transition cursor-pointer whitespace-nowrap ${
                    isEditing
                      ? 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 border-emerald-500/40'
                      : 'bg-slate-100 dark:bg-slate-900/70 text-slate-800 dark:text-slate-200 border-slate-300 dark:border-slate-700'
                  }`}
                >
                  <Pencil className="w-3 h-3 shrink-0" aria-hidden="true" />
                  <span>Edit</span>
                </button>
              )}
              {onDeleteMatch && (
                <button
                  type="button"
                  onClick={() => onDeleteMatch(m.id)}
                  className="min-h-[44px] inline-flex items-center justify-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-900/70 px-2.5 py-1 type-meta font-semibold text-slate-700 dark:text-slate-300 hover:text-rose-600 dark:hover:text-rose-400 hover:border-rose-500/40 transition cursor-pointer whitespace-nowrap"
                >
                  <Trash2 className="w-3 h-3 shrink-0" aria-hidden="true" />
                  <span>Delete</span>
                </button>
              )}
              <DisclosureButton
                expanded={isDebriefOpen}
                controlsId={debriefPanelId}
                onClick={onToggleDebrief}
                className={`min-h-[44px] inline-flex items-center justify-center gap-1 rounded-lg border px-2.5 py-1 type-meta font-semibold transition cursor-pointer whitespace-nowrap shrink-0 ${
                  isDebriefOpen
                    ? 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 border-emerald-500/40'
                    : 'bg-slate-100 dark:bg-slate-900/70 text-slate-800 dark:text-slate-200 border-slate-300 dark:border-slate-700 hover:border-emerald-500/40'
                }`}
              >
                <Sparkles className="w-3 h-3 text-emerald-600 dark:text-emerald-400 shrink-0" />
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
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/70 px-2.5 py-1.5 min-w-0">
              <div className="type-label text-slate-500 dark:text-slate-400">xG Battle</div>
              <div className="mt-0.5 font-mono text-xs font-bold tabular-nums text-slate-900 dark:text-slate-100 truncate">
                {hasXg ? `${m.xGFor?.toFixed(2)} – ${m.xGAgainst?.toFixed(2)}` : MISSING_VALUE}
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/70 px-2.5 py-1.5 min-w-0">
              <div className="type-label text-slate-500 dark:text-slate-400">Shots</div>
              <div className="mt-0.5 font-mono text-xs font-bold tabular-nums text-slate-900 dark:text-slate-100 truncate">
                {hasShots
                  ? `${m.shotsFor}${
                      m.shotsAgainst && m.shotsAgainst !== '—' ? ` vs ${m.shotsAgainst}` : ''
                    }`
                  : MISSING_VALUE}
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/70 px-2.5 py-1.5 min-w-0">
              <div className="type-label text-slate-500 dark:text-slate-400">Possession</div>
              <div className="mt-0.5 font-mono text-xs font-bold tabular-nums text-slate-900 dark:text-slate-100 truncate">
                {m.possession !== null
                  ? `${Number(m.possession).toFixed(Number.isInteger(m.possession) ? 0 : 1)}%`
                  : MISSING_VALUE}
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/70 px-2.5 py-1.5 min-w-0">
              <div className="type-label text-slate-500 dark:text-slate-400">Pass Acc.</div>
              <div className="mt-0.5 font-mono text-xs font-bold tabular-nums text-slate-900 dark:text-slate-100 truncate">
                {m.passCompletion !== null ? `${m.passCompletion}%` : MISSING_VALUE}
              </div>
            </div>
          </div>
        </>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-slate-200/70 dark:border-slate-800/70">
          <span className="type-meta text-slate-600 dark:text-slate-400 truncate">
            Scoreline recorded · Detailed stats unavailable in save
          </span>
          <div className="desktop-shell:hidden flex items-center gap-1.5 shrink-0">
            {onUpdateMatch && (
              <button
                type="button"
                aria-expanded={isEditing}
                aria-controls={editPanelId}
                onClick={handleOpenEdit}
                className="min-h-[44px] inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-900/70 px-2.5 py-1 type-meta font-semibold text-slate-800 dark:text-slate-200 cursor-pointer"
              >
                <Pencil className="w-3 h-3 shrink-0" aria-hidden="true" />
                <span>Edit</span>
              </button>
            )}
            {onDeleteMatch && (
              <button
                type="button"
                onClick={() => onDeleteMatch(m.id)}
                className="min-h-[44px] inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-900/70 px-2.5 py-1 type-meta font-semibold text-slate-700 dark:text-slate-300 hover:text-rose-600 dark:hover:text-rose-400 cursor-pointer"
              >
                <Trash2 className="w-3 h-3 shrink-0" aria-hidden="true" />
                <span>Delete</span>
              </button>
            )}
            <DisclosureButton
              expanded={isDebriefOpen}
              controlsId={debriefPanelId}
              onClick={onToggleDebrief}
              className="min-h-[44px] inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-900/70 px-2.5 py-1 type-meta font-semibold text-slate-800 dark:text-slate-200 shrink-0 cursor-pointer"
            >
              <span>{isDebriefOpen ? 'Hide' : 'Debrief'}</span>
            </DisclosureButton>
          </div>
        </div>
      )}

      {/* Desktop Action Row: Edit, Delete, and Post-Match Debrief */}
      <div className="hidden desktop-shell:flex items-center justify-end gap-2 pt-0.5">
        {onUpdateMatch && (
          <button
            type="button"
            aria-expanded={isEditing}
            aria-controls={editPanelId}
            onClick={handleOpenEdit}
            className={`min-h-[36px] inline-flex items-center justify-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition cursor-pointer whitespace-nowrap ${
              isEditing
                ? 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 border-emerald-500/40'
                : 'bg-slate-100 dark:bg-slate-900/70 text-slate-800 dark:text-slate-200 border-slate-300 dark:border-slate-700 hover:border-emerald-500/40'
            }`}
          >
            <Pencil className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>{isEditing ? 'Close Edit' : 'Edit'}</span>
          </button>
        )}
        {onDeleteMatch && (
          <button
            type="button"
            onClick={() => onDeleteMatch(m.id)}
            className="min-h-[36px] inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-900/70 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:text-rose-700 dark:hover:text-rose-400 hover:border-rose-500/40 transition cursor-pointer whitespace-nowrap"
          >
            <Trash2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>Delete</span>
          </button>
        )}
        <DisclosureButton
          expanded={isDebriefOpen}
          controlsId={debriefPanelId}
          onClick={onToggleDebrief}
          className={`min-h-[36px] inline-flex items-center justify-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition cursor-pointer whitespace-nowrap ${
            isDebriefOpen
              ? 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 border-emerald-500/40'
              : 'bg-slate-100 dark:bg-slate-900/70 text-slate-800 dark:text-slate-200 border-slate-300 dark:border-slate-700 hover:border-emerald-500/40'
          }`}
        >
          <Sparkles className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
          <span>{isDebriefOpen ? 'Hide Post-Match Debrief' : 'Post-Match Debrief'}</span>
          {isDebriefOpen ? (
            <ChevronUp className="w-3.5 h-3.5 shrink-0" />
          ) : (
            <ChevronDown className="w-3.5 h-3.5 shrink-0" />
          )}
        </DisclosureButton>
      </div>

      {/* Inline Edit Match Details Form */}
      {isEditing && onUpdateMatch && (
        <form
          id={editPanelId}
          onSubmit={handleSaveEdit}
          data-purpose="inline-edit-panel"
          className="rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/70 p-3.5 space-y-3"
        >
          <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
            Edit Match Details
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
            <label className="block space-y-1">
              <span className="block type-meta font-medium text-slate-600 dark:text-slate-400">
                Opponent
              </span>
              <input
                type="text"
                value={draft.opponent}
                onChange={(e) => setDraft((prev) => ({ ...prev, opponent: e.target.value }))}
                className="w-full min-h-[44px] desktop-shell:min-h-[36px] rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950/60 px-2.5 py-1.5 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-emerald-500 focus:border-emerald-500"
              />
            </label>

            <label className="block space-y-1">
              <span className="block type-meta font-medium text-slate-600 dark:text-slate-400">
                Score
              </span>
              <input
                type="text"
                value={draft.score}
                onChange={(e) => setDraft((prev) => ({ ...prev, score: e.target.value }))}
                placeholder="2 - 1"
                className="w-full min-h-[44px] desktop-shell:min-h-[36px] rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950/60 px-2.5 py-1.5 text-xs font-mono text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-emerald-500 focus:border-emerald-500"
              />
            </label>

            <label className="block space-y-1">
              <span className="block type-meta font-medium text-slate-600 dark:text-slate-400">
                Venue
              </span>
              <select
                value={draft.venue}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, venue: e.target.value === 'H' ? 'H' : 'A' }))
                }
                className="w-full min-h-[44px] desktop-shell:min-h-[36px] rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950/60 px-2.5 py-1.5 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-emerald-500 focus:border-emerald-500"
              >
                <option value="H">Home</option>
                <option value="A">Away</option>
              </select>
            </label>

            <label className="block space-y-1">
              <span className="block type-meta font-medium text-slate-600 dark:text-slate-400">
                Result
              </span>
              <select
                value={draft.result}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    result: e.target.value === 'W' || e.target.value === 'L' ? e.target.value : 'D',
                  }))
                }
                className="w-full min-h-[44px] desktop-shell:min-h-[36px] rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950/60 px-2.5 py-1.5 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-emerald-500 focus:border-emerald-500"
              >
                <option value="W">Win (W)</option>
                <option value="D">Draw (D)</option>
                <option value="L">Loss (L)</option>
              </select>
            </label>

            <label className="block space-y-1 col-span-2 sm:col-span-1">
              <span className="block type-meta font-medium text-slate-600 dark:text-slate-400">
                Formation
              </span>
              <input
                type="text"
                list={formationListId}
                value={draft.formation}
                onChange={(e) => setDraft((prev) => ({ ...prev, formation: e.target.value }))}
                placeholder="Untagged (e.g. 4-3-3 DM Wide)"
                className="w-full min-h-[44px] desktop-shell:min-h-[36px] rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950/60 px-2.5 py-1.5 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-emerald-500 focus:border-emerald-500"
              />
              <datalist id={formationListId}>
                {formationSuggestions.map((f) => (
                  <option key={f} value={f} />
                ))}
              </datalist>
            </label>

            <label className="block space-y-1">
              <span className="block type-meta font-medium text-slate-600 dark:text-slate-400">
                xG For
              </span>
              <input
                type="number"
                step="0.01"
                min="0"
                value={draft.xGFor}
                onChange={(e) => setDraft((prev) => ({ ...prev, xGFor: e.target.value }))}
                placeholder="—"
                className="w-full min-h-[44px] desktop-shell:min-h-[36px] rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950/60 px-2.5 py-1.5 text-xs font-mono text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-emerald-500 focus:border-emerald-500"
              />
            </label>

            <label className="block space-y-1">
              <span className="block type-meta font-medium text-slate-600 dark:text-slate-400">
                xG Against
              </span>
              <input
                type="number"
                step="0.01"
                min="0"
                value={draft.xGAgainst}
                onChange={(e) => setDraft((prev) => ({ ...prev, xGAgainst: e.target.value }))}
                placeholder="—"
                className="w-full min-h-[44px] desktop-shell:min-h-[36px] rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950/60 px-2.5 py-1.5 text-xs font-mono text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-emerald-500 focus:border-emerald-500"
              />
            </label>

            <label className="block space-y-1">
              <span className="block type-meta font-medium text-slate-600 dark:text-slate-400">
                Possession %
              </span>
              <input
                type="number"
                step="1"
                min="0"
                max="100"
                value={draft.possession}
                onChange={(e) => setDraft((prev) => ({ ...prev, possession: e.target.value }))}
                placeholder="—"
                className="w-full min-h-[44px] desktop-shell:min-h-[36px] rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950/60 px-2.5 py-1.5 text-xs font-mono text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-emerald-500 focus:border-emerald-500"
              />
            </label>

            <label className="block space-y-1">
              <span className="block type-meta font-medium text-slate-600 dark:text-slate-400">
                Pass Acc. %
              </span>
              <input
                type="number"
                step="1"
                min="0"
                max="100"
                value={draft.passCompletion}
                onChange={(e) => setDraft((prev) => ({ ...prev, passCompletion: e.target.value }))}
                placeholder="—"
                className="w-full min-h-[44px] desktop-shell:min-h-[36px] rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950/60 px-2.5 py-1.5 text-xs font-mono text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-emerald-500 focus:border-emerald-500"
              />
            </label>

            <label className="block space-y-1">
              <span className="block type-meta font-medium text-slate-600 dark:text-slate-400">
                Shots For
              </span>
              <input
                type="text"
                value={draft.shotsFor}
                onChange={(e) => setDraft((prev) => ({ ...prev, shotsFor: e.target.value }))}
                placeholder="e.g. 16 (6)"
                className="w-full min-h-[44px] desktop-shell:min-h-[36px] rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950/60 px-2.5 py-1.5 text-xs font-mono text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-emerald-500 focus:border-emerald-500"
              />
            </label>

            <label className="block space-y-1">
              <span className="block type-meta font-medium text-slate-600 dark:text-slate-400">
                Shots Against
              </span>
              <input
                type="text"
                value={draft.shotsAgainst}
                onChange={(e) => setDraft((prev) => ({ ...prev, shotsAgainst: e.target.value }))}
                placeholder="e.g. 7 (2)"
                className="w-full min-h-[44px] desktop-shell:min-h-[36px] rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950/60 px-2.5 py-1.5 text-xs font-mono text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-emerald-500 focus:border-emerald-500"
              />
            </label>
          </div>

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={handleCancelEdit}
              className="min-h-[44px] desktop-shell:min-h-[36px] rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800/70 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-800 transition cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="min-h-[44px] desktop-shell:min-h-[36px] rounded-lg bg-emerald-600 hover:bg-emerald-500 dark:bg-emerald-500 dark:hover:bg-emerald-400 px-3.5 py-1.5 text-xs font-semibold text-white dark:text-slate-950 transition cursor-pointer"
            >
              Save Changes
            </button>
          </div>
        </form>
      )}

      {/* Expanded Debrief Panel */}
      {isDebriefOpen && debrief && (
        <div
          id={debriefPanelId}
          className="rounded-xl border border-emerald-500/30 bg-slate-50 dark:bg-slate-950/85 p-3.5 space-y-2.5 text-xs"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="font-bold text-emerald-800 dark:text-emerald-300">
                {debrief.headlineVerdict}
              </div>
              <div className="type-meta font-mono text-slate-600 dark:text-slate-400 mt-0.5">
                {debrief.xgAndExecutionAudit}
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <span className="type-meta font-mono text-slate-500 dark:text-slate-400">
                {debrief.source}
              </span>
              {!hasAiDebrief && (
                <button
                  type="button"
                  disabled={isLoadingAi}
                  onClick={onRequestAiDebrief}
                  className="min-h-[44px] desktop-shell:min-h-[36px] rounded-lg bg-emerald-700 hover:bg-emerald-600 dark:bg-emerald-500 dark:hover:bg-emerald-400 disabled:opacity-50 px-3 py-1.5 text-xs font-semibold text-white dark:text-slate-950 transition cursor-pointer whitespace-nowrap"
                >
                  {isLoadingAi ? 'Analysing…' : 'Deep AI Debrief'}
                </button>
              )}
            </div>
          </div>

          {aiError && (
            <InlineAiErrorBanner
              message={aiError}
              onRetry={onRequestAiDebrief}
              retryDisabled={isLoadingAi}
              onDismiss={onDismissAiError ?? (() => {})}
            />
          )}

          {debrief.accuracyWarnings && debrief.accuracyWarnings.length > 0 && (
            <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 type-meta text-amber-800 dark:text-amber-300 flex items-center gap-2">
              <ShieldCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span className="min-w-0 break-words">
                Notice: {debrief.accuracyWarnings.join(' · ')}
              </span>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 pt-1">
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-2.5 space-y-1">
              <div className="type-label text-rose-700 dark:text-rose-300">
                Primary Tactical Flaws
              </div>
              <ul className="list-disc pl-4 space-y-1 type-meta text-slate-700 dark:text-slate-300">
                {debrief.primaryTacticalFlaws.map((f, idx) => (
                  <li key={idx}>{f}</li>
                ))}
              </ul>
            </div>

            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-2.5 space-y-1">
              <div className="type-label text-sky-700 dark:text-sky-300">Dual-Phase Role Audit</div>
              <ul className="list-disc pl-4 space-y-1 type-meta text-slate-700 dark:text-slate-300">
                {debrief.subOptimalRoleCombinations.map((r, idx) => (
                  <li key={idx}>{r}</li>
                ))}
              </ul>
            </div>

            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-2.5 space-y-1">
              <div className="type-label text-emerald-800 dark:text-emerald-300">
                In-Game Adjustments
              </div>
              <ul className="list-disc pl-4 space-y-1 type-meta text-slate-700 dark:text-slate-300">
                {debrief.inGameAdjustmentRecommendations.map((adj, idx) => (
                  <li key={idx}>{adj}</li>
                ))}
              </ul>
            </div>
          </div>

          {(() => {
            const debriefCitations = normalizeAnalystCitations(debrief.sourceCitations);
            if (debriefCitations.length === 0) return null;
            return (
              <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center gap-1.5">
                <span className="inline-flex items-center gap-1 type-label text-slate-500 dark:text-slate-400">
                  <BookOpen
                    className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400"
                    aria-hidden="true"
                  />
                  Grounded in
                </span>
                {debriefCitations.map((citation) => (
                  <span
                    key={citation}
                    className="rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-0.5 type-meta text-slate-700 dark:text-slate-300"
                  >
                    {citation}
                  </span>
                ))}
              </div>
            );
          })()}
        </div>
      )}
    </div>
  );
};
