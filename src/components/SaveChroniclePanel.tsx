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

import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  BookOpen,
  ChevronDown,
  ChevronRight,
  Database,
  Download,
  FileText,
  Plus,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import type { MatchLogEntry, PlayerRecord } from '../types/fm27';
import type { SemanticTone } from '../design/statusTokens';
import { useCurrency } from '../context/CurrencyContext';
import type { ChronicleChapter, SaveHistoryPoint } from '../services/saveCache';
import { normalizeChronicleClubScope } from '../utils/chronicleScope';
import { useChronicleStorage } from '../hooks/useChronicleStorage';
import { useInlineFocusHandoff } from '../hooks/useInlineFocusHandoff';
import { useSeasonRecapReport } from '../hooks/useSeasonRecapReport';
import {
  buildSaveChronicleExportPayload,
  createDraftChronicleChapter,
  enrichChronicleChapters,
  formatOrdinal,
  indexChronicleData,
  selectCareerClubSpells,
  type CareerClubSpell,
  type ChronicleMilestoneTone,
  type ChronicleScope,
  type EnrichedChronicleChapter,
} from '../utils/saveChronicle';
import type { SeasonRecapLeagueSnapshot } from '../utils/seasonRecapAwards';
import { subscribeCrossTabStore } from '../services/crossTabSync';
import { feedback } from '../utils/feedbackBus';
import { captureEvent, reportStorageWriteFailure, reportWorkflowFailure } from '../utils/telemetry';
import { MISSING_VALUE, formatDisplayDate } from '../utils/formatting';
import { parseSaveDateMs } from '../utils/saveJourneyTimeline';
import { FilterResultsStatus } from './ui/FilterResultsStatus';
import { SectionHeading } from './ui/SectionHeading';
import { StatusBadge } from './ui/StatusBadge';
import { ToggleButton } from './ToggleButton';
import { createRetryableLazy } from '../utils/lazyModuleCache';
import { InlineLazyFallback, LazyBoundary } from './LazyBoundary';

const BestXiPitchCard = createRetryableLazy(
  () => import('./BestXiPitchCard').then((m) => ({ default: m.BestXiPitchCard })),
  'SaveChroniclePanel:BestXiPitchCard',
);

export interface SaveChroniclePanelProps {
  clubName: string;
  saveDate: string;
  players: PlayerRecord[];
  matches: MatchLogEntry[];
  leagueStanding?: SeasonRecapLeagueSnapshot | null;
  bankBalance?: number | null;
  runwayLabel?: string | null;
  isFastSync?: boolean;
  refreshToken: string;
}

const MILESTONE_TONE_TO_SEMANTIC: Readonly<Record<ChronicleMilestoneTone, SemanticTone>> = {
  emerald: 'positive',
  sky: 'info',
  amber: 'warning',
  rose: 'critical',
  slate: 'neutral',
};

const isValidChronicleDate = (value?: string | null): value is string =>
  Boolean(value && value.trim() && value.trim() !== '--');

const reportChronicleStorageFailure = (
  stage: string,
  operation: 'put' | 'delete' | 'restore' | 'reorder',
) => reportStorageWriteFailure('save_chronicle', stage, operation);

