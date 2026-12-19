/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Chapter-based Save Chronicle editor & reader for the Journey tab (R370).
 * Persists user-authored chapters in browser IndexedDB (`chronicle_chapters`)
 * scoped by club, enriches each chapter with cached SaveHistoryPoint snapshots
 * and competitive matches (zero raw CA/PA), and exports standalone offline
 * HTML or Markdown chronicles.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  BookOpen,
  ChevronDown,
  Database,
  Download,
  FileText,
  Plus,
  Save,
  Trash2,
} from 'lucide-react';
import type { MatchLogEntry, PlayerRecord } from '../types/fm27';
import type { SemanticTone } from '../design/statusTokens';
import { useCurrency } from '../context/CurrencyContext';
import {
  normalizeChronicleClubScope,
  type ChronicleChapter,
  type SaveHistoryPoint,
} from '../services/saveCache';
import { useChronicleStorage } from '../hooks/useChronicleStorage';
import {
  createDraftChronicleChapter,
  enrichIndexedChronicleChapter,
  enrichIndexedChronicleChapters,
  indexChronicleData,
  type ChronicleMilestoneTone,
  type EnrichedChronicleChapter,
} from '../utils/saveChronicle';
import {
  buildChronicleExportFilename,
  buildSaveChronicleHtml,
  buildSaveChronicleMarkdown,
} from '../utils/chronicleExport';
import { buildSeasonRecapReport, type SeasonRecapLeagueSnapshot } from '../utils/seasonRecapAwards';
import { downloadTextFile } from '../utils/reportDelivery';
import { feedback } from '../utils/feedbackBus';
import { captureEvent } from '../utils/telemetry';
import { MISSING_VALUE } from '../utils/formatting';
import { parseSaveDateMs } from '../utils/saveJourneyTimeline';
import { SectionHeading } from './ui/SectionHeading';
import { StatusBadge } from './ui/StatusBadge';

export interface SaveChroniclePanelProps {
  clubName: string;
  saveDate: string;
  players: PlayerRecord[];
  matches: MatchLogEntry[];
  leagueStanding?: SeasonRecapLeagueSnapshot | null;
  bankBalance?: number | null;
  runwayLabel?: string | null;
  refreshToken: string;
}

const MILESTONE_TONE_TO_SEMANTIC: Readonly<Record<ChronicleMilestoneTone, SemanticTone>> = {
  emerald: 'positive',
  sky: 'info',
  amber: 'warning',
  rose: 'critical',
  slate: 'neutral',
};

