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
  enrichChronicleChapters,
  formatOrdinal,
  indexChronicleData,
  type ChronicleMilestoneTone,
  type EnrichedChronicleChapter,
} from '../utils/saveChronicle';
import { buildSeasonRecapReport, type SeasonRecapLeagueSnapshot } from '../utils/seasonRecapAwards';
import { feedback } from '../utils/feedbackBus';
import { captureEvent, reportWorkflowFailure } from '../utils/telemetry';
import { MISSING_VALUE } from '../utils/formatting';
import { parseSaveDateMs } from '../utils/saveJourneyTimeline';
import { SectionHeading } from './ui/SectionHeading';
import { StatusBadge } from './ui/StatusBadge';
import { createRetryableLazy } from '../utils/lazyModuleCache';
import { InlineLazyFallback, LazyBoundary } from './LazyBoundary';

const BestXiPitchCard = createRetryableLazy(() =>
  import('./BestXiPitchCard').then((m) => ({ default: m.BestXiPitchCard })),
);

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

const reportChronicleStorageFailure = (
  stage: string,
  operation: 'put' | 'delete' | 'restore' | 'reorder',
) =>
  reportWorkflowFailure({
    scope: 'save_chronicle.storage',
    stage,
    message: `Save chronicle ${stage} failed in browser storage`,
    event: {
      name: 'storage_write_failed',
      properties: { store: 'save_chronicle', operation },
    },
  });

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

  const loadData = useCallback(
    async (snapshotsOnly = false) => {
      const requestId = ++loadRequestIdRef.current;
      const scope = (loaded: SaveHistoryPoint[]) => {
        if (chronicleStorage.isDemoMode) return [];
        const target = normalizeChronicleClubScope(clubName);
        return loaded.filter((snap) => normalizeChronicleClubScope(snap.clubName || '') === target);
      };
      if (snapshotsOnly) {
        const loadedSnapshots = await chronicleStorage.listHistoryPoints();
        if (requestId !== loadRequestIdRef.current) return;
        setSnapshots(scope(loadedSnapshots));
        return;
      }
      setLoading(true);
      const [loadedChapters, loadedSnapshots] = await Promise.all([
        chronicleStorage.listChapters(clubName),
        chronicleStorage.listHistoryPoints(),
      ]);
      if (requestId !== loadRequestIdRef.current) return;
      setChapters(loadedChapters);
      setSnapshots(scope(loadedSnapshots));
      setSelectedId((prev) =>
        prev && loadedChapters.some((c) => c.id === prev) ? prev : (loadedChapters[0]?.id ?? ''),
      );
      setLoading(false);
    },
    [clubName, chronicleStorage],
  );

  useEffect(() => {
    void loadData();
  }, [loadData, refreshToken, chronicleStorage.sessionResetNonce]);

  useEffect(() => {
    if (chronicleStorage.isDemoMode) return;
    let active = true;
    let unsubChronicle: (() => void) | null = null;
    let unsubSnapshots: (() => void) | null = null;
    void import('../services/crossTabSync')
      .then(({ subscribeCrossTabStore }) => {
        if (!active) return;
        unsubChronicle = subscribeCrossTabStore('chronicleChapters', () => {
          if (!active || dirtyRef.current) return;
          void loadData();
        });
        unsubSnapshots = subscribeCrossTabStore('snapshotHistory', () => {
          if (!active) return;
          void loadData(dirtyRef.current);
        });
      })
      .catch(() => {
        // Non-fatal if cross-tab coordinator chunk fails to load
      });
    return () => {
      active = false;
      unsubChronicle?.();
      unsubSnapshots?.();
    };
  }, [chronicleStorage.isDemoMode, loadData]);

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
        includeDetailedGrades: false,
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

  const indexedChronicleData = useMemo(
    () => indexChronicleData(clubName, snapshots, matches),
    [clubName, snapshots, matches],
  );

  const enrichWithIndex = useCallback(
    (list: ReadonlyArray<ChronicleChapter>) =>
      enrichChronicleChapters({
        chapters: list,
        recapReport,
        currencySymbol,
        indexed: indexedChronicleData,
      }),
    [recapReport, currencySymbol, indexedChronicleData],
  );

  const baseEnrichedChapters = useMemo<EnrichedChronicleChapter[]>(
    () => enrichWithIndex(chapters),
    [enrichWithIndex, chapters],
  );

  const enrichedChapters = useMemo<EnrichedChronicleChapter[]>(() => {
    const idx = draft ? baseEnrichedChapters.findIndex((i) => i.chapter.id === draft.id) : -1;
    if (idx < 0 || !draft) return baseEnrichedChapters;
    const prev = baseEnrichedChapters[idx];
    const next = [...baseEnrichedChapters];
    next[idx] =
      prev.chapter.startDate === draft.startDate && prev.chapter.endDate === draft.endDate
        ? { ...prev, chapter: draft }
        : enrichWithIndex([draft])[0];
    return next;
  }, [baseEnrichedChapters, draft, enrichWithIndex]);

  const selectedEnriched =
    enrichedChapters.find((item) => item.chapter.id === selectedId) ?? enrichedChapters[0] ?? null;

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
        captureEvent('chronicle_chapter_saved', {
          has_notes: stamped.body.trim().length > 0,
          has_date_range: stamped.startDate.trim().length > 0 && stamped.endDate.trim().length > 0,
        });
        return stamped;
      }
      setSaveState('dirty');
      reportChronicleStorageFailure('save_chapter', 'put');
      feedback.error('Could not save chapter in browser storage.');
      return null;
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
    const earliestSnapDate = indexedChronicleData.sameClubSnapshots.find(
      (s) => s.item.inGameDate && s.item.inGameDate !== '--',
    )?.item.inGameDate;
    const defaultStart =
      chapters.length === 0 && earliestSnapDate
        ? earliestSnapDate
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
      captureEvent('chronicle_chapter_created', { chapter_count: chapters.length + 1 });
      feedback.success('Chapter added to Save Chronicle.');
    } else {
      reportChronicleStorageFailure('create_chapter', 'put');
      feedback.error('Could not create chapter in browser storage.');
    }
  };

  const handleDeleteChapter = async (id: string) => {
    const previousChapters = chapters.map((c) => ({ ...(draft && c.id === draft.id ? draft : c) }));
    const deletedChapter = previousChapters.find((c) => c.id === id);
    const previousOrderIds = previousChapters.map((c) => c.id);
    const previousSelectedId = selectedId;

    const ok = await chronicleStorage.deleteChapter(id);
    if (!ok) {
      reportChronicleStorageFailure('delete_chapter', 'delete');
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
    captureEvent('chronicle_chapter_deleted', { remaining_count: remaining.length });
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
        reportChronicleStorageFailure('undo_restore_chapter', 'restore');
        feedback.error('Could not restore chapter in browser storage.');
        return;
      }
      const reordered = await chronicleStorage.saveChaptersOrder(clubName, previousOrderIds);
      if (!reordered) {
        reportChronicleStorageFailure('undo_reorder_chapters', 'reorder');
        feedback.error('Chapter restored, but original order could not be saved.');
      }
      setChapters((prev) => {
        const byId = new Map(prev.map((c) => [c.id, c]));
        byId.set(deletedChapter.id, deletedChapter);
        const ordered = previousOrderIds.flatMap((oid) => {
          const c = byId.get(oid);
          return c ? (byId.delete(oid), [c]) : [];
        });
        return [...ordered, ...byId.values()].map((c, sortOrder) => ({ ...c, sortOrder }));
      });
      setSelectedId(previousSelectedId);
      captureEvent('chronicle_chapter_restored', { chapter_count: previousChapters.length });
    });
  };

  const handleMoveChapter = async (id: string, direction: -1 | 1) => {
    const idx = chapters.findIndex((c) => c.id === id);
    const targetIdx = idx + direction;
    if (idx < 0 || targetIdx < 0 || targetIdx >= chapters.length) return;
    let baseChapters = chapters;
    if (draft && dirtyRef.current) {
      const savedDraft = await persistChapter(draft);
      if (!savedDraft) return;
      baseChapters = chapters.map((c) => (c.id === savedDraft.id ? savedDraft : c));
    }
    const reordered = [...baseChapters];
    const [moved] = reordered.splice(idx, 1);
    reordered.splice(targetIdx, 0, moved);
    const withOrder = reordered.map((c, index) => ({ ...c, sortOrder: index }));
    const ok = await chronicleStorage.saveChaptersOrder(
      clubName,
      withOrder.map((c) => c.id),
    );
    if (!ok) {
      setChapters(baseChapters);
      reportChronicleStorageFailure('reorder_chapters', 'reorder');
      feedback.error('Could not save chapter order.');
    } else {
      setChapters(withOrder);
      captureEvent('chronicle_chapter_reordered', {
        direction: direction < 0 ? 'up' : 'down',
        chapter_count: withOrder.length,
      });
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
    const startRaw = draft?.startDate.trim() ?? '';
    const endRaw = draft?.endDate.trim() ?? '';
    const startMs = startRaw ? parseSaveDateMs(startRaw) : 0;
    const endMs = endRaw ? parseSaveDateMs(endRaw) : 0;
    const startError =
      startRaw && !startMs ? 'Use DD/MM/YYYY or YYYY-MM-DD (e.g. 01/08/2026).' : null;
    const endError = endRaw && !endMs ? 'Use DD/MM/YYYY or YYYY-MM-DD (e.g. 18/05/2027).' : null;
    const rangeError =
      !startError && !endError && startMs > 0 && endMs > 0 && startMs > endMs
        ? 'Start date must be on or before end date.'
        : null;
    return { startError, endError, rangeError };
  }, [draft]);

  const handleFieldBlur = () => {
    if (draft && dirtyRef.current) void persistChapter(draft);
  };

  const canExport = enrichedChapters.length > 0 || recapReport.hasData;
  const exportDisabledTitle =
    'Add a chapter or load a save with squad or match data to export a chronicle.';

  const [exportingFormat, setExportingFormat] = useState<'html' | 'markdown' | null>(null);
  const exportInFlightRef = useRef(false);

  const handleExport = async (format: 'html' | 'markdown') => {
    if (!canExport || exportInFlightRef.current) return;
    exportInFlightRef.current = true;
    setExportingFormat(format);
    const isHtml = format === 'html';
    const label = isHtml ? 'HTML' : 'Markdown';
    try {
      const [
        { buildChronicleExportFilename, buildSaveChronicleHtml, buildSaveChronicleMarkdown },
        { downloadTextFile },
      ] = await Promise.all([
        import('../utils/chronicleExport'),
        import('../utils/reportDelivery'),
      ]);
      const isDemoMode = chronicleStorage.isDemoMode;
      const payload = {
        clubName,
        saveDate,
        chapters: enrichedChapters,
        recap: recapReport.hasData ? recapReport : null,
        isDemoMode,
      };
      const content = isHtml
        ? buildSaveChronicleHtml(payload)
        : buildSaveChronicleMarkdown(payload);
      const filename = buildChronicleExportFilename(
        clubName,
        saveDate,
        'save-chronicle',
        isHtml ? 'html' : 'md',
        isDemoMode,
      );
      if (downloadTextFile(filename, content, isHtml ? 'text/html' : 'text/markdown')) {
        captureEvent('report_exported', { report_kind: 'save_chronicle', format });
        feedback.success(`Save Chronicle ${label} exported.`);
      } else {
        reportWorkflowFailure({
          scope: 'save_chronicle.export',
          stage: 'download',
          message: `Save Chronicle ${format} export failed`,
          context: { operation: 'save_chronicle', fileType: format },
          event: {
            name: 'report_export_failed',
            properties: { report_kind: 'save_chronicle', format, stage: 'download' },
          },
        });
        feedback.error(`Could not export the Save Chronicle ${label} in this browser.`);
      }
    } catch (error) {
      reportWorkflowFailure({
        scope: 'save_chronicle.export',
        stage: 'load_export_module',
        message: `Save Chronicle ${format} export failed`,
        error,
        context: { operation: 'save_chronicle', fileType: format },
        event: {
          name: 'report_export_failed',
          properties: { report_kind: 'save_chronicle', format, stage: 'download' },
        },
      });
      feedback.error(`Could not export the Save Chronicle ${label} in this browser.`);
    } finally {
      exportInFlightRef.current = false;
      setExportingFormat(null);
    }
  };

  const renderInputField = (
    id: string,
    label: string,
    field: 'title' | 'kicker' | 'pullQuote' | 'startDate' | 'endDate',
    placeholder: string,
    extraCls = '',
    wrapperCls?: string,
    dateErr?: string | null,
  ) => {
    const isDate = field === 'startDate' || field === 'endDate';
    const invalid = isDate && Boolean(dateErr || dateValidation.rangeError);
    const describedBy = isDate
      ? [
          dateErr && `${id}-error`,
          dateValidation.rangeError && 'chronicle-chapter-date-range-error',
        ]
          .filter(Boolean)
          .join(' ') || undefined
      : undefined;
    return (
      <div className={wrapperCls}>
        <label
          htmlFor={id}
          className="block type-label uppercase text-slate-600 dark:text-slate-400 mb-1"
        >
          {label}
        </label>
        <input
          id={id}
          type="text"
          value={draft![field]}
          aria-invalid={invalid ? 'true' : undefined}
          aria-describedby={describedBy}
          onChange={(e) => updateDraftField(field, e.target.value)}
          onBlur={handleFieldBlur}
          placeholder={placeholder}
          className={`w-full min-h-[44px] desktop-shell:min-h-[36px] rounded-lg border bg-white dark:bg-slate-900 px-3 py-2 ${extraCls}text-base desktop-shell:text-xs text-slate-900 dark:text-slate-100 focus:outline-none ${
            invalid
              ? 'border-rose-500 dark:border-rose-400 focus:border-rose-500'
              : 'border-slate-300 dark:border-slate-700 focus:border-sky-500'
          }`}
        />
        {dateErr && (
          <p
            id={`${id}-error`}
            role="alert"
            className="mt-1 text-xs text-rose-700 dark:text-rose-300"
          >
            {dateErr}
          </p>
        )}
      </div>
    );
  };

  const renderTransferCard = (
    title: string,
    titleCls: string,
    list: EnrichedChronicleChapter['arrivals'],
    starCls: string,
    emptyText: string,
  ) => (
    <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 space-y-1.5">
      <div className={`type-label uppercase ${titleCls}`}>{title}</div>
      {list.length > 0 ? (
        list.slice(0, 5).map((player) => (
          <div
            key={`${player.name}-${player.position}`}
            className="flex items-center justify-between gap-2 text-xs"
          >
            <span className="text-slate-800 dark:text-slate-100 truncate">
              {player.name}
              {player.marketValueLabel ? ` (${player.marketValueLabel})` : ''}
            </span>
            <span className={`font-mono type-meta ${starCls} tabular-nums shrink-0`}>
              {player.abilityStars}
            </span>
          </div>
        ))
      ) : (
        <p className="type-body text-slate-500 dark:text-slate-400">{emptyText}</p>
      )}
    </div>
  );

  const renderExportBtn = (format: 'html' | 'markdown', label: string, icon: React.ReactNode) => (
    <button
      type="button"
      onClick={() => void handleExport(format)}
      disabled={!canExport || exportingFormat !== null}
      aria-busy={exportingFormat === format}
      title={canExport ? undefined : exportDisabledTitle}
      className="min-h-[44px] desktop-shell:min-h-[36px] px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-100 hover:border-sky-500/60 disabled:opacity-50 disabled:cursor-not-allowed text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
    >
      {icon}
      <span>{label}</span>
    </button>
  );

  const renderMoveBtn = (
    id: string,
    dir: -1 | 1,
    disabled: boolean,
    label: string,
    icon: React.ReactNode,
  ) => (
    <button
      type="button"
      onClick={() => void handleMoveChapter(id, dir)}
      disabled={disabled}
      aria-label={label}
      className="min-h-[44px] min-w-[44px] desktop-shell:min-h-[32px] desktop-shell:min-w-[32px] px-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 disabled:opacity-40 inline-flex items-center justify-center cursor-pointer disabled:cursor-not-allowed"
    >
      {icon}
    </button>
  );

  const renderAddBtn = (label: string, ref?: React.Ref<HTMLButtonElement>, extraCls = '') => (
    <button
      ref={ref}
      type="button"
      onClick={() => void handleAddChapter()}
      className={`min-h-[44px] desktop-shell:min-h-[36px] px-3 py-2 rounded-lg border border-sky-500/40 bg-sky-500/15 text-sky-700 dark:text-sky-300 hover:bg-sky-500/25 text-xs font-semibold inline-flex items-center gap-1.5 ${extraCls}cursor-pointer`}
    >
      <Plus className="w-3.5 h-3.5" aria-hidden="true" />
      <span>{label}</span>
    </button>
  );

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
          {renderAddBtn('Add Chapter', addChapterButtonRef)}
          {renderExportBtn(
            'html',
            'Export Chronicle HTML',
            <Download className="w-3.5 h-3.5 text-sky-500 dark:text-sky-400" aria-hidden="true" />,
          )}
          {renderExportBtn(
            'markdown',
            'Export Markdown',
            <FileText
              className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400"
              aria-hidden="true"
            />,
          )}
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
          {renderAddBtn('Start First Chapter', undefined, 'shrink-0 ')}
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
                          {renderMoveBtn(
                            item.chapter.id,
                            -1,
                            index === 0,
                            `Move ${item.chapter.title || 'chapter'} up`,
                            <ArrowUp className="w-3.5 h-3.5" aria-hidden="true" />,
                          )}
                          {renderMoveBtn(
                            item.chapter.id,
                            1,
                            index === enrichedChapters.length - 1,
                            `Move ${item.chapter.title || 'chapter'} down`,
                            <ArrowDown className="w-3.5 h-3.5" aria-hidden="true" />,
                          )}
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
                  {renderInputField(
                    'chronicle-chapter-title',
                    'Title',
                    'title',
                    'e.g. The Youth Reset',
                    '',
                    'sm:col-span-2',
                  )}
                  {renderInputField(
                    'chronicle-chapter-kicker',
                    'Kicker',
                    'kicker',
                    'e.g. 2026/27 · Rebuild',
                    'font-mono ',
                  )}
                </div>

                <div className="space-y-1.5">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {renderInputField(
                      'chronicle-chapter-start',
                      'Start Date',
                      'startDate',
                      'DD/MM/YYYY or YYYY-MM-DD',
                      'font-mono tabular-nums ',
                      undefined,
                      dateValidation.startError,
                    )}
                    {renderInputField(
                      'chronicle-chapter-end',
                      'End Date',
                      'endDate',
                      'DD/MM/YYYY or YYYY-MM-DD',
                      'font-mono tabular-nums ',
                      undefined,
                      dateValidation.endError,
                    )}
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

                {renderInputField(
                  'chronicle-chapter-quote',
                  'Pull Quote',
                  'pullQuote',
                  'Memorable line from this era of your save…',
                  'italic ',
                )}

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
                    onBlur={handleFieldBlur}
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
                  {(
                    [
                      [
                        'League Finish',
                        selectedEnriched.leagueFinish
                          ? `${formatOrdinal(selectedEnriched.leagueFinish.position)}${
                              selectedEnriched.leagueFinish.points !== null
                                ? ` · ${selectedEnriched.leagueFinish.points} pts`
                                : ''
                            }`
                          : MISSING_VALUE,
                        'text-slate-900 dark:text-slate-100',
                      ],
                      [
                        'Goals For / Ag',
                        selectedEnriched.record.played > 0
                          ? `${selectedEnriched.record.goalsFor} : ${selectedEnriched.record.goalsAgainst}`
                          : MISSING_VALUE,
                        'text-slate-900 dark:text-slate-100',
                      ],
                      [
                        'Clean Sheets',
                        selectedEnriched.record.played > 0
                          ? selectedEnriched.record.cleanSheets
                          : MISSING_VALUE,
                        'text-emerald-600 dark:text-emerald-300',
                      ],
                    ] as const
                  ).map(([label, val, cls]) => (
                    <div key={label}>
                      <div className="type-label uppercase text-slate-500 dark:text-slate-400">
                        {label}
                      </div>
                      <div className={`mt-1 font-mono text-sm font-semibold ${cls} tabular-nums`}>
                        {val}
                      </div>
                    </div>
                  ))}
                </div>

                {/* Chapter Best XI Pitch (gold markers for new arrivals) */}
                {selectedEnriched.bestXi && (
                  <LazyBoundary
                    scopeLabel="Chapter Best XI"
                    fallback={<InlineLazyFallback label="Chapter Best XI pitch" tall />}
                  >
                    <BestXiPitchCard
                      lineup={selectedEnriched.bestXi}
                      title="Chapter Best XI"
                      testId="chronicle-chapter-best-xi-pitch"
                    />
                  </LazyBoundary>
                )}

                {/* Key Arrivals & Departures (Star ratings only, zero raw CA/PA) */}
                {selectedEnriched.arrivals.length > 0 || selectedEnriched.departures.length > 0 ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {renderTransferCard(
                      'Key Arrivals',
                      'text-emerald-700 dark:text-emerald-300',
                      selectedEnriched.arrivals,
                      'text-amber-600 dark:text-amber-300',
                      'No new arrivals in range.',
                    )}
                    {renderTransferCard(
                      'Key Departures',
                      'text-slate-600 dark:text-slate-400',
                      selectedEnriched.departures,
                      'text-slate-500 dark:text-slate-400',
                      'No departures in range.',
                    )}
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