export const SaveChroniclePanel: React.FC<SaveChroniclePanelProps> = ({
  clubName,
  saveDate,
  players,
  matches,
  leagueStanding,
  bankBalance,
  runwayLabel,
  isFastSync = false,
  refreshToken,
}) => {
  const { currencySymbol } = useCurrency();
  const roadToHereHeadingId = useId();
  const focusHandoff = useInlineFocusHandoff();
  const chronicleStorage = useChronicleStorage();
  const [allChapters, setAllChapters] = useState<ChronicleChapter[]>([]);
  const [allSnapshots, setAllSnapshots] = useState<SaveHistoryPoint[]>([]);
  const [chronicleScope, setChronicleScope] = useState<ChronicleScope>('club');
  const [selectedSpellId, setSelectedSpellId] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(true);
  const [saveState, setSaveState] = useState<'saved' | 'saving' | 'dirty'>('saved');
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState<boolean>(false);

  const [draft, setDraft] = useState<ChronicleChapter | null>(null);
  const draftIdRef = useRef<string | null>(null);
  const dirtyRef = useRef<boolean>(false);
  const pendingDraftsRef = useRef<Map<string, ChronicleChapter>>(new Map());
  const loadRequestIdRef = useRef<number>(0);
  const addChapterButtonRef = useRef<HTMLButtonElement | null>(null);
  const chapterButtonRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const pendingDeleteFocusRef = useRef<
    { kind: 'chapter'; id: string } | { kind: 'add-button' } | null
  >(null);

  const sessionKey = `${chronicleStorage.isDemoMode ? 'demo' : 'real'}::${chronicleStorage.sessionResetNonce}`;
  const sessionKeyRef = useRef<string>(sessionKey);
  sessionKeyRef.current = sessionKey;
  const lastSessionKeyRef = useRef<string>(sessionKey);

  const activeClubScope = useMemo(() => normalizeChronicleClubScope(clubName), [clubName]);

  const loadData = useCallback(
    async (snapshotsOnly = false) => {
      const requestId = ++loadRequestIdRef.current;
      const startSessionKey = sessionKeyRef.current;
      const filterSnapshots = (loaded: SaveHistoryPoint[]) =>
        chronicleStorage.isDemoMode ? [] : loaded;
      if (snapshotsOnly) {
        const loadedSnapshots = await chronicleStorage.listHistoryPoints();
        if (requestId !== loadRequestIdRef.current || sessionKeyRef.current !== startSessionKey) {
          return;
        }
        setAllSnapshots(filterSnapshots(loadedSnapshots));
        return;
      }
      setLoading(true);
      const [loadedChapters, loadedSnapshots] = await Promise.all([
        chronicleStorage.listAllChapters(),
        chronicleStorage.listHistoryPoints(),
      ]);
      if (requestId !== loadRequestIdRef.current || sessionKeyRef.current !== startSessionKey) {
        return;
      }
      setAllChapters(loadedChapters);
      setAllSnapshots(filterSnapshots(loadedSnapshots));
      setSelectedId((prev) => {
        if (prev && loadedChapters.some((c) => c.id === prev)) return prev;
        const firstClubChapter = loadedChapters.find((c) => c.clubScope === activeClubScope);
        return firstClubChapter?.id ?? loadedChapters[0]?.id ?? '';
      });
      setLoading(false);
    },
    [activeClubScope, chronicleStorage],
  );

  useEffect(() => {
    if (lastSessionKeyRef.current === sessionKey) return;
    lastSessionKeyRef.current = sessionKey;
    loadRequestIdRef.current += 1;
    pendingDraftsRef.current.clear();
    dirtyRef.current = false;
    draftIdRef.current = null;
    pendingDeleteFocusRef.current = null;
    setDraft(null);
    setSaveState('saved');
    setHasUnsavedChanges(false);
    setChronicleScope('club');
    setSelectedSpellId(null);
    setSelectedId('');
    setAllChapters([]);
    setAllSnapshots([]);
  }, [sessionKey]);

  useEffect(() => {
    void loadData();
  }, [loadData, refreshToken, chronicleStorage.sessionResetNonce]);

  useEffect(() => {
    if (chronicleStorage.isDemoMode) return;
    const unsubChronicle = subscribeCrossTabStore('chronicleChapters', () => {
      if (!dirtyRef.current) void loadData();
    });
    const unsubSnapshots = subscribeCrossTabStore('snapshotHistory', () => {
      void loadData(dirtyRef.current);
    });
    return () => {
      unsubChronicle();
      unsubSnapshots();
    };
  }, [chronicleStorage.isDemoMode, loadData]);

  useEffect(() => {
    if (!hasUnsavedChanges) return;
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!dirtyRef.current && pendingDraftsRef.current.size === 0) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [hasUnsavedChanges]);

  const recapReport = useSeasonRecapReport({
    clubName,
    saveDate,
    players,
    matches,
    leagueStanding,
    bankBalance,
    runwayLabel,
    currencySymbol,
    includeDetailedGrades: false,
    isFastSync: Boolean(isFastSync),
  });

  const careerSpells = useMemo<CareerClubSpell[]>(
    () => selectCareerClubSpells(allSnapshots, { activeClubName: clubName, currencySymbol }),
    [allSnapshots, clubName, currencySymbol],
  );

  const activeSpell = useMemo<CareerClubSpell | null>(
    () => (selectedSpellId ? (careerSpells.find((s) => s.id === selectedSpellId) ?? null) : null),
    [careerSpells, selectedSpellId],
  );

  const scopedChapters = useMemo<ChronicleChapter[]>(() => {
    if (chronicleScope === 'club') {
      return allChapters.filter((c) => c.clubScope === activeClubScope);
    }
    if (activeSpell) {
      return allChapters.filter((c) => c.clubScope === activeSpell.clubScope);
    }
    return allChapters;
  }, [allChapters, chronicleScope, activeClubScope, activeSpell]);

  const indexedChronicleData = useMemo(
    () => indexChronicleData(clubName, allSnapshots, matches),
    [clubName, allSnapshots, matches],
  );

  const enrichWithIndex = useCallback(
    (list: ReadonlyArray<ChronicleChapter>) =>
      enrichChronicleChapters({
        clubName,
        scope: chronicleScope,
        chapters: list,
        recapReport,
        currencySymbol,
        indexed: indexedChronicleData,
      }),
    [clubName, chronicleScope, recapReport, currencySymbol, indexedChronicleData],
  );

  const baseEnrichedChapters = useMemo<EnrichedChronicleChapter[]>(
    () => enrichWithIndex(scopedChapters),
    [enrichWithIndex, scopedChapters],
  );

  const enrichedChapters = useMemo<EnrichedChronicleChapter[]>(() => {
    const hasPending = pendingDraftsRef.current.size > 0;
    if (!draft && !hasPending) return baseEnrichedChapters;
    let changed = false;
    const next = baseEnrichedChapters.map((prev) => {
      const override =
        draft && draft.id === prev.chapter.id
          ? draft
          : pendingDraftsRef.current.get(prev.chapter.id);
      if (!override || override === prev.chapter) return prev;
      changed = true;
      return prev.chapter.startDate === override.startDate &&
        prev.chapter.endDate === override.endDate
        ? { ...prev, chapter: override }
        : enrichWithIndex([override])[0];
    });
    return changed ? next : baseEnrichedChapters;
  }, [baseEnrichedChapters, draft, enrichWithIndex]);

  const selectedEnriched =
    enrichedChapters.find((item) => item.chapter.id === selectedId) ?? enrichedChapters[0] ?? null;

  const activeClubSnapshotCount = indexedChronicleData.sameClubSnapshots.length;
  const displayedSnapshotCount =
    chronicleScope === 'all'
      ? activeSpell
        ? activeSpell.snapshotCount
        : allSnapshots.length
      : activeClubSnapshotCount;

  const totalUniqueClubs = useMemo(() => {
    const scopes = new Set<string>();
    for (const spell of careerSpells) scopes.add(spell.clubScope);
    for (const ch of allChapters) scopes.add(ch.clubScope);
    return scopes.size;
  }, [careerSpells, allChapters]);

  // Sync editor draft when switching selected chapter, scope, or reloading persisted chapters,
  // without clobbering unsaved edits made to the same chapter (or stashed drafts across scopes).
  useEffect(() => {
    const active = scopedChapters.find((c) => c.id === selectedId) ?? scopedChapters[0] ?? null;
    if (dirtyRef.current && active && draftIdRef.current === active.id) {
      setDraft((prev) =>
        prev && prev.id === active.id && prev.sortOrder !== active.sortOrder
          ? { ...prev, sortOrder: active.sortOrder }
          : prev,
      );
      return;
    }
    const stashed = active ? pendingDraftsRef.current.get(active.id) : undefined;
    if (stashed) {
      draftIdRef.current = stashed.id;
      setDraft(stashed);
      dirtyRef.current = true;
      setSaveState('dirty');
      setHasUnsavedChanges(true);
      return;
    }
    draftIdRef.current = active?.id ?? null;
    setDraft(active);
    dirtyRef.current = false;
    const hasPendingOther = pendingDraftsRef.current.size > 0;
    setSaveState(hasPendingOther ? 'dirty' : 'saved');
    setHasUnsavedChanges(hasPendingOther);
  }, [selectedId, scopedChapters]);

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
      const startSessionKey = sessionKeyRef.current;
      setSaveState('saving');
      const stamped: ChronicleChapter = {
        ...chapterToSave,
        updatedAt: new Date().toISOString(),
      };
      const ok = await chronicleStorage.putChapter(stamped);
      if (sessionKeyRef.current !== startSessionKey) return null;
      if (ok) {
        setAllChapters((prev) => prev.map((c) => (c.id === stamped.id ? stamped : c)));
        pendingDraftsRef.current.delete(stamped.id);
        if (draftIdRef.current === stamped.id) {
          dirtyRef.current = false;
        }
        const stillUnsaved = dirtyRef.current || pendingDraftsRef.current.size > 0;
        setSaveState(stillUnsaved ? 'dirty' : 'saved');
        setHasUnsavedChanges(stillUnsaved);
        captureEvent('chronicle_chapter_saved', {
          has_notes: stamped.body.trim().length > 0,
          has_date_range: stamped.startDate.trim().length > 0 && stamped.endDate.trim().length > 0,
        });
        return stamped;
      }
      pendingDraftsRef.current.set(chapterToSave.id, chapterToSave);
      setSaveState('dirty');
      setHasUnsavedChanges(true);
      reportChronicleStorageFailure('save_chapter', 'put');
      feedback.error('Could not save chapter in browser storage.');
      return null;
    },
    [chronicleStorage],
  );

  const flushActiveDraftIfDirty = async (startSessionKey: string): Promise<boolean> => {
    if (!draft || !dirtyRef.current) return true;
    const saved = await persistChapter(draft);
    if (sessionKeyRef.current !== startSessionKey) return false;
    if (!saved) {
      pendingDraftsRef.current.set(draft.id, draft);
      setHasUnsavedChanges(true);
    }
    return true;
  };

  const handleSelectScope = async (nextScope: ChronicleScope) => {
    if (nextScope === chronicleScope) return;
    if (draft && dirtyRef.current && !(await flushActiveDraftIfDirty(sessionKeyRef.current))) {
      return;
    }
    setChronicleScope(nextScope);
    if (nextScope === 'club') {
      setSelectedSpellId(null);
    }
    captureEvent('chronicle_scope_changed', {
      scope: nextScope,
      spell_count: careerSpells.length,
    });
  };

  const handleToggleSpell = async (spell: CareerClubSpell) => {
    if (draft && dirtyRef.current && !(await flushActiveDraftIfDirty(sessionKeyRef.current))) {
      return;
    }
    if (selectedSpellId === spell.id) {
      setSelectedSpellId(null);
      captureEvent('chronicle_spell_filter_changed', {
        action: 'cleared',
        source: 'spell_card',
        is_current_club: spell.isCurrent,
        spell_count: careerSpells.length,
      });
      return;
    }
    if (chronicleScope === 'club' && spell.clubScope !== activeClubScope) {
      setChronicleScope('all');
    }
    setSelectedSpellId(spell.id);
    captureEvent('chronicle_spell_filter_changed', {
      action: 'selected',
      source: 'spell_card',
      is_current_club: spell.isCurrent,
      spell_count: careerSpells.length,
    });
  };

  const handleShowAllSpells = async () => {
    if (!activeSpell) return;
    if (draft && dirtyRef.current && !(await flushActiveDraftIfDirty(sessionKeyRef.current))) {
      return;
    }
    captureEvent('chronicle_spell_filter_changed', {
      action: 'cleared',
      source: 'reset_button',
      is_current_club: activeSpell.isCurrent,
      spell_count: careerSpells.length,
    });
    focusHandoff.requestFocus([`spell:${activeSpell.id}`, 'scope:all']);
    setSelectedSpellId(null);
    setChronicleScope('all');
  };

  const handleSelectChapter = async (nextId: string) => {
    if (nextId === selectedId) return;
    if (!(await flushActiveDraftIfDirty(sessionKeyRef.current))) return;
    setSelectedId(nextId);
  };

  const handleAddChapter = async () => {
    const startSessionKey = sessionKeyRef.current;
    if (!(await flushActiveDraftIfDirty(startSessionKey))) return;
    const targetClubName =
      chronicleScope === 'all' && activeSpell ? activeSpell.clubName : clubName;
    const targetClubScope = normalizeChronicleClubScope(targetClubName);
    const clubChapters = allChapters.filter((c) => c.clubScope === targetClubScope);
    const targetClubSnaps =
      indexedChronicleData.snapshotsByClub?.get(targetClubScope) ??
      indexedChronicleData.sameClubSnapshots;
    const earliestSnapDate = targetClubSnaps.find((s) => isValidChronicleDate(s.item.inGameDate))
      ?.item.inGameDate;
    let defaultStart: string;
    let defaultEnd: string;
    if (chronicleScope === 'all' && activeSpell && !activeSpell.isCurrent) {
      let latestSnapDate: string | undefined;
      for (let i = targetClubSnaps.length - 1; i >= 0; i -= 1) {
        const candidate = targetClubSnaps[i]?.item.inGameDate;
        if (isValidChronicleDate(candidate)) {
          latestSnapDate = candidate;
          break;
        }
      }
      const spellStart = isValidChronicleDate(activeSpell.startDate)
        ? activeSpell.startDate
        : (earliestSnapDate ?? '');
      const spellEnd = isValidChronicleDate(activeSpell.endDate)
        ? activeSpell.endDate
        : (latestSnapDate ?? '');
      defaultStart = clubChapters.length === 0 ? spellStart : spellEnd;
      defaultEnd = spellEnd;
    } else {
      defaultStart =
        clubChapters.length === 0 && earliestSnapDate
          ? earliestSnapDate
          : saveDate !== '--'
            ? saveDate
            : '';
      defaultEnd = saveDate !== '--' ? saveDate : '';
    }

    const created = createDraftChronicleChapter({
      clubName: targetClubName,
      existingCount: clubChapters.length,
      defaultStartDate: defaultStart,
      defaultEndDate: defaultEnd,
    });
    const ok = await chronicleStorage.putChapter(created);
    if (sessionKeyRef.current !== startSessionKey) return;
    if (ok) {
      setAllChapters((prev) => [...prev, created]);
      setSelectedId(created.id);
      draftIdRef.current = created.id;
      setDraft(created);
      dirtyRef.current = false;
      const hasPendingOther = pendingDraftsRef.current.size > 0;
      setSaveState(hasPendingOther ? 'dirty' : 'saved');
      setHasUnsavedChanges(hasPendingOther);
      captureEvent('chronicle_chapter_created', { chapter_count: clubChapters.length + 1 });
      feedback.success('Chapter added to Save Chronicle.');
    } else {
      reportChronicleStorageFailure('create_chapter', 'put');
      feedback.error('Could not create chapter in browser storage.');
    }
  };

  const handleDeleteChapter = async (id: string) => {
    const startSessionKey = sessionKeyRef.current;
    const previousAll = allChapters.map((c) => ({ ...(draft && c.id === draft.id ? draft : c) }));
    const deletedChapter = previousAll.find((c) => c.id === id);
    const deletedScope = deletedChapter?.clubScope ?? activeClubScope;
    const previousClubOrderIds = previousAll
      .filter((c) => c.clubScope === deletedScope)
      .sort((a, b) => a.sortOrder - b.sortOrder || a.createdAt.localeCompare(b.createdAt))
      .map((c) => c.id);
    const previousSelectedId = selectedId;

    const ok = await chronicleStorage.deleteChapter(id);
    if (sessionKeyRef.current !== startSessionKey) return;
    if (!ok) {
      reportChronicleStorageFailure('delete_chapter', 'delete');
      feedback.error('Could not delete chapter from browser storage.');
      return;
    }
    pendingDraftsRef.current.delete(id);
    if (draftIdRef.current === id) {
      dirtyRef.current = false;
    }
    setHasUnsavedChanges(dirtyRef.current || pendingDraftsRef.current.size > 0);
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

    const remainingAll = allChapters.filter((c) => c.id !== id);
    setAllChapters(remainingAll);
    captureEvent('chronicle_chapter_deleted', { remaining_count: remainingIds.length });
    if (selectedId === id) {
      setSelectedId(nextFocusChapterId ?? remainingAll[0]?.id ?? '');
    }
    if (!deletedChapter) {
      feedback.success('Chapter removed from Save Chronicle.');
      return;
    }
    const chapterLabel = deletedChapter.title.trim() || 'Untitled Chapter';
    let undone = false;
    feedback.undo(`Removed chapter "${chapterLabel}" from Save Chronicle.`, async () => {
      if (undone || sessionKeyRef.current !== startSessionKey) return;
      undone = true;
      const restored = await chronicleStorage.putChapter(deletedChapter);
      if (sessionKeyRef.current !== startSessionKey) return;
      if (!restored) {
        reportChronicleStorageFailure('undo_restore_chapter', 'restore');
        feedback.error('Could not restore chapter in browser storage.');
        return;
      }
      const reordered = await chronicleStorage.saveChaptersOrder(
        deletedScope,
        previousClubOrderIds,
      );
      if (sessionKeyRef.current !== startSessionKey) return;
      if (!reordered) {
        reportChronicleStorageFailure('undo_reorder_chapters', 'reorder');
        feedback.error('Chapter restored, but original order could not be saved.');
      }
      setAllChapters((prev) => {
        const otherClubs = prev.filter((c) => c.clubScope !== deletedScope);
        const byId = new Map(
          prev.filter((c) => c.clubScope === deletedScope).map((c) => [c.id, c]),
        );
        byId.set(deletedChapter.id, deletedChapter);
        const ordered = previousClubOrderIds.flatMap((oid) => {
          const c = byId.get(oid);
          return c ? (byId.delete(oid), [c]) : [];
        });
        const restoredClub = [...ordered, ...byId.values()].map((c, sortOrder) => ({
          ...c,
          sortOrder,
        }));
        return [...otherClubs, ...restoredClub];
      });
      setSelectedId(previousSelectedId);
      captureEvent('chronicle_chapter_restored', { chapter_count: previousClubOrderIds.length });
    });
  };

  const handleMoveChapter = async (id: string, direction: -1 | 1) => {
    const startSessionKey = sessionKeyRef.current;
    const movedTarget = allChapters.find((c) => c.id === id);
    if (!movedTarget) return;
    const targetScope = movedTarget.clubScope;
    let baseAll = allChapters;
    if (draft && dirtyRef.current) {
      const savedDraft = await persistChapter(draft);
      if (sessionKeyRef.current !== startSessionKey || !savedDraft) return;
      baseAll = allChapters.map((c) => (c.id === savedDraft.id ? savedDraft : c));
    }
    const clubChapters = baseAll
      .filter((c) => c.clubScope === targetScope)
      .sort((a, b) => a.sortOrder - b.sortOrder || a.createdAt.localeCompare(b.createdAt));
    const idx = clubChapters.findIndex((c) => c.id === id);
    const targetIdx = idx + direction;
    if (idx < 0 || targetIdx < 0 || targetIdx >= clubChapters.length) return;

    const reorderedClub = [...clubChapters];
    const [moved] = reorderedClub.splice(idx, 1);
    reorderedClub.splice(targetIdx, 0, moved);
    const withOrder = reorderedClub.map((c, index) => ({ ...c, sortOrder: index }));
    const ok = await chronicleStorage.saveChaptersOrder(
      targetScope,
      withOrder.map((c) => c.id),
    );
    if (sessionKeyRef.current !== startSessionKey) return;
    if (!ok) {
      setAllChapters(baseAll);
      reportChronicleStorageFailure('reorder_chapters', 'reorder');
      feedback.error('Could not save chapter order.');
    } else {
      const updatedById = new Map(withOrder.map((c) => [c.id, c]));
      setAllChapters(baseAll.map((c) => updatedById.get(c.id) ?? c));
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
    setDraft((prev) => {
      if (!prev) return prev;
      const next = { ...prev, [key]: value };
      pendingDraftsRef.current.set(next.id, next);
      return next;
    });
    dirtyRef.current = true;
    setSaveState('dirty');
    setHasUnsavedChanges(true);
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

  const exportableChapterCount =
    chronicleScope === 'all' ? allChapters.length : scopedChapters.length;
  const canExport = exportableChapterCount > 0 || recapReport.hasData;
  const exportDisabledTitle =
    'Add a chapter or load a save with squad or match data to export a chronicle.';

  const [exportingFormat, setExportingFormat] = useState<'html' | 'markdown' | null>(null);
  const exportInFlightRef = useRef(false);

  const handleExport = async (format: 'html' | 'markdown') => {
    if (!canExport || exportInFlightRef.current) return;
    exportInFlightRef.current = true;
    setExportingFormat(format);
    const startSessionKey = sessionKeyRef.current;
    const isHtml = format === 'html';
    const label = isHtml ? 'HTML' : 'Markdown';
    try {
      const draftsToFlush = new Map<string, ChronicleChapter>(pendingDraftsRef.current);
      if (draft && dirtyRef.current) {
        draftsToFlush.set(draft.id, draft);
      }
      let latestAllChapters = allChapters;
      const unpersistedOverrides = new Map<string, ChronicleChapter>();
      for (const [id, pendingChapter] of draftsToFlush.entries()) {
        const saved = await persistChapter(pendingChapter);
        if (sessionKeyRef.current !== startSessionKey) return;
        if (saved) {
          latestAllChapters = latestAllChapters.map((c) => (c.id === saved.id ? saved : c));
        } else {
          pendingDraftsRef.current.set(id, pendingChapter);
          unpersistedOverrides.set(id, pendingChapter);
        }
      }

      const [
        { buildChronicleExportFilename, buildSaveChronicleHtml, buildSaveChronicleMarkdown },
        { downloadTextFile },
      ] = await Promise.all([
        import('../utils/chronicleExport'),
        import('../utils/reportDelivery'),
      ]);
      if (sessionKeyRef.current !== startSessionKey) return;
      const isDemoMode = chronicleStorage.isDemoMode;
      const payload = buildSaveChronicleExportPayload({
        clubName,
        saveDate,
        scope: chronicleScope,
        chapters: latestAllChapters,
        draftOverrides: unpersistedOverrides,
        indexed: indexedChronicleData,
        careerSpells,
        recap: recapReport,
        currencySymbol,
        isDemoMode,
      });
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
        captureEvent('report_exported', {
          report_kind: 'save_chronicle',
          format,
          chronicle_scope: chronicleScope,
        });
        feedback.success(`Save Chronicle ${label} exported.`);
      } else {
        reportWorkflowFailure({
          scope: 'save_chronicle.export',
          stage: 'download',
          message: `Save Chronicle ${format} export failed`,
          context: { operation: 'save_chronicle', fileType: format },
          event: {
            name: 'report_export_failed',
            properties: {
              report_kind: 'save_chronicle',
              format,
              stage: 'download',
              chronicle_scope: chronicleScope,
            },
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
          properties: {
            report_kind: 'save_chronicle',
            format,
            stage: 'prepare',
            chronicle_scope: chronicleScope,
          },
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
        <label htmlFor={id} className="block type-label uppercase text-slate-400 mb-1">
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
          className={`w-full min-h-[44px] desktop-shell:min-h-[36px] rounded-lg border bg-slate-900 px-3 py-2 ${extraCls}text-base desktop-shell:text-xs text-slate-100 focus:outline-none ${
            invalid
              ? 'border-rose-400 focus:border-rose-500'
              : 'border-slate-700 focus:border-sky-500'
          }`}
        />
        {dateErr && (
          <p id={`${id}-error`} role="alert" className="mt-1 text-xs text-rose-300">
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
    <div className="rounded-lg border border-slate-800 bg-slate-900 p-3 space-y-1.5">
      <div className={`heading-card ${titleCls}`}>{title}</div>
      {list.length > 0 ? (
        list.slice(0, 5).map((player) => (
          <div
            key={`${player.name}-${player.position}`}
            className="flex items-center justify-between gap-2 text-xs"
          >
            <span className="text-slate-100 truncate">
              {player.name}
              {player.marketValueLabel ? ` (${player.marketValueLabel})` : ''}
            </span>
            <span className={`font-mono type-meta ${starCls} tabular-nums shrink-0`}>
              {player.abilityStars}
            </span>
          </div>
        ))
      ) : (
        <p className="type-body text-slate-400">{emptyText}</p>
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
      className="min-h-[44px] desktop-shell:min-h-[36px] px-3 py-2 rounded-lg border border-slate-700 bg-slate-800 text-slate-100 hover:border-sky-500/60 disabled:opacity-50 disabled:cursor-not-allowed text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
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
      className="min-h-[44px] min-w-[44px] desktop-shell:min-h-[32px] desktop-shell:min-w-[32px] px-2 rounded-lg border border-slate-700 bg-slate-800 text-slate-200 disabled:opacity-40 inline-flex items-center justify-center cursor-pointer disabled:cursor-not-allowed"
    >
      {icon}
    </button>
  );

  const renderAddBtn = (label: string, ref?: React.Ref<HTMLButtonElement>, extraCls = '') => (
    <button
      ref={ref}
      type="button"
      onClick={() => void handleAddChapter()}
      className={`min-h-[44px] desktop-shell:min-h-[36px] px-3 py-2 rounded-lg border border-sky-500/40 bg-sky-500/15 text-sky-300 hover:bg-sky-500/25 text-xs font-semibold inline-flex items-center gap-1.5 ${extraCls}cursor-pointer`}
    >
      <Plus className="w-3.5 h-3.5" aria-hidden="true" />
      <span>{label}</span>
    </button>
  );

  const chronicleStatusMessage = activeSpell
    ? `Showing ${scopedChapters.length} ${scopedChapters.length === 1 ? 'chapter' : 'chapters'} for ${activeSpell.clubName}.`
    : chronicleScope === 'all'
      ? `Showing ${scopedChapters.length} ${scopedChapters.length === 1 ? 'chapter' : 'chapters'} across all clubs${totalUniqueClubs > 1 ? ` (${totalUniqueClubs} clubs)` : ''}.`
      : `Showing ${scopedChapters.length} ${scopedChapters.length === 1 ? 'chapter' : 'chapters'} for this club.`;
  const chronicleStatusKey = `${chronicleScope}|${selectedSpellId ?? 'none'}`;

  return (
    <section
      aria-label="Save Chronicle"
      className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 space-y-4"
    >
      <FilterResultsStatus
        message={chronicleStatusMessage}
        changeKey={chronicleStatusKey}
        testId="save-chronicle-filter-status"
      />
      {/* Chronicle Header Toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="w-1.5 h-5 rounded-full bg-sky-500 shrink-0" aria-hidden="true" />
          <SectionHeading level={2} scale="section" className="text-sky-300">
            Save Chronicle
          </SectionHeading>
          <div
            role="group"
            aria-label="Chronicle scope"
            className="inline-flex items-center rounded-lg border border-slate-700 bg-slate-900 p-0.5"
          >
            {(
              [
                ['club', 'This Club'],
                ['all', 'All Clubs'],
              ] as const
            ).map(([scopeKey, label]) => {
              const active = chronicleScope === scopeKey;
              return (
                <ToggleButton
                  key={scopeKey}
                  ref={focusHandoff.registerTarget(`scope:${scopeKey}`)}
                  pressed={active}
                  onClick={() => void handleSelectScope(scopeKey)}
                  className={`min-h-[44px] desktop-shell:min-h-[32px] px-3 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                    active
                      ? 'bg-sky-500/15 border border-sky-500/40 text-sky-300'
                      : 'border border-transparent text-slate-400 hover:text-slate-100'
                  }`}
                >
                  {label}
                </ToggleButton>
              );
            })}
          </div>
          <StatusBadge tone="neutral">
            {scopedChapters.length} {scopedChapters.length === 1 ? 'Chapter' : 'Chapters'}
            {chronicleScope === 'all' && totalUniqueClubs > 1 ? ` · ${totalUniqueClubs} Clubs` : ''}
          </StatusBadge>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {enrichedChapters.length > 0 && renderAddBtn('Add Chapter', addChapterButtonRef)}
          {renderExportBtn(
            'html',
            'Export Chronicle HTML',
            <Download className="w-3.5 h-3.5 text-sky-400" aria-hidden="true" />,
          )}
          {renderExportBtn(
            'markdown',
            'Export Markdown',
            <FileText className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />,
          )}
        </div>
      </div>

      {/* Road to Here Progression Strip (shown when multi-club spells exist or in All Clubs mode) */}
      {!loading &&
        careerSpells.length > 0 &&
        (careerSpells.length > 1 || chronicleScope === 'all') && (
          <section
            aria-labelledby={roadToHereHeadingId}
            className="rounded-xl border border-slate-800 bg-slate-900/50 p-3 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <SectionHeading
                  id={roadToHereHeadingId}
                  level={3}
                  scale="card"
                  className="text-slate-300"
                >
                  Road to Here
                </SectionHeading>
                <span className="font-mono type-meta text-slate-400 tabular-nums">
                  {careerSpells.length} {careerSpells.length === 1 ? 'Spell' : 'Spells'}
                </span>
              </div>
              {activeSpell && (
                <button
                  type="button"
                  onClick={() => void handleShowAllSpells()}
                  className="min-h-[44px] desktop-shell:min-h-[28px] px-3 py-1 rounded-lg border border-slate-700 bg-slate-800 text-xs font-medium text-slate-200 hover:border-sky-500/60 inline-flex items-center gap-1 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Show all spells</span>
                </button>
              )}
            </div>

            <div
              role="group"
              aria-label="Career spells filter"
              className="flex flex-col lg:flex-row lg:items-stretch gap-3 overflow-x-auto pb-1"
            >
              {careerSpells.map((spell, idx) => {
                const isSpellSelected = selectedSpellId === spell.id;
                const finishText =
                  spell.finalLeaguePosition !== null
                    ? `${formatOrdinal(spell.finalLeaguePosition)}${
                        spell.finalPoints !== null ? ` (${spell.finalPoints} pts)` : ''
                      }`
                    : MISSING_VALUE;
                return (
                  <React.Fragment key={spell.id}>
                    {idx > 0 && (
                      <div
                        className="hidden lg:flex items-center justify-center text-slate-400 shrink-0"
                        aria-hidden="true"
                      >
                        <ChevronRight className="w-4 h-4" />
                      </div>
                    )}
                    <ToggleButton
                      ref={focusHandoff.registerTarget(`spell:${spell.id}`)}
                      pressed={isSpellSelected}
                      onClick={() => void handleToggleSpell(spell)}
                      className={`flex-1 min-w-0 lg:min-w-[210px] min-h-[44px] rounded-xl border p-3 text-left transition-colors cursor-pointer flex flex-col justify-between gap-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 ${
                        isSpellSelected
                          ? 'border-sky-500 bg-sky-500/15 text-slate-100'
                          : spell.isCurrent
                            ? 'border-sky-500/50 bg-slate-900 text-slate-100 hover:border-sky-500'
                            : 'border-slate-800 bg-slate-900 text-slate-100 hover:border-sky-500/50'
                      }`}
                    >
                      <div className="flex flex-col gap-2 min-w-0">
                        <div className="min-w-0">
                          <div
                            title={spell.clubName}
                            className="text-sm font-semibold text-slate-100 break-words"
                          >
                            {spell.clubName}
                          </div>
                          {spell.divisionSpanLabel && (
                            <div
                              title={spell.divisionSpanLabel}
                              className="type-meta text-slate-400 break-words"
                            >
                              {spell.divisionSpanLabel}
                            </div>
                          )}
                        </div>
                        {(spell.milestones.length > 0 || spell.isCurrent) && (
                          <div className="flex flex-wrap items-center gap-1 min-w-0 max-w-full">
                            {spell.milestones.map((m) => (
                              <StatusBadge key={m.id} tone={MILESTONE_TONE_TO_SEMANTIC[m.tone]}>
                                {m.label}
                              </StatusBadge>
                            ))}
                            {spell.isCurrent && <StatusBadge tone="info">Current Club</StatusBadge>}
                          </div>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 gap-y-1 pt-2 border-t border-slate-800 font-mono type-meta tabular-nums">
                        <span className="text-slate-400">{spell.seasonSpanLabel}</span>
                        <span className="font-semibold text-slate-100">{finishText}</span>
                      </div>
                    </ToggleButton>
                  </React.Fragment>
                );
              })}
            </div>
          </section>
        )}

      {loading ? (
        <p className="type-body text-slate-400">Loading Save Chronicle…</p>
      ) : enrichedChapters.length === 0 ? (
        <div className="surface-recessed rounded-xl border border-slate-800 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
              <BookOpen className="w-4 h-4 text-sky-400 shrink-0" aria-hidden="true" />
              <span>
                {activeSpell
                  ? `No chapters written for ${activeSpell.clubName} yet`
                  : "Write your club's story chapter by chapter"}
              </span>
            </div>
            <p className="type-body text-slate-400">
              Chapters stay in local browser storage and never modify your .fm save.{' '}
              {displayedSnapshotCount <= 1
                ? 'You can draft your first chapter now and export a recap even with a single synced snapshot.'
                : `You have ${displayedSnapshotCount} saved checkpoints ready to track milestones and transfers.`}
            </p>
          </div>
          {renderAddBtn('Start First Chapter', addChapterButtonRef, 'shrink-0 ')}
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* Left Column: Chapter Timeline (42%) */}
          <section className="lg:col-span-5 space-y-3" aria-label="Chapter timeline">
            {enrichedChapters.map((item, index) => {
              const isSelected = item.chapter.id === selectedEnriched?.chapter.id;
              const clubSiblings = allChapters
                .filter((c) => c.clubScope === item.chapter.clubScope)
                .sort(
                  (a, b) => a.sortOrder - b.sortOrder || a.createdAt.localeCompare(b.createdAt),
                );
              const clubPos = clubSiblings.findIndex((c) => c.id === item.chapter.id);
              const isFirstInClub = clubPos <= 0;
              const isLastInClub = clubPos < 0 || clubPos >= clubSiblings.length - 1;
              return (
                <article
                  key={item.chapter.id}
                  className={`rounded-xl border transition-colors ${
                    isSelected
                      ? 'border-sky-500 bg-slate-800/70 p-4'
                      : 'border-slate-800 bg-slate-900/50 hover:border-sky-500/50 p-3'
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
                    {chronicleScope === 'all' && item.clubName && (
                      <div className="font-mono type-meta uppercase text-slate-400 truncate mb-0.5">
                        {item.clubName}
                        {item.divisionName ? ` · ${item.divisionName}` : ''}
                      </div>
                    )}
                    <div className="flex flex-wrap items-center justify-between gap-2 gap-y-1 mb-1">
                      <span className="font-mono type-meta uppercase text-sky-300 truncate min-w-0">
                        {item.chapter.kicker || `Chapter ${index + 1}`}
                      </span>
                      <span className="font-mono type-meta text-slate-400 tabular-nums min-w-0 max-w-full break-words">
                        {item.dateRangeLabel}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-slate-100">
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
                        <p className="type-body italic text-slate-300 border-l-2 border-sky-500/60 pl-3">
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

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-700/70">
                        <div className="flex items-center gap-1.5">
                          {renderMoveBtn(
                            item.chapter.id,
                            -1,
                            isFirstInClub,
                            `Move ${item.chapter.title || 'chapter'} up`,
                            <ArrowUp className="w-3.5 h-3.5" aria-hidden="true" />,
                          )}
                          {renderMoveBtn(
                            item.chapter.id,
                            1,
                            isLastInClub,
                            `Move ${item.chapter.title || 'chapter'} down`,
                            <ArrowDown className="w-3.5 h-3.5" aria-hidden="true" />,
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleDeleteChapter(item.chapter.id)}
                          aria-label={`Delete ${item.chapter.title || 'chapter'}`}
                          className="min-h-[44px] desktop-shell:min-h-[32px] px-3 rounded-lg border border-rose-500/30 bg-rose-500/10 text-rose-300 hover:bg-rose-500/20 text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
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
              <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2">
                  <SectionHeading
                    level={3}
                    scale="card"
                    className="text-sky-300 min-w-0 break-words"
                  >
                    Chapter Editor — {draft.title || 'Untitled Chapter'}
                  </SectionHeading>
                  <div className="flex flex-wrap items-center gap-2 min-w-0 max-w-full">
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
                      className="min-h-[44px] desktop-shell:min-h-[32px] px-3 py-1 rounded-lg border border-emerald-500/40 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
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
                      className="text-xs text-rose-300"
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
                    className="block type-label uppercase text-slate-400 mb-1"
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
                    className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-base desktop-shell:text-xs text-slate-100 leading-relaxed focus:outline-none focus:border-sky-500"
                  />
                </div>
              </div>

              {/* Read-only Save Milestones Card */}
              <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Database className="w-4 h-4 text-sky-400 shrink-0" aria-hidden="true" />
                    <SectionHeading level={3} scale="card" className="text-sky-300">
                      Save Milestones
                    </SectionHeading>
                  </div>
                  <span className="font-mono type-meta tabular-nums text-slate-400">
                    {selectedEnriched.latestSnapshotDate
                      ? `Saved Snapshot · ${formatDisplayDate(selectedEnriched.latestSnapshotDate)}`
                      : 'No snapshot matched in range'}
                  </span>
                </div>

                {/* Snapshot Metrics */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 rounded-lg border border-slate-800 bg-slate-900 p-3">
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
                        'text-slate-100',
                      ],
                      [
                        'Goals For / Ag',
                        selectedEnriched.record.played > 0
                          ? `${selectedEnriched.record.goalsFor} : ${selectedEnriched.record.goalsAgainst}`
                          : MISSING_VALUE,
                        'text-slate-100',
                      ],
                      [
                        'Clean Sheets',
                        selectedEnriched.record.played > 0
                          ? selectedEnriched.record.cleanSheets
                          : MISSING_VALUE,
                        'text-emerald-300',
                      ],
                    ] as const
                  ).map(([label, val, cls]) => (
                    <div key={label} className="min-w-0">
                      <div className="type-label uppercase text-slate-400">{label}</div>
                      <div className={`mt-1 type-kpi-value ${cls}`}>{val}</div>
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
                      'text-emerald-300',
                      selectedEnriched.arrivals,
                      'text-amber-300',
                      'No new arrivals in range.',
                    )}
                    {renderTransferCard(
                      'Key Departures',
                      'text-slate-400',
                      selectedEnriched.departures,
                      'text-slate-400',
                      'No departures in range.',
                    )}
                  </div>
                ) : (
                  <p className="type-body text-slate-400">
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