function formatOrdinalPosition(position: number): string {
  const mod100 = position % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${position}th`;
  const mod10 = position % 10;
  if (mod10 === 1) return `${position}st`;
  if (mod10 === 2) return `${position}nd`;
  if (mod10 === 3) return `${position}rd`;
  return `${position}th`;
}

export const SaveChroniclePanel: React.FC<SaveChroniclePanelProps> = ({
  clubName,
  saveDate,
  players,
  matches,
  leagueStanding,
  bankBalance,
  runwayLabel,
  refreshToken,
}) => {
  const { currencySymbol } = useCurrency();
  const chronicleStorage = useChronicleStorage();
  const [chapters, setChapters] = useState<ChronicleChapter[]>([]);
  const [snapshots, setSnapshots] = useState<SaveHistoryPoint[]>([]);
  const [selectedId, setSelectedId] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(true);
  const [saveState, setSaveState] = useState<'saved' | 'saving' | 'dirty'>('saved');

  const [draft, setDraft] = useState<ChronicleChapter | null>(null);
  const draftIdRef = useRef<string | null>(null);
  const dirtyRef = useRef<boolean>(false);
  const loadRequestIdRef = useRef<number>(0);
  const addChapterButtonRef = useRef<HTMLButtonElement | null>(null);
  const chapterButtonRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const pendingDeleteFocusRef = useRef<
    { kind: 'chapter'; id: string } | { kind: 'add-button' } | null
  >(null);

  const loadData = useCallback(async () => {
    const requestId = ++loadRequestIdRef.current;
    setLoading(true);
    const [loadedChapters, loadedSnapshots] = await Promise.all([
      chronicleStorage.listChapters(clubName),
      chronicleStorage.listHistoryPoints(),
    ]);
    if (requestId !== loadRequestIdRef.current) return;
    const targetClubScope = normalizeChronicleClubScope(clubName);
    const scopedSnapshots = chronicleStorage.isDemoMode
      ? []
      : loadedSnapshots.filter(
          (snap) => normalizeChronicleClubScope(snap.clubName || '') === targetClubScope,
        );
    setChapters(loadedChapters);
    setSnapshots(scopedSnapshots);
    setSelectedId((prev) => {
      if (prev && loadedChapters.some((c) => c.id === prev)) return prev;
      return loadedChapters[0]?.id ?? '';
    });
    setLoading(false);
  }, [clubName, chronicleStorage]);

  const loadSnapshotsOnly = useCallback(async () => {
    const requestId = ++loadRequestIdRef.current;
    const loadedSnapshots = await chronicleStorage.listHistoryPoints();
    if (requestId !== loadRequestIdRef.current) return;
    const targetClubScope = normalizeChronicleClubScope(clubName);
    const scopedSnapshots = chronicleStorage.isDemoMode
      ? []
      : loadedSnapshots.filter(
          (snap) => normalizeChronicleClubScope(snap.clubName || '') === targetClubScope,
        );
    setSnapshots(scopedSnapshots);
  }, [clubName, chronicleStorage]);

  useEffect(() => {
    void loadData();
  }, [loadData, refreshToken, chronicleStorage.sessionResetNonce]);

  useEffect(() => {
    if (chronicleStorage.isDemoMode) return;
    let active = true;
    let unsubChronicle: (() => void) | null = null;
    let unsubSnapshots: (() => void) | null = null;
    void import('../services/crossTabSync').then(({ subscribeCrossTabStore }) => {
      if (!active) return;
      unsubChronicle = subscribeCrossTabStore('chronicleChapters', () => {
        if (!active || dirtyRef.current) return;
        void loadData();
      });
      unsubSnapshots = subscribeCrossTabStore('snapshotHistory', () => {
        if (!active) return;
        if (dirtyRef.current) {
          void loadSnapshotsOnly();
          return;
        }
        void loadData();
      });
    });
    return () => {
      active = false;
      unsubChronicle?.();
      unsubSnapshots?.();
    };
  }, [chronicleStorage.isDemoMode, loadData, loadSnapshotsOnly]);

  const recapReport = useMemo(
    () =>
      buildSeasonRecapReport({
        clubName,
        saveDate,
        players,
        matches,
        leagueStanding,
        bankBalance,
        runwayLabel,
        currencySymbol,
      }),
    [
      clubName,
      saveDate,
      players,
      matches,
      leagueStanding,
      bankBalance,
      runwayLabel,
      currencySymbol,
    ],
  );

  const effectiveChapters = useMemo(() => {
    if (!draft) return chapters;
    return chapters.map((c) => (c.id === draft.id ? draft : c));
  }, [chapters, draft]);

  const indexedChronicleData = useMemo(
    () => indexChronicleData(clubName, snapshots, matches),
    [clubName, snapshots, matches],
  );

  const baseEnrichedChapters = useMemo<EnrichedChronicleChapter[]>(
    () =>
      enrichIndexedChronicleChapters(chapters, indexedChronicleData, recapReport, currencySymbol),
    [chapters, indexedChronicleData, recapReport, currencySymbol],
  );

  const enrichedChapters = useMemo<EnrichedChronicleChapter[]>(() => {
    if (!draft) return baseEnrichedChapters;
    let matched = false;
    const merged = baseEnrichedChapters.map((item) => {
      if (item.chapter.id !== draft.id) return item;
      matched = true;
      if (item.chapter.startDate === draft.startDate && item.chapter.endDate === draft.endDate) {
        return { ...item, chapter: draft };
      }
      return enrichIndexedChronicleChapter(
        draft,
        indexedChronicleData,
        recapReport,
        currencySymbol,
      );
    });
    return matched ? merged : baseEnrichedChapters;
  }, [baseEnrichedChapters, draft, indexedChronicleData, recapReport, currencySymbol]);

  const selectedEnriched = useMemo(
    () =>
      enrichedChapters.find((item) => item.chapter.id === selectedId) ??
      enrichedChapters[0] ??
      null,
    [enrichedChapters, selectedId],
  );

  // Sync editor draft when switching selected chapter or reloading persisted chapters,
  // without clobbering unsaved edits made to the same chapter before passive effects flush.
  useEffect(() => {
    const active = chapters.find((c) => c.id === selectedId) ?? chapters[0] ?? null;
    if (dirtyRef.current && active && draftIdRef.current === active.id) {
      setDraft((prev) =>
        prev && prev.id === active.id && prev.sortOrder !== active.sortOrder
          ? { ...prev, sortOrder: active.sortOrder }
          : prev,
      );
      return;
    }
    draftIdRef.current = active?.id ?? null;
    setDraft(active);
    dirtyRef.current = false;
    setSaveState('saved');
  }, [selectedId, chapters]);

  // Apply queued focus target after chapter deletion commits to the DOM (WCAG 2.2 SC 2.4.3)
  useEffect(() => {
    const pending = pendingDeleteFocusRef.current;
    if (!pending || loading) return;
    pendingDeleteFocusRef.current = null;
    if (pending.kind === 'chapter') {
      const targetButton = chapterButtonRefs.current.get(pending.id);
      if (targetButton) {
        targetButton.focus();
        return;
      }
    }
    addChapterButtonRef.current?.focus();
  }, [enrichedChapters, loading]);

  const persistChapter = useCallback(
    async (chapterToSave: ChronicleChapter) => {
      setSaveState('saving');
      const stamped: ChronicleChapter = {
        ...chapterToSave,
        updatedAt: new Date().toISOString(),
      };
      const ok = await chronicleStorage.putChapter(stamped);
      if (ok) {
        setChapters((prev) => prev.map((c) => (c.id === stamped.id ? stamped : c)));
        dirtyRef.current = false;
        setSaveState('saved');
      } else {
        setSaveState('dirty');
        feedback.error('Could not save chapter in browser storage.');
      }
      return ok;
    },
    [chronicleStorage],
  );

  const handleSelectChapter = async (nextId: string) => {
    if (nextId === selectedId) return;
    if (draft && dirtyRef.current) {
      await persistChapter(draft);
    }
    setSelectedId(nextId);
  };

  const handleAddChapter = async () => {
    if (draft && dirtyRef.current) {
      await persistChapter(draft);
    }
    const sortedSnapDates = snapshots
      .map((s) => s.inGameDate)
      .filter((d) => Boolean(d && d !== '--'))
      .sort((a, b) => parseSaveDateMs(a) - parseSaveDateMs(b));
    const defaultStart =
      chapters.length === 0 && sortedSnapDates.length > 0
        ? sortedSnapDates[0]
        : saveDate !== '--'
          ? saveDate
          : '';
    const defaultEnd = saveDate !== '--' ? saveDate : '';

    const created = createDraftChronicleChapter({
      clubName,
      existingCount: chapters.length,
      defaultStartDate: defaultStart,
      defaultEndDate: defaultEnd,
    });
    const ok = await chronicleStorage.putChapter(created);
    if (ok) {
      setChapters((prev) => [...prev, created]);
      setSelectedId(created.id);
      draftIdRef.current = created.id;
      setDraft(created);
      dirtyRef.current = false;
      setSaveState('saved');
      feedback.success('Chapter added to Save Chronicle.');
    } else {
      feedback.error('Could not create chapter in browser storage.');
    }
  };

  const handleDeleteChapter = async (id: string) => {
    const previousChapters = effectiveChapters.map((c) => ({ ...c }));
    const deletedChapter = previousChapters.find((c) => c.id === id);
    const previousOrderIds = previousChapters.map((c) => c.id);
    const previousSelectedId = selectedId;

    const ok = await chronicleStorage.deleteChapter(id);
    if (!ok) {
      feedback.error('Could not delete chapter from browser storage.');
      return;
    }
    const renderedIds = enrichedChapters.map((item) => item.chapter.id);
    const deletedIndex = renderedIds.indexOf(id);
    const remainingIds = renderedIds.filter((cid) => cid !== id);
    const nextFocusChapterId =
      remainingIds.length > 0
        ? (remainingIds[deletedIndex] ?? remainingIds[deletedIndex - 1] ?? remainingIds[0] ?? null)
        : null;
    pendingDeleteFocusRef.current = nextFocusChapterId
      ? { kind: 'chapter', id: nextFocusChapterId }
      : { kind: 'add-button' };

    const remaining = chapters.filter((c) => c.id !== id);
    setChapters(remaining);
    if (selectedId === id) {
      setSelectedId(nextFocusChapterId ?? remaining[0]?.id ?? '');
    }
    if (!deletedChapter) {
      feedback.success('Chapter removed from Save Chronicle.');
      return;
    }
    const chapterLabel = deletedChapter.title.trim() || 'Untitled Chapter';
    let undone = false;
    feedback.undo(`Removed chapter "${chapterLabel}" from Save Chronicle.`, async () => {
      if (undone) return;
      undone = true;
      const restored = await chronicleStorage.putChapter(deletedChapter);
      if (!restored) {
        feedback.error('Could not restore chapter in browser storage.');
        return;
      }
      const reordered = await chronicleStorage.saveChaptersOrder(clubName, previousOrderIds);
      if (!reordered) {
        feedback.error('Chapter restored, but original order could not be saved.');
      }
      setChapters((prev) => {
        const byId = new Map(prev.map((c) => [c.id, c]));
        byId.set(deletedChapter.id, deletedChapter);
        const ordered: ChronicleChapter[] = [];
        for (const orderId of previousOrderIds) {
          const found = byId.get(orderId);
          if (found) {
            ordered.push(found);
            byId.delete(orderId);
          }
        }
        for (const extra of byId.values()) {
          ordered.push(extra);
        }
        return ordered.map((c, index) => ({ ...c, sortOrder: index }));
      });
      setSelectedId(previousSelectedId);
    });
  };

  const handleMoveChapter = async (id: string, direction: -1 | 1) => {
    const idx = chapters.findIndex((c) => c.id === id);
    const targetIdx = idx + direction;
    if (idx < 0 || targetIdx < 0 || targetIdx >= chapters.length) return;
    let baseChapters = chapters;
    if (draft && dirtyRef.current) {
      const saved = await persistChapter(draft);
      if (!saved) return;
      const savedDraft: ChronicleChapter = { ...draft, updatedAt: new Date().toISOString() };
      baseChapters = chapters.map((c) => (c.id === savedDraft.id ? savedDraft : c));
    }
    const reordered = [...baseChapters];
    const [moved] = reordered.splice(idx, 1);
    reordered.splice(targetIdx, 0, moved);
    const withOrder = reordered.map((c, index) => ({ ...c, sortOrder: index }));
    setChapters(withOrder);
    const ok = await chronicleStorage.saveChaptersOrder(
      clubName,
      withOrder.map((c) => c.id),
    );
    if (!ok) {
      feedback.error('Could not save chapter order.');
    }
  };

  const updateDraftField = <K extends keyof ChronicleChapter>(
    key: K,
    value: ChronicleChapter[K],
  ) => {
    setDraft((prev) => (prev ? { ...prev, [key]: value } : prev));
    dirtyRef.current = true;
    setSaveState('dirty');
  };

  const dateValidation = useMemo(() => {
    if (!draft) {
      return {
        startError: null as string | null,
        endError: null as string | null,
        rangeError: null as string | null,
      };
    }
    const startRaw = draft.startDate.trim();
    const endRaw = draft.endDate.trim();
    const startMs = startRaw ? parseSaveDateMs(startRaw) : 0;
    const endMs = endRaw ? parseSaveDateMs(endRaw) : 0;
    const startError =
      startRaw && startMs === 0 ? 'Use DD/MM/YYYY or YYYY-MM-DD (e.g. 01/08/2026).' : null;
    const endError =
      endRaw && endMs === 0 ? 'Use DD/MM/YYYY or YYYY-MM-DD (e.g. 18/05/2027).' : null;
    const rangeError =
      !startError && !endError && startMs > 0 && endMs > 0 && startMs > endMs
        ? 'Start date must be on or before end date.'
        : null;
    return { startError, endError, rangeError };
  }, [draft]);

  const startDateInvalid = Boolean(dateValidation.startError || dateValidation.rangeError);
  const endDateInvalid = Boolean(dateValidation.endError || dateValidation.rangeError);
  const startDateDescribedBy =
    [
      dateValidation.startError ? 'chronicle-chapter-start-error' : null,
      dateValidation.rangeError ? 'chronicle-chapter-date-range-error' : null,
    ]
      .filter(Boolean)
      .join(' ') || undefined;
  const endDateDescribedBy =
    [
      dateValidation.endError ? 'chronicle-chapter-end-error' : null,
      dateValidation.rangeError ? 'chronicle-chapter-date-range-error' : null,
    ]
      .filter(Boolean)
      .join(' ') || undefined;

  const canExport = enrichedChapters.length > 0 || recapReport.hasData;
  const exportDisabledTitle =
    'Add a chapter or load a save with squad or match data to export a chronicle.';

  const handleExportHtml = () => {
    if (!canExport) return;
    const html = buildSaveChronicleHtml({
      clubName,
      saveDate,
      chapters: enrichedChapters,
      recap: recapReport.hasData ? recapReport : null,
    });
    const filename = buildChronicleExportFilename(clubName, saveDate, 'save-chronicle', 'html');
    const ok = downloadTextFile(filename, html, 'text/html');
    if (ok) {
      captureEvent('report_exported', { report_kind: 'save_chronicle', format: 'html' });
      feedback.success('Save Chronicle HTML exported.');
    } else {
      feedback.error('Could not export the Save Chronicle HTML in this browser.');
    }
  };

  const handleExportMarkdown = () => {
    if (!canExport) return;
    const markdown = buildSaveChronicleMarkdown({
      clubName,
      saveDate,
      chapters: enrichedChapters,
      recap: recapReport.hasData ? recapReport : null,
    });
    const filename = buildChronicleExportFilename(clubName, saveDate, 'save-chronicle', 'md');
    const ok = downloadTextFile(filename, markdown, 'text/markdown');
    if (ok) {
      captureEvent('report_exported', { report_kind: 'save_chronicle', format: 'markdown' });
      feedback.success('Save Chronicle Markdown exported.');
    } else {
      feedback.error('Could not export the Save Chronicle Markdown in this browser.');
    }
  };

  return (
    <section
      aria-label="Save Chronicle"
      className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-4 space-y-4"
    >
      {/* Chronicle Header Toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="w-1.5 h-5 rounded-full bg-sky-500 shrink-0" aria-hidden="true" />
          <SectionHeading level={2} scale="section" className="text-sky-700 dark:text-sky-300">
            Save Chronicle
          </SectionHeading>
          <StatusBadge tone="neutral">
            {chapters.length} {chapters.length === 1 ? 'Chapter' : 'Chapters'}
          </StatusBadge>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            ref={addChapterButtonRef}
            type="button"
            onClick={() => void handleAddChapter()}
            className="min-h-[44px] desktop-shell:min-h-[36px] px-3 py-2 rounded-lg border border-sky-500/40 bg-sky-500/15 text-sky-700 dark:text-sky-300 hover:bg-sky-500/25 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Add Chapter</span>
          </button>
          <button
            type="button"
            onClick={handleExportHtml}
            disabled={!canExport}
            title={canExport ? undefined : exportDisabledTitle}
            className="min-h-[44px] desktop-shell:min-h-[36px] px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-100 hover:border-sky-500/60 disabled:opacity-50 disabled:cursor-not-allowed text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 text-sky-500 dark:text-sky-400" aria-hidden="true" />
            <span>Export Chronicle HTML</span>
          </button>
          <button
            type="button"
            onClick={handleExportMarkdown}
            disabled={!canExport}
            title={canExport ? undefined : exportDisabledTitle}
            className="min-h-[44px] desktop-shell:min-h-[36px] px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-100 hover:border-sky-500/60 disabled:opacity-50 disabled:cursor-not-allowed text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
          >
            <FileText
              className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400"
              aria-hidden="true"
            />
            <span>Export Markdown</span>
          </button>
        </div>
      </div>

      {loading ? (
        <p className="type-body text-slate-500 dark:text-slate-400">Loading Save Chronicle…</p>
      ) : enrichedChapters.length === 0 ? (
        <div className="surface-recessed rounded-xl border border-slate-200 dark:border-slate-800 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
              <BookOpen
                className="w-4 h-4 text-sky-500 dark:text-sky-400 shrink-0"
                aria-hidden="true"
              />
              <span>Write your club&apos;s story chapter by chapter</span>
            </div>
            <p className="type-body text-slate-600 dark:text-slate-400">
              Chapters stay in local browser storage and never modify your .fm save.{' '}
              {snapshots.length <= 1
                ? 'You can draft your first chapter now and export a recap even with a single synced snapshot.'
                : `You have ${snapshots.length} saved checkpoints ready to track milestones and transfers.`}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void handleAddChapter()}
            className="min-h-[44px] desktop-shell:min-h-[36px] px-3 py-2 rounded-lg border border-sky-500/40 bg-sky-500/15 text-sky-700 dark:text-sky-300 hover:bg-sky-500/25 text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Start First Chapter</span>
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* Left Column: Chapter Timeline (42%) */}
          <section className="lg:col-span-5 space-y-3" aria-label="Chapter timeline">
            {enrichedChapters.map((item, index) => {
              const isSelected = item.chapter.id === selectedEnriched?.chapter.id;
              return (
                <article
                  key={item.chapter.id}
                  className={`rounded-xl border transition-colors ${
                    isSelected
                      ? 'border-sky-500 bg-sky-50/50 dark:bg-slate-800/70 p-4'
                      : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 hover:border-sky-500/50 p-3'
                  }`}
                >
                  <button
                    ref={(node) => {
                      if (node) {
                        chapterButtonRefs.current.set(item.chapter.id, node);
                      } else {
                        chapterButtonRefs.current.delete(item.chapter.id);
                      }
                    }}
                    type="button"
                    onClick={() => void handleSelectChapter(item.chapter.id)}
                    aria-pressed={isSelected}
                    className="w-full min-h-[44px] desktop-shell:min-h-[36px] py-1 desktop-shell:py-0 text-left cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 rounded-lg"
                  >
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <span className="font-mono type-meta uppercase text-sky-700 dark:text-sky-300 truncate">
                        {item.chapter.kicker || `Chapter ${index + 1}`}
                      </span>
                      <span className="font-mono type-meta text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                        {item.dateRangeLabel}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {item.chapter.title || 'Untitled Chapter'}
                      </span>
                      {!isSelected && (
                        <ChevronDown
                          className="w-4 h-4 text-slate-400 shrink-0"
                          aria-hidden="true"
                        />
                      )}
                    </div>
                  </button>

                  {isSelected && (
                    <div className="mt-2 space-y-3">
                      {item.chapter.pullQuote.trim() && (
                        <p className="type-body italic text-slate-600 dark:text-slate-300 border-l-2 border-sky-500/60 pl-3">
                          &ldquo;{item.chapter.pullQuote.trim()}&rdquo;
                        </p>
                      )}

                      {item.milestones.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {item.milestones.map((m) => (
                            <StatusBadge key={m.id} tone={MILESTONE_TONE_TO_SEMANTIC[m.tone]}>
                              {m.label}
                            </StatusBadge>
                          ))}
                        </div>
                      )}

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-slate-700/70">
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void handleMoveChapter(item.chapter.id, -1)}
                            disabled={index === 0}
                            aria-label={`Move ${item.chapter.title || 'chapter'} up`}
                            className="min-h-[44px] min-w-[44px] desktop-shell:min-h-[32px] desktop-shell:min-w-[32px] px-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 disabled:opacity-40 inline-flex items-center justify-center cursor-pointer disabled:cursor-not-allowed"
                          >
                            <ArrowUp className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleMoveChapter(item.chapter.id, 1)}
                            disabled={index === enrichedChapters.length - 1}
                            aria-label={`Move ${item.chapter.title || 'chapter'} down`}
                            className="min-h-[44px] min-w-[44px] desktop-shell:min-h-[32px] desktop-shell:min-w-[32px] px-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 disabled:opacity-40 inline-flex items-center justify-center cursor-pointer disabled:cursor-not-allowed"
                          >
                            <ArrowDown className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleDeleteChapter(item.chapter.id)}
                          aria-label={`Delete ${item.chapter.title || 'chapter'}`}
                          className="min-h-[44px] desktop-shell:min-h-[32px] px-3 rounded-lg border border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300 hover:bg-rose-500/20 text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Delete</span>
                        </button>
                      </div>
                    </div>
                  )}
                </article>
              );
            })}
          </section>

          {/* Right Column: Chapter Editor & Save Milestones (58%) */}
          {draft && selectedEnriched && (
            <div className="lg:col-span-7 space-y-3">
              {/* Chapter Editor Form */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-2">
                  <SectionHeading level={3} scale="card" className="text-sky-700 dark:text-sky-300">
                    Chapter Editor — {draft.title || 'Untitled Chapter'}
                  </SectionHeading>
                  <div className="flex items-center gap-2">
                    <StatusBadge
                      live
                      tone={
                        saveState === 'saved'
                          ? 'positive'
                          : saveState === 'saving'
                            ? 'info'
                            : 'warning'
                      }
                    >
                      {saveState === 'saved'
                        ? 'Saved'
                        : saveState === 'saving'
                          ? 'Saving…'
                          : 'Unsaved'}
                    </StatusBadge>
                    <button
                      type="button"
                      onClick={() => void persistChapter(draft)}
                      className="min-h-[44px] desktop-shell:min-h-[32px] px-3 py-1 rounded-lg border border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/25 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Save className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Save Chapter</span>
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="sm:col-span-2">
                    <label
                      htmlFor="chronicle-chapter-title"
                      className="block type-label uppercase text-slate-600 dark:text-slate-400 mb-1"
                    >
                      Title
                    </label>
                    <input
                      id="chronicle-chapter-title"
                      type="text"
                      value={draft.title}
                      onChange={(e) => updateDraftField('title', e.target.value)}
                      onBlur={() => {
                        if (dirtyRef.current) void persistChapter(draft);
                      }}
                      placeholder="e.g. The Youth Reset"
                      className="w-full min-h-[44px] desktop-shell:min-h-[36px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-base desktop-shell:text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-sky-500"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="chronicle-chapter-kicker"
                      className="block type-label uppercase text-slate-600 dark:text-slate-400 mb-1"
                    >
                      Kicker
                    </label>
                    <input
                      id="chronicle-chapter-kicker"
                      type="text"
                      value={draft.kicker}
                      onChange={(e) => updateDraftField('kicker', e.target.value)}
                      onBlur={() => {
                        if (dirtyRef.current) void persistChapter(draft);
                      }}
                      placeholder="e.g. 2026/27 · Rebuild"
                      className="w-full min-h-[44px] desktop-shell:min-h-[36px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 font-mono text-base desktop-shell:text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-sky-500"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label
                        htmlFor="chronicle-chapter-start"
                        className="block type-label uppercase text-slate-600 dark:text-slate-400 mb-1"
                      >
                        Start Date
                      </label>
                      <input
                        id="chronicle-chapter-start"
                        type="text"
                        value={draft.startDate}
                        aria-invalid={startDateInvalid ? 'true' : undefined}
                        aria-describedby={startDateDescribedBy}
                        onChange={(e) => updateDraftField('startDate', e.target.value)}
                        onBlur={() => {
                          if (dirtyRef.current) void persistChapter(draft);
                        }}
                        placeholder="DD/MM/YYYY or YYYY-MM-DD"
                        className={`w-full min-h-[44px] desktop-shell:min-h-[36px] rounded-lg border bg-white dark:bg-slate-900 px-3 py-2 font-mono text-base desktop-shell:text-xs text-slate-900 dark:text-slate-100 tabular-nums focus:outline-none ${
                          startDateInvalid
                            ? 'border-rose-500 dark:border-rose-400 focus:border-rose-500'
                            : 'border-slate-300 dark:border-slate-700 focus:border-sky-500'
                        }`}
                      />
                      {dateValidation.startError && (
                        <p
                          id="chronicle-chapter-start-error"
                          role="alert"
                          className="mt-1 text-xs text-rose-700 dark:text-rose-300"
                        >
                          {dateValidation.startError}
                        </p>
                      )}
                    </div>
                    <div>
                      <label
                        htmlFor="chronicle-chapter-end"
                        className="block type-label uppercase text-slate-600 dark:text-slate-400 mb-1"
                      >
                        End Date
                      </label>
                      <input
                        id="chronicle-chapter-end"
                        type="text"
                        value={draft.endDate}
                        aria-invalid={endDateInvalid ? 'true' : undefined}
                        aria-describedby={endDateDescribedBy}
                        onChange={(e) => updateDraftField('endDate', e.target.value)}
                        onBlur={() => {
                          if (dirtyRef.current) void persistChapter(draft);
                        }}
                        placeholder="DD/MM/YYYY or YYYY-MM-DD"
                        className={`w-full min-h-[44px] desktop-shell:min-h-[36px] rounded-lg border bg-white dark:bg-slate-900 px-3 py-2 font-mono text-base desktop-shell:text-xs text-slate-900 dark:text-slate-100 tabular-nums focus:outline-none ${
                          endDateInvalid
                            ? 'border-rose-500 dark:border-rose-400 focus:border-rose-500'
                            : 'border-slate-300 dark:border-slate-700 focus:border-sky-500'
                        }`}
                      />
                      {dateValidation.endError && (
                        <p
                          id="chronicle-chapter-end-error"
                          role="alert"
                          className="mt-1 text-xs text-rose-700 dark:text-rose-300"
                        >
                          {dateValidation.endError}
                        </p>
                      )}
                    </div>
                  </div>
                  {dateValidation.rangeError && (
                    <p
                      id="chronicle-chapter-date-range-error"
                      role="alert"
                      className="text-xs text-rose-700 dark:text-rose-300"
                    >
                      {dateValidation.rangeError}
                    </p>
                  )}
                </div>

                <div>
                  <label
                    htmlFor="chronicle-chapter-quote"
                    className="block type-label uppercase text-slate-600 dark:text-slate-400 mb-1"
                  >
                    Pull Quote
                  </label>
                  <input
                    id="chronicle-chapter-quote"
                    type="text"
                    value={draft.pullQuote}
                    onChange={(e) => updateDraftField('pullQuote', e.target.value)}
                    onBlur={() => {
                      if (dirtyRef.current) void persistChapter(draft);
                    }}
                    placeholder="Memorable line from this era of your save…"
                    className="w-full min-h-[44px] desktop-shell:min-h-[36px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 italic text-base desktop-shell:text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-sky-500"
                  />
                </div>

                <div>
                  <label
                    htmlFor="chronicle-chapter-body"
                    className="block type-label uppercase text-slate-600 dark:text-slate-400 mb-1"
                  >
                    Narrative
                  </label>
                  <textarea
                    id="chronicle-chapter-body"
                    rows={4}
                    value={draft.body}
                    onChange={(e) => updateDraftField('body', e.target.value)}
                    onBlur={() => {
                      if (dirtyRef.current) void persistChapter(draft);
                    }}
                    placeholder="Document tactical shifts, academy breakthroughs, title races, and turning points…"
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-base desktop-shell:text-xs text-slate-900 dark:text-slate-100 leading-relaxed focus:outline-none focus:border-sky-500"
                  />
                </div>
              </div>

              {/* Read-only Save Milestones Card */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Database
                      className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0"
                      aria-hidden="true"
                    />
                    <SectionHeading
                      level={3}
                      scale="card"
                      className="text-sky-700 dark:text-sky-300"
                    >
                      Save Milestones
                    </SectionHeading>
                  </div>
                  <span className="font-mono type-meta tabular-nums text-slate-500 dark:text-slate-400">
                    {selectedEnriched.latestSnapshotDate
                      ? `Saved Snapshot · ${selectedEnriched.latestSnapshotDate}`
                      : 'No snapshot matched in range'}
                  </span>
                </div>

                {/* Snapshot Metrics */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3">
                  <div>
                    <div className="type-label uppercase text-slate-500 dark:text-slate-400">
                      League Finish
                    </div>
                    <div className="mt-1 font-mono text-sm font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                      {selectedEnriched.leagueFinish
                        ? `${formatOrdinalPosition(selectedEnriched.leagueFinish.position)}${
                            selectedEnriched.leagueFinish.points !== null
                              ? ` · ${selectedEnriched.leagueFinish.points} pts`
                              : ''
                          }`
                        : MISSING_VALUE}
                    </div>
                  </div>
                  <div>
                    <div className="type-label uppercase text-slate-500 dark:text-slate-400">
                      Goals For / Ag
                    </div>
                    <div className="mt-1 font-mono text-sm font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                      {selectedEnriched.record.played > 0
                        ? `${selectedEnriched.record.goalsFor} : ${selectedEnriched.record.goalsAgainst}`
                        : MISSING_VALUE}
                    </div>
                  </div>
                  <div>
                    <div className="type-label uppercase text-slate-500 dark:text-slate-400">
                      Clean Sheets
                    </div>
                    <div className="mt-1 font-mono text-sm font-semibold text-emerald-600 dark:text-emerald-300 tabular-nums">
                      {selectedEnriched.record.played > 0
                        ? selectedEnriched.record.cleanSheets
                        : MISSING_VALUE}
                    </div>
                  </div>
                </div>

                {/* Key Arrivals & Departures (Star ratings only, zero raw CA/PA) */}
                {selectedEnriched.arrivals.length > 0 || selectedEnriched.departures.length > 0 ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 space-y-1.5">
                      <div className="type-label uppercase text-emerald-700 dark:text-emerald-300">
                        Key Arrivals
                      </div>
                      {selectedEnriched.arrivals.length > 0 ? (
                        selectedEnriched.arrivals.slice(0, 5).map((player) => (
                          <div
                            key={`${player.name}-${player.position}`}
                            className="flex items-center justify-between gap-2 text-xs"
                          >
                            <span className="text-slate-800 dark:text-slate-100 truncate">
                              {player.name}
                              {player.marketValueLabel ? ` (${player.marketValueLabel})` : ''}
                            </span>
                            <span className="font-mono type-meta text-amber-600 dark:text-amber-300 tabular-nums shrink-0">
                              {player.abilityStars}
                            </span>
                          </div>
                        ))
                      ) : (
                        <p className="type-body text-slate-500 dark:text-slate-400">
                          No new arrivals in range.
                        </p>
                      )}
                    </div>

                    <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 space-y-1.5">
                      <div className="type-label uppercase text-slate-600 dark:text-slate-400">
                        Key Departures
                      </div>
                      {selectedEnriched.departures.length > 0 ? (
                        selectedEnriched.departures.slice(0, 5).map((player) => (
                          <div
                            key={`${player.name}-${player.position}`}
                            className="flex items-center justify-between gap-2 text-xs"
                          >
                            <span className="text-slate-800 dark:text-slate-100 truncate">
                              {player.name}
                              {player.marketValueLabel ? ` (${player.marketValueLabel})` : ''}
                            </span>
                            <span className="font-mono type-meta text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                              {player.abilityStars}
                            </span>
                          </div>
                        ))
                      ) : (
                        <p className="type-body text-slate-500 dark:text-slate-400">
                          No departures in range.
                        </p>
                      )}
                    </div>
                  </div>
                ) : (
                  <p className="type-body text-slate-500 dark:text-slate-400">
                    Sync at least two saves within this chapter&apos;s date range to track squad
                    arrivals, departures, league swings, and bank balance changes automatically.
                  </p>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
};
