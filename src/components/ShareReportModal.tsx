/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Download,
  FileText,
  Image as ImageIcon,
  Link2,
  Loader2,
  Printer,
  RefreshCw,
  Share2,
} from 'lucide-react';
import type { MatchLogEntry, PlayerRecord, ShortlistRecord, StaffRecord } from '../types/fm27';
import type { RecruitmentTarget } from '../types/fmSave';
import type { HydratedSaveState } from '../utils/fmSaveHydrator';
import type { FormationPresetKey } from '../utils/bestXiSolver';
import type { PersistedCustomSlot, PresetTeamInstructions } from '../services/fmStorage';
import type { buildTacticsReportData } from '../utils/pitchTacticHelpers';
import type { buildFinancesPanelFromSave, ClubFinancesPanelData } from '../utils/clubFinances';
import type {
  buildShareableShortlistOptions,
  ResolvedShortlistOption,
} from '../utils/shortlistShareBuilder';
import type { SeasonRecapInput, SeasonRecapReport } from '../utils/seasonRecapAwards';
import type { ChronicleChapter, SaveHistoryPoint } from '../services/saveCache';
import { normalizeChronicleClubScope } from '../utils/chronicleScope';
import type {
  CareerClubSpell,
  ChronicleScope,
  EnrichedChronicleChapter,
  SaveChronicleExportInput,
} from '../utils/saveChronicle';
import { useWorkspaceSession } from '../context/WorkspaceSessionContext';
import { PartialSaveNotice } from './ui/PartialSaveNotice';
import { SectionHeading } from './ui/SectionHeading';
import { StatusBadge } from './ui/StatusBadge';
import {
  REPORT_KINDS,
  REPORT_LABELS,
  SHARE_TOKEN_MAX_LENGTH,
  buildClubSharePayloadV2,
  buildPrintableReportHtml,
  buildReportCardModel,
  buildReportCardSvg,
  buildReportCsv,
  buildReportFileName,
  buildReportRows,
  buildShortlistSharePayload,
  buildTacticsSharePayload,
  describeSharePayload,
  encodeSharePayloadWithBudget,
  type ReportContext,
  type ReportKind,
  type SharePayload,
} from '../utils/reportExport';
import {
  buildShareUrl,
  copyTextToClipboard,
  downloadReportCardPng,
  downloadTextFile,
  printHtmlDocument,
  shareReportLink,
} from '../utils/reportDelivery';
import type { FeedbackTone } from '../utils/feedbackBus';
import { captureEvent, reportWorkflowFailure } from '../utils/telemetry';
import { useCurrency } from '../context/CurrencyContext';
import {
  DEFAULT_CURRENCY_SYMBOL,
  formatDisplayDate,
  resolveCurrencySymbol,
} from '../utils/formatting';
import { MobileSheetFrame } from './MobileSheetFrame';

export type ReportDependencyKey =
  'finances' | 'tactics' | 'shortlist' | 'season_recap' | 'save_chronicle';

export type ReportDependencyPhase = 'idle' | 'loading' | 'ready' | 'error';

export interface ReportDependencyState {
  phase: ReportDependencyPhase;
  error: string | null;
}

export interface ShareReportLoaders {
  loadFinances: () => Promise<typeof import('../utils/clubFinances')>;
  loadTactics: () => Promise<typeof import('../utils/pitchTacticHelpers')>;
  loadShortlist: () => Promise<typeof import('../utils/shortlistShareBuilder')>;
  loadSeasonRecap: () => Promise<typeof import('../utils/seasonRecapAwards')>;
  loadChronicleStorage: () => Promise<typeof import('../services/chronicleStorage')>;
  loadChronicleEnricher: () => Promise<typeof import('../utils/saveChronicle')>;
  loadChronicleExport: () => Promise<typeof import('../utils/chronicleExport')>;
}

const DEFAULT_SHARE_REPORT_LOADERS: ShareReportLoaders = {
  loadFinances: () => import('../utils/clubFinances'),
  loadTactics: () => import('../utils/pitchTacticHelpers'),
  loadShortlist: () => import('../utils/shortlistShareBuilder'),
  loadSeasonRecap: () => import('../utils/seasonRecapAwards'),
  loadChronicleStorage: () => import('../services/chronicleStorage'),
  loadChronicleEnricher: () => import('../utils/saveChronicle'),
  loadChronicleExport: () => import('../utils/chronicleExport'),
};

const INITIAL_DEPENDENCIES: Record<ReportDependencyKey, ReportDependencyState> = {
  finances: { phase: 'idle', error: null },
  tactics: { phase: 'idle', error: null },
  shortlist: { phase: 'idle', error: null },
  season_recap: { phase: 'idle', error: null },
  save_chronicle: { phase: 'idle', error: null },
};

const INITIAL_RETRY_NONCES: Record<ReportDependencyKey, number> = {
  finances: 0,
  tactics: 0,
  shortlist: 0,
  season_recap: 0,
  save_chronicle: 0,
};

const DEPENDENCY_ERROR_MESSAGES: Record<ReportDependencyKey, string> = {
  finances: 'Could not load Finances report data. Check your connection and try again.',
  tactics: 'Could not load Tactics report data. Check your connection and try again.',
  shortlist: 'Could not load Shortlist report data. Check your connection and try again.',
  season_recap: 'Could not load Season Recap report data. Check your connection and try again.',
  save_chronicle: 'Could not load Save Chronicle chapters. Check your connection and try again.',
};

function getRequiredDependenciesForKind(
  kind: ReportKind,
  hasProvidedFinances: boolean,
): ReportDependencyKey[] {
  switch (kind) {
    case 'finances':
      return hasProvidedFinances ? [] : ['finances'];
    case 'tactics':
      return ['tactics'];
    case 'shortlist':
      return ['shortlist'];
    case 'season_recap':
      return ['season_recap'];
    case 'save_chronicle':
      return ['season_recap', 'save_chronicle'];
    default:
      return [];
  }
}

type ChronicleModule = typeof import('../utils/saveChronicle');

interface ChronicleLoadResult {
  chapters: ChronicleChapter[];
  snapshots: SaveHistoryPoint[];
  module: ChronicleModule;
}

interface ShareReportModalProps {
  isOpen: boolean;
  onClose: () => void;
  clubName: string;
  saveDate: string;
  players: PlayerRecord[];
  staff: StaffRecord[];
  matches: MatchLogEntry[];
  shortlists?: ShortlistRecord[];
  trackedTargets?: RecruitmentTarget[];
  hydratedFmSave?: HydratedSaveState | null;
  balanceLabel?: string;
  wageSpendLabel?: string;
  finances?: ClubFinancesPanelData | null;
  initialKind?: ReportKind;
  activeShape?: FormationPresetKey;
  customSlots?: PersistedCustomSlot[];
  activePresetName?: string;
  activePresetMentality?: string;
  activePresetTeamInstructions?: PresetTeamInstructions;
  selectedSavedTacticIndex?: number;
  onRequestFullSync?: () => void;
  onToast?: (message: string, tone?: FeedbackTone) => void;
  loaders?: Partial<ShareReportLoaders>;
}

export const REPORT_HINTS: Record<ReportKind, string> = {
  squad: 'Every player with season totals, ability, wage and contract.',
  staff: 'The backroom with department, wage and contract.',
  matches: 'Every match with result, xG, shots and player of the match.',
  finances: 'Balance, monthly net, runway, wages and sponsorships.',
  contracts: 'Players and staff sorted by the soonest expiry.',
  tactics: 'Active formation, Rest-Defence stability score, and all 11 IP/OOP role assignments.',
  shortlist: 'Saved recruitment targets with visible-only scouting metrics and zero raw CA/PA.',
  season_recap:
    'Magazine-style season awards, competitive record, and standalone HTML or Markdown export.',
  save_chronicle:
    'Your authored career chapters enriched with snapshot milestones, transfers, and standalone HTML or Markdown export.',
};

const EMPTY_SHORTLISTS: ShortlistRecord[] = [];
const EMPTY_TARGETS: RecruitmentTarget[] = [];
const EMPTY_ENRICHED_CHAPTERS: EnrichedChronicleChapter[] = [];

function hasMultiClubChronicleData(
  spells: ReadonlyArray<CareerClubSpell>,
  chapters: ReadonlyArray<ChronicleChapter>,
  activeClubScope: string,
): boolean {
  if (spells.length > 1) return true;
  const scopes = new Set<string>();
  for (const spell of spells) scopes.add(spell.clubScope);
  for (const chapter of chapters) {
    scopes.add(chapter.clubScope);
    if (chapter.clubScope !== activeClubScope) return true;
  }
  return scopes.size > 1;
}

const actionClass =
  'min-h-[48px] w-full inline-flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-800/70 hover:bg-slate-800 px-3 py-2 text-left text-sm font-semibold text-slate-100 transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed';

type SimpleReportDependencyKey = 'finances' | 'tactics' | 'shortlist' | 'season_recap';

const loadFinancesBuilder = (loaders: ShareReportLoaders) =>
  loaders.loadFinances().then((mod) => mod.buildFinancesPanelFromSave);
const loadTacticsBuilder = (loaders: ShareReportLoaders) =>
  loaders.loadTactics().then((mod) => mod.buildTacticsReportData);
const loadShortlistBuilder = (loaders: ShareReportLoaders) =>
  loaders.loadShortlist().then((mod) => mod.buildShareableShortlistOptions);
const loadSeasonRecapBuilder = (loaders: ShareReportLoaders) =>
  loaders.loadSeasonRecap().then((mod) => mod.buildSeasonRecapReport);

interface UseLazyReportDependencyOptions<TBuilder> {
  depKey: SimpleReportDependencyKey;
  needed: boolean;
  isLoaded: boolean;
  retryNonce: number;
  resolvedLoaders: ShareReportLoaders;
  loadBuilder: (loaders: ShareReportLoaders) => Promise<TBuilder>;
  setBuilder: React.Dispatch<React.SetStateAction<TBuilder | null>>;
  failedDepsRef: React.RefObject<Set<ReportDependencyKey>>;
  setDependencyState: (key: ReportDependencyKey, next: ReportDependencyState) => void;
  setDependencies: React.Dispatch<
    React.SetStateAction<Record<ReportDependencyKey, ReportDependencyState>>
  >;
}

function useLazyReportDependency<TBuilder>({
  depKey,
  needed,
  isLoaded,
  retryNonce,
  resolvedLoaders,
  loadBuilder,
  setBuilder,
  failedDepsRef,
  setDependencyState,
  setDependencies,
}: UseLazyReportDependencyOptions<TBuilder>): void {
  useEffect(() => {
    if (!needed || isLoaded || failedDepsRef.current.has(depKey)) return;
    let cancelled = false;
    setDependencyState(depKey, { phase: 'loading', error: null });
    void loadBuilder(resolvedLoaders)
      .then((builder) => {
        if (cancelled) return;
        setBuilder(() => builder);
        setDependencyState(depKey, { phase: 'ready', error: null });
      })
      .catch(() => {
        if (cancelled) return;
        failedDepsRef.current.add(depKey);
        setDependencyState(depKey, {
          phase: 'error',
          error: DEPENDENCY_ERROR_MESSAGES[depKey],
        });
      });
    return () => {
      cancelled = true;
      setDependencies((prev) =>
        prev[depKey].phase === 'loading'
          ? { ...prev, [depKey]: { phase: 'idle', error: null } }
          : prev,
      );
    };
  }, [
    depKey,
    needed,
    isLoaded,
    retryNonce,
    resolvedLoaders,
    loadBuilder,
    setBuilder,
    failedDepsRef,
    setDependencyState,
    setDependencies,
  ]);
}

export const ShareReportModal: React.FC<ShareReportModalProps> = ({
  isOpen,
  onClose,
  clubName,
  saveDate,
  players,
  staff,
  matches,
  shortlists = EMPTY_SHORTLISTS,
  trackedTargets = EMPTY_TARGETS,
  hydratedFmSave = null,
  balanceLabel = '--',
  wageSpendLabel = '--',
  finances,
  initialKind = 'squad',
  activeShape = '4-3-3 DM Wide',
  customSlots = [],
  activePresetName,
  activePresetMentality,
  activePresetTeamInstructions,
  selectedSavedTacticIndex = 0,
  onRequestFullSync,
  onToast,
  loaders,
}) => {
  const { currencySymbol } = useCurrency();
  const { isDemoMode, sessionResetNonce, storage } = useWorkspaceSession();
  const isFastSync = Boolean(hydratedFmSave?.fastSync);
  const resolvedLoaders = useMemo<ShareReportLoaders>(
    () => ({
      ...DEFAULT_SHARE_REPORT_LOADERS,
      ...loaders,
    }),
    [loaders],
  );
  const [kind, setKind] = useState<ReportKind>(initialKind);
  const [selectedShortlistId, setSelectedShortlistId] = useState<string>('');
  const [busy, setBusy] = useState<null | 'html' | 'markdown' | 'png' | 'link'>(null);
  const [shareUrl, setShareUrl] = useState<string | null>(null);
  const [chronicleChapters, setChronicleChapters] = useState<ChronicleChapter[]>([]);
  const [chronicleSnapshots, setChronicleSnapshots] = useState<SaveHistoryPoint[]>([]);
  const [chronicleScopeOverride, setChronicleScopeOverride] = useState<ChronicleScope | null>(null);
  const [loadedChronicleKey, setLoadedChronicleKey] = useState<string | null>(null);
  const [idbSyncNonce, setIdbSyncNonce] = useState<number>(0);
  const [seasonRecapBuilder, setSeasonRecapBuilder] = useState<
    ((input: SeasonRecapInput) => SeasonRecapReport) | null
  >(null);
  const [tacticsBuilder, setTacticsBuilder] = useState<typeof buildTacticsReportData | null>(null);
  const [financesBuilder, setFinancesBuilder] = useState<typeof buildFinancesPanelFromSave | null>(
    null,
  );
  const [shortlistBuilder, setShortlistBuilder] = useState<
    typeof buildShareableShortlistOptions | null
  >(null);
  const [chronicleModule, setChronicleModule] = useState<ChronicleModule | null>(null);
  const [dependencies, setDependencies] =
    useState<Record<ReportDependencyKey, ReportDependencyState>>(INITIAL_DEPENDENCIES);
  const [retryNonces, setRetryNonces] =
    useState<Record<ReportDependencyKey, number>>(INITIAL_RETRY_NONCES);
  const failedDepsRef = useRef<Set<ReportDependencyKey>>(new Set());
  const failedChronicleKeyRef = useRef<string | null>(null);
  const chronicleLoadRef = useRef<{
    key: string;
    promise: Promise<ChronicleLoadResult>;
  } | null>(null);
  const chronicleModuleRef = useRef<ChronicleModule | null>(null);
  chronicleModuleRef.current = chronicleModule;

  const chronicleDataKey = `${clubName}|${isDemoMode ? 'demo' : 'real'}|${sessionResetNonce}|${idbSyncNonce}`;

  const setDependencyState = useCallback(
    (key: ReportDependencyKey, next: ReportDependencyState) => {
      setDependencies((prev) =>
        prev[key].phase === next.phase && prev[key].error === next.error
          ? prev
          : { ...prev, [key]: next },
      );
    },
    [],
  );

  useEffect(() => {
    if (isOpen) {
      setKind(initialKind);
      setShareUrl(null);
      setChronicleScopeOverride(null);
      if (failedDepsRef.current.size > 0) {
        failedDepsRef.current.clear();
        failedChronicleKeyRef.current = null;
        setDependencies((prev) => {
          let changed = false;
          const next = { ...prev };
          for (const key of Object.keys(prev) as ReportDependencyKey[]) {
            if (prev[key].phase === 'error') {
              next[key] = { phase: 'idle', error: null };
              changed = true;
            }
          }
          return changed ? next : prev;
        });
      }
    }
  }, [isOpen, initialKind]);

  const needsFinances = isOpen && finances === undefined;
  useLazyReportDependency({
    depKey: 'finances',
    needed: needsFinances,
    isLoaded: financesBuilder !== null,
    retryNonce: retryNonces.finances,
    resolvedLoaders,
    loadBuilder: loadFinancesBuilder,
    setBuilder: setFinancesBuilder,
    failedDepsRef,
    setDependencyState,
    setDependencies,
  });

  const needsTactics = isOpen && kind === 'tactics';
  useLazyReportDependency({
    depKey: 'tactics',
    needed: needsTactics,
    isLoaded: tacticsBuilder !== null,
    retryNonce: retryNonces.tactics,
    resolvedLoaders,
    loadBuilder: loadTacticsBuilder,
    setBuilder: setTacticsBuilder,
    failedDepsRef,
    setDependencyState,
    setDependencies,
  });

  const needsShortlist = isOpen && kind === 'shortlist';
  useLazyReportDependency({
    depKey: 'shortlist',
    needed: needsShortlist,
    isLoaded: shortlistBuilder !== null,
    retryNonce: retryNonces.shortlist,
    resolvedLoaders,
    loadBuilder: loadShortlistBuilder,
    setBuilder: setShortlistBuilder,
    failedDepsRef,
    setDependencyState,
    setDependencies,
  });

  const needsSeasonRecap = isOpen && (kind === 'season_recap' || kind === 'save_chronicle');
  useLazyReportDependency({
    depKey: 'season_recap',
    needed: needsSeasonRecap,
    isLoaded: seasonRecapBuilder !== null,
    retryNonce: retryNonces.season_recap,
    resolvedLoaders,
    loadBuilder: loadSeasonRecapBuilder,
    setBuilder: setSeasonRecapBuilder,
    failedDepsRef,
    setDependencyState,
    setDependencies,
  });

  useEffect(() => {
    setChronicleScopeOverride(null);
  }, [clubName, isDemoMode, sessionResetNonce]);

  const loadChronicleData = useCallback(async (): Promise<ChronicleLoadResult> => {
    const existingModule = chronicleModuleRef.current;
    const [storageMod, loadedModule] = await Promise.all([
      resolvedLoaders.loadChronicleStorage(),
      existingModule ? Promise.resolve(null) : resolvedLoaders.loadChronicleEnricher(),
    ]);
    const module = loadedModule ?? existingModule;
    if (!module) {
      throw new Error('Chronicle enricher unavailable');
    }
    const adapter = storageMod.createChronicleStorageAdapter({
      isDemoMode,
      storage,
      sessionResetNonce,
    });
    const [loadedChapters, loadedSnapshots] = await Promise.all([
      adapter.listAllChapters(),
      adapter.listHistoryPoints(),
    ]);
    return {
      chapters: loadedChapters,
      snapshots: isDemoMode ? [] : loadedSnapshots,
      module,
    };
  }, [resolvedLoaders, isDemoMode, storage, sessionResetNonce]);

  const needsSaveChronicle = isOpen && kind === 'save_chronicle';
  useEffect(() => {
    if (!needsSaveChronicle) return;
    if (loadedChronicleKey === chronicleDataKey && chronicleModuleRef.current) return;
    if (
      failedDepsRef.current.has('save_chronicle') &&
      failedChronicleKeyRef.current === chronicleDataKey
    ) {
      return;
    }
    failedDepsRef.current.delete('save_chronicle');
    failedChronicleKeyRef.current = null;

    let cancelled = false;
    setDependencyState('save_chronicle', { phase: 'loading', error: null });

    const loadPromise = loadChronicleData();
    chronicleLoadRef.current = { key: chronicleDataKey, promise: loadPromise };

    void loadPromise
      .then((result) => {
        if (cancelled) return;
        setChronicleModule(result.module);
        setChronicleChapters(result.chapters);
        setChronicleSnapshots(result.snapshots);
        setLoadedChronicleKey(chronicleDataKey);
        setDependencyState('save_chronicle', { phase: 'ready', error: null });
      })
      .catch(() => {
        if (cancelled) return;
        failedDepsRef.current.add('save_chronicle');
        failedChronicleKeyRef.current = chronicleDataKey;
        if (chronicleLoadRef.current?.promise === loadPromise) {
          chronicleLoadRef.current = null;
        }
        setDependencyState('save_chronicle', {
          phase: 'error',
          error: DEPENDENCY_ERROR_MESSAGES.save_chronicle,
        });
      });

    return () => {
      cancelled = true;
      if (chronicleLoadRef.current?.promise === loadPromise) {
        chronicleLoadRef.current = null;
      }
      setDependencies((prev) =>
        prev.save_chronicle.phase === 'loading'
          ? { ...prev, save_chronicle: { phase: 'idle', error: null } }
          : prev,
      );
    };
  }, [
    needsSaveChronicle,
    loadedChronicleKey,
    chronicleDataKey,
    retryNonces.save_chronicle,
    loadChronicleData,
    setDependencyState,
  ]);

  useEffect(() => {
    if (!isOpen || kind !== 'save_chronicle' || isDemoMode) return;
    let active = true;
    let unsubChronicle: (() => void) | null = null;
    let unsubSnapshots: (() => void) | null = null;
    void import('../services/crossTabSync')
      .then(({ subscribeCrossTabStore }) => {
        if (!active) return;
        const bump = () => {
          if (!active) return;
          setIdbSyncNonce((nonce) => nonce + 1);
        };
        unsubChronicle = subscribeCrossTabStore('chronicleChapters', bump);
        unsubSnapshots = subscribeCrossTabStore('snapshotHistory', bump);
      })
      .catch(() => {});
    return () => {
      active = false;
      unsubChronicle?.();
      unsubSnapshots?.();
    };
  }, [isOpen, kind, isDemoMode]);

  const resolvedInputCurrency = useMemo(
    () =>
      currencySymbol !== DEFAULT_CURRENCY_SYMBOL
        ? currencySymbol
        : resolveCurrencySymbol(
            hydratedFmSave?.balanceLabel,
            balanceLabel,
            hydratedFmSave?.wageComplianceLabel,
            wageSpendLabel,
            currencySymbol,
          ),
    [
      currencySymbol,
      hydratedFmSave?.balanceLabel,
      balanceLabel,
      hydratedFmSave?.wageComplianceLabel,
      wageSpendLabel,
    ],
  );

  const resolvedFinances = useMemo(
    () =>
      finances !== undefined
        ? finances
        : financesBuilder
          ? financesBuilder({
              hydratedSave: hydratedFmSave,
              players,
              staff,
              balanceLabel,
              wageSpendLabel,
              currencySymbol: resolvedInputCurrency,
            })
          : null,
    [
      finances,
      financesBuilder,
      hydratedFmSave,
      players,
      staff,
      balanceLabel,
      wageSpendLabel,
      resolvedInputCurrency,
    ],
  );

  const shareCurrency = useMemo(
    () =>
      currencySymbol !== DEFAULT_CURRENCY_SYMBOL
        ? currencySymbol
        : resolveCurrencySymbol(resolvedFinances?.currencySymbol, currencySymbol),
    [currencySymbol, resolvedFinances?.currencySymbol],
  );

  const tacticsReport = useMemo(
    () =>
      tacticsBuilder
        ? tacticsBuilder({
            players,
            activeShape,
            customSlots,
            presetName: activePresetName,
            presetMentality: activePresetMentality,
            presetTeamInstructions: activePresetTeamInstructions,
            savedTactics: hydratedFmSave?.decodedPayload?.tactics,
            selectedSavedTacticIndex,
            activeSuspensions: hydratedFmSave?.activeSuspensions,
            nextCompetitionName:
              hydratedFmSave?.decodedPayload?.upcomingFixtures?.[0]?.competition ?? null,
          })
        : null,
    [
      tacticsBuilder,
      players,
      activeShape,
      customSlots,
      activePresetName,
      activePresetMentality,
      activePresetTeamInstructions,
      hydratedFmSave,
      selectedSavedTacticIndex,
    ],
  );

  const recruitmentPool = useMemo(() => {
    const fromSave =
      hydratedFmSave?.recruitmentTargets ??
      hydratedFmSave?.decodedPayload?.recruitmentTargets ??
      EMPTY_TARGETS;
    if (trackedTargets.length === 0) return fromSave;
    const seen = new Set(
      fromSave.map((t) => (t.uid > 0 ? `u:${t.uid}` : `n:${t.name.toLowerCase()}`)),
    );
    const merged = [...fromSave];
    for (const target of trackedTargets) {
      const key = target.uid > 0 ? `u:${target.uid}` : `n:${target.name.toLowerCase()}`;
      if (!seen.has(key)) {
        seen.add(key);
        merged.push(target);
      }
    }
    return merged;
  }, [hydratedFmSave, trackedTargets]);

  const requiredDependencies = useMemo(
    () => getRequiredDependenciesForKind(kind, finances !== undefined),
    [kind, finances],
  );

  const isDependencyReady = useCallback(
    (dep: ReportDependencyKey): boolean => {
      switch (dep) {
        case 'finances':
          return finances !== undefined || Boolean(financesBuilder);
        case 'tactics':
          return Boolean(tacticsBuilder);
        case 'shortlist':
          return Boolean(shortlistBuilder);
        case 'season_recap':
          return Boolean(seasonRecapBuilder);
        case 'save_chronicle':
          return (
            dependencies.save_chronicle.phase === 'ready' &&
            loadedChronicleKey === chronicleDataKey &&
            Boolean(chronicleModule)
          );
      }
    },
    [
      finances,
      financesBuilder,
      tacticsBuilder,
      shortlistBuilder,
      seasonRecapBuilder,
      dependencies.save_chronicle.phase,
      loadedChronicleKey,
      chronicleDataKey,
      chronicleModule,
    ],
  );

  const failedRequiredDependencies = useMemo(
    () => requiredDependencies.filter((dep) => dependencies[dep].phase === 'error'),
    [requiredDependencies, dependencies],
  );

  const activeReportError = useMemo(() => {
    const firstFailed = failedRequiredDependencies[0];
    return firstFailed
      ? (dependencies[firstFailed].error ?? DEPENDENCY_ERROR_MESSAGES[firstFailed])
      : null;
  }, [failedRequiredDependencies, dependencies]);

  const isActiveReportReady = useMemo(
    () =>
      failedRequiredDependencies.length === 0 &&
      requiredDependencies.every((dep) => isDependencyReady(dep)),
    [failedRequiredDependencies.length, requiredDependencies, isDependencyReady],
  );

  const isActiveReportLoading = !isActiveReportReady && activeReportError === null;

  const activeLinkMode =
    kind === 'tactics' ? 'tactics' : kind === 'shortlist' ? 'shortlist' : 'club';

  const isClubLinkFinancesReady = activeLinkMode !== 'club' || isDependencyReady('finances');
  const isClubLinkFinancesError =
    activeLinkMode === 'club' &&
    !isClubLinkFinancesReady &&
    dependencies.finances.phase === 'error';
  const isClubLinkFinancesLoading =
    activeLinkMode === 'club' && !isClubLinkFinancesReady && !isClubLinkFinancesError;
  const clubLinkFinancesError = isClubLinkFinancesError
    ? (dependencies.finances.error ?? DEPENDENCY_ERROR_MESSAGES.finances)
    : null;

  const shortlistOptions: ResolvedShortlistOption[] = useMemo(() => {
    if (!shortlistBuilder) return [];
    return shortlistBuilder({
      shortlists,
      recruitmentTargets: recruitmentPool,
      players,
      clubName,
      currency: shareCurrency,
    });
  }, [shortlistBuilder, shortlists, recruitmentPool, players, clubName, shareCurrency]);

  const activeShortlist = useMemo(() => {
    if (shortlistOptions.length === 0) return null;
    return (
      shortlistOptions.find((option) => option.id === selectedShortlistId) ?? shortlistOptions[0]
    );
  }, [shortlistOptions, selectedShortlistId]);

  const isShortlistEmpty =
    kind === 'shortlist' && isActiveReportReady && (activeShortlist?.targets.length ?? 0) === 0;

  const isExportBlocked = !isActiveReportReady || isShortlistEmpty;

  const seasonRecapInput: SeasonRecapInput = useMemo(
    () => ({
      clubName,
      saveDate,
      players,
      matches,
      leagueStanding: hydratedFmSave?.decodedPayload?.leagueStanding ?? null,
      bankBalance: hydratedFmSave?.decodedPayload?.finances?.balance ?? null,
      runwayLabel: hydratedFmSave?.financialRunway?.status
        ? `Runway: ${hydratedFmSave.financialRunway.status}`
        : null,
      currencySymbol: shareCurrency,
      isFastSync,
    }),
    [clubName, saveDate, players, matches, hydratedFmSave, shareCurrency, isFastSync],
  );

  const seasonRecapReport = useMemo(
    () => (seasonRecapBuilder ? seasonRecapBuilder(seasonRecapInput) : null),
    [seasonRecapBuilder, seasonRecapInput],
  );

  const activeClubScope = useMemo(() => normalizeChronicleClubScope(clubName), [clubName]);

  const careerSpells = useMemo<CareerClubSpell[]>(
    () =>
      chronicleModule
        ? chronicleModule.selectCareerClubSpells(chronicleSnapshots, {
            activeClubName: clubName,
            currencySymbol: shareCurrency,
          })
        : [],
    [chronicleModule, chronicleSnapshots, clubName, shareCurrency],
  );

  const hasMultiClubChronicle = useMemo(
    () => hasMultiClubChronicleData(careerSpells, chronicleChapters, activeClubScope),
    [careerSpells, chronicleChapters, activeClubScope],
  );

  const effectiveChronicleScope: ChronicleScope = hasMultiClubChronicle
    ? (chronicleScopeOverride ?? 'all')
    : 'club';

  const chronicleExportPayload = useMemo<SaveChronicleExportInput | null>(
    () =>
      chronicleModule
        ? chronicleModule.buildSaveChronicleExportPayload({
            clubName,
            saveDate,
            scope: effectiveChronicleScope,
            chapters: chronicleChapters,
            snapshots: chronicleSnapshots,
            matches,
            careerSpells,
            recap: seasonRecapReport,
            currencySymbol: shareCurrency,
            isDemoMode,
          })
        : null,
    [
      chronicleModule,
      clubName,
      saveDate,
      effectiveChronicleScope,
      chronicleChapters,
      chronicleSnapshots,
      matches,
      careerSpells,
      seasonRecapReport,
      shareCurrency,
      isDemoMode,
    ],
  );

  const enrichedChronicleChapters = chronicleExportPayload?.chapters ?? EMPTY_ENRICHED_CHAPTERS;

  const context: ReportContext = useMemo(
    () => ({
      clubName,
      saveDate,
      players,
      staff,
      matches,
      finances: resolvedFinances,
      tactics: tacticsReport,
      shortlist: activeShortlist
        ? {
            name: activeShortlist.name,
            description: activeShortlist.description,
            items: activeShortlist.csvRows,
          }
        : null,
      seasonRecap: seasonRecapReport,
      chronicleChapters: enrichedChronicleChapters,
      currencySymbol: shareCurrency,
      isDemoMode,
      isFastSync,
    }),
    [
      clubName,
      saveDate,
      players,
      staff,
      matches,
      resolvedFinances,
      tacticsReport,
      activeShortlist,
      seasonRecapReport,
      enrichedChronicleChapters,
      shareCurrency,
      isDemoMode,
      isFastSync,
    ],
  );

  const cardModel = useMemo(() => buildReportCardModel(context, kind), [context, kind]);
  const cardSvg = useMemo(() => buildReportCardSvg(cardModel), [cardModel]);
  const previewSrc = useMemo(
    () => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(cardSvg)}`,
    [cardSvg],
  );

  const shareEncodeResult = useMemo(() => {
    let payload: SharePayload;
    let totalTargets: number | undefined;

    if (activeLinkMode === 'tactics') {
      if (!tacticsReport) {
        return {
          token: null,
          length: 0,
          trimmed: false,
          trimReasons: [] as string[],
          payload: null as SharePayload | null,
        };
      }
      payload = buildTacticsSharePayload({
        clubName: context.clubName,
        saveDate: context.saveDate,
        isDemoMode,
        formation: tacticsReport.formation,
        presetName: tacticsReport.presetName ?? activePresetName,
        mentality: tacticsReport.mentality ?? activePresetMentality,
        restDefenseStructure: tacticsReport.restDefenseStructure,
        restDefenseScore: tacticsReport.restDefenseScore,
        avgFitPct: tacticsReport.avgFitPct,
        teamInstructions: tacticsReport.teamInstructions,
        slots: tacticsReport.slots.map((slot) => ({
          slotId: slot.slotId,
          label: slot.label,
          playerName: slot.playerName,
          ipRole: slot.ipRole,
          oopRole: slot.oopRole,
          ipFitPct: slot.ipFitPct,
          oopFitPct: slot.oopFitPct,
          combinedFitPct: slot.combinedFitPct,
          abilityStars: slot.abilityStars,
        })),
      });
    } else if (activeLinkMode === 'shortlist') {
      if (!shortlistBuilder) {
        return {
          token: null,
          length: 0,
          trimmed: false,
          trimReasons: [] as string[],
          payload: null as SharePayload | null,
        };
      }
      const targets = activeShortlist?.targets ?? [];
      totalTargets = targets.length;
      payload = buildShortlistSharePayload({
        clubName: context.clubName,
        saveDate: context.saveDate,
        isDemoMode,
        shortlistName: activeShortlist?.name || 'Recruitment Shortlist',
        description: activeShortlist?.description,
        currency: shareCurrency,
        targets,
      });
    } else {
      if (!isClubLinkFinancesReady) {
        return {
          token: null,
          length: 0,
          trimmed: false,
          trimReasons: [] as string[],
          payload: null as SharePayload | null,
        };
      }
      payload = buildClubSharePayloadV2({
        ...context,
        currency: shareCurrency,
        currencySymbol: shareCurrency,
        tactic: {
          formation: tacticsReport?.formation ?? activeShape,
          presetName: tacticsReport?.presetName ?? activePresetName,
          mentality: tacticsReport?.mentality ?? activePresetMentality,
          ...(tacticsReport ? { restDefenseScore: tacticsReport.restDefenseScore } : {}),
        },
      });
    }

    return encodeSharePayloadWithBudget(payload, totalTargets);
  }, [
    activeLinkMode,
    isClubLinkFinancesReady,
    context,
    tacticsReport,
    shortlistBuilder,
    activeShape,
    activePresetName,
    activePresetMentality,
    activeShortlist,
    shareCurrency,
    isDemoMode,
  ]);

  const shareContents = useMemo(
    () => (shareEncodeResult.payload ? describeSharePayload(shareEncodeResult.payload) : []),
    [shareEncodeResult.payload],
  );

  const shareClubTitle = shareEncodeResult.payload?.club ?? clubName;

  const linkMeta = useMemo(() => {
    if (activeLinkMode === 'tactics') {
      return {
        buttonLabel: 'Share tactic pitch link',
        buttonHint: 'Interactive 2D pitch, 11 IP/OOP slots & instructions',
        disclosureHeading: 'What the tactic pitch link shows',
        shareTitle: `${shareClubTitle} — FM27 tactic pitch`,
        shareText: 'Read-only FM27 dual-phase tactic pitch.',
        sharedToast: 'Tactic pitch link shared.',
        copiedToast: 'Read-only tactic pitch link copied to your clipboard.',
      };
    }
    if (activeLinkMode === 'shortlist') {
      return {
        buttonLabel: 'Share shortlist link',
        buttonHint: 'Read-only recruitment targets (visible stats only)',
        disclosureHeading: 'What the shortlist link shows',
        shareTitle: `${shareClubTitle} — FM27 recruitment shortlist`,
        shareText: 'Read-only FM27 recruitment shortlist.',
        sharedToast: 'Shortlist link shared.',
        copiedToast: 'Read-only shortlist link copied to your clipboard.',
      };
    }
    return {
      buttonLabel: 'Share club summary link',
      buttonHint: `Read-only club overview (not ${REPORT_LABELS[kind].toLowerCase()}-only)`,
      disclosureHeading: 'What the club summary link shows',
      shareTitle: `${shareClubTitle} — FM27 club summary`,
      shareText: 'Read-only FM27 club summary.',
      sharedToast: 'Club summary link shared.',
      copiedToast: 'Read-only club summary link copied to your clipboard.',
    };
  }, [activeLinkMode, kind, shareClubTitle]);

  const lengthPct = Math.min(
    100,
    Math.round((shareEncodeResult.length / SHARE_TOKEN_MAX_LENGTH) * 100),
  );
  const lengthBarTone =
    shareEncodeResult.token === null
      ? isActiveReportLoading || isClubLinkFinancesLoading
        ? 'bg-slate-600'
        : 'bg-rose-500'
      : lengthPct >= 85
        ? 'bg-amber-400'
        : 'bg-emerald-500';

  const notify = (message: string, tone: FeedbackTone = 'success') => onToast?.(message, tone);

  const handleSelectKind = (nextKind: ReportKind) => {
    setKind(nextKind);
    setShareUrl(null);
  };

  const retryDependencies = (depsToRetry: ReportDependencyKey[]) => {
    if (depsToRetry.length === 0) return;
    for (const dep of depsToRetry) {
      failedDepsRef.current.delete(dep);
      if (dep === 'save_chronicle') {
        failedChronicleKeyRef.current = null;
      }
    }
    setDependencies((prev) => {
      const next = { ...prev };
      for (const dep of depsToRetry) {
        next[dep] = { phase: 'idle', error: null };
      }
      return next;
    });
    setRetryNonces((prev) => {
      const next = { ...prev };
      for (const dep of depsToRetry) {
        next[dep] = prev[dep] + 1;
      }
      return next;
    });
  };

  const handleRetryActiveReport = () => {
    retryDependencies(failedRequiredDependencies);
  };

  const handleRetryClubLinkFinances = () => {
    retryDependencies(['finances']);
  };

  const resolveSeasonRecapReport = async (): Promise<SeasonRecapReport> => {
    if (seasonRecapReport) return seasonRecapReport;
    const mod = await resolvedLoaders.loadSeasonRecap();
    setSeasonRecapBuilder(() => mod.buildSeasonRecapReport);
    setDependencyState('season_recap', { phase: 'ready', error: null });
    return mod.buildSeasonRecapReport(seasonRecapInput);
  };

  const resolveChronicleExportPayload = async (
    recap: SeasonRecapReport,
  ): Promise<SaveChronicleExportInput> => {
    if (loadedChronicleKey === chronicleDataKey && chronicleModule) {
      return chronicleModule.buildSaveChronicleExportPayload({
        clubName,
        saveDate,
        scope: effectiveChronicleScope,
        chapters: chronicleChapters,
        snapshots: chronicleSnapshots,
        matches,
        careerSpells,
        recap,
        currencySymbol: shareCurrency,
        isDemoMode,
      });
    }
    const inFlight =
      chronicleLoadRef.current?.key === chronicleDataKey
        ? chronicleLoadRef.current.promise
        : loadChronicleData();
    const result = await inFlight;
    setChronicleModule(result.module);
    setChronicleChapters(result.chapters);
    setChronicleSnapshots(result.snapshots);
    setLoadedChronicleKey(chronicleDataKey);
    setDependencyState('save_chronicle', { phase: 'ready', error: null });
    const loadedSpells = result.module.selectCareerClubSpells(result.snapshots, {
      activeClubName: clubName,
      currencySymbol: shareCurrency,
    });
    const resolvedScope: ChronicleScope = hasMultiClubChronicleData(
      loadedSpells,
      result.chapters,
      activeClubScope,
    )
      ? (chronicleScopeOverride ?? 'all')
      : 'club';
    return result.module.buildSaveChronicleExportPayload({
      clubName,
      saveDate,
      scope: resolvedScope,
      chapters: result.chapters,
      snapshots: result.snapshots,
      matches,
      careerSpells: loadedSpells,
      recap,
      currencySymbol: shareCurrency,
      isDemoMode,
    });
  };

  const reportExportFailure = (
    format: 'html' | 'markdown' | 'csv' | 'png' | 'print',
    stage: 'prepare' | 'download' | 'render' | 'print',
    error?: unknown,
  ) =>
    reportWorkflowFailure({
      scope: 'report.export',
      stage,
      ...(error !== undefined
        ? { error }
        : { message: `Report export ${stage} failed (${kind}, ${format})` }),
      context: { operation: kind, fileType: format },
      event: {
        name: 'report_export_failed',
        properties: { report_kind: kind, format, stage },
      },
    });

  const reportShareLinkFailure = (
    reason: 'payload_too_large' | 'share_failed' | 'copy_failed',
    error?: unknown,
  ) =>
    reportWorkflowFailure({
      scope: 'report.share_link',
      stage: reason,
      ...(error !== undefined
        ? { error }
        : { message: `Share link ${reason} (${activeLinkMode})` }),
      context: { operation: kind, mode: activeLinkMode },
      event: {
        name: 'share_link_failed',
        properties: { mode: activeLinkMode, reason },
      },
    });

  const resolveSeasonRecapForExport = async (
    recap: SeasonRecapReport,
  ): Promise<SeasonRecapReport> => {
    if (!recap.hasData || (recap.managerReportCard && recap.dataGraphics)) {
      return recap;
    }
    const mod = await resolvedLoaders.loadSeasonRecap();
    if (typeof mod.enrichSeasonRecapForExport === 'function') {
      return mod.enrichSeasonRecapForExport(recap, seasonRecapInput);
    }
    return recap;
  };

  const handleExportStandaloneHtml = async () => {
    if (!isActiveReportReady) return;
    const isChronicle = kind === 'save_chronicle';
    setBusy('html');
    try {
      const [recap, exportMod] = await Promise.all([
        resolveSeasonRecapReport(),
        resolvedLoaders.loadChronicleExport(),
      ]);
      const chroniclePayload = isChronicle ? await resolveChronicleExportPayload(recap) : null;
      const exportRecap = isChronicle ? recap : await resolveSeasonRecapForExport(recap);
      const html = chroniclePayload
        ? exportMod.buildSaveChronicleHtml(chroniclePayload)
        : exportMod.buildSeasonRecapHtml(exportRecap, { isDemoMode });
      const filename = exportMod.buildChronicleExportFilename(
        clubName,
        saveDate,
        isChronicle ? 'save-chronicle' : 'season-recap',
        'html',
        isDemoMode,
      );
      const ok = downloadTextFile(filename, html, 'text/html');
      if (ok) {
        captureEvent(
          'report_exported',
          chroniclePayload
            ? { report_kind: kind, format: 'html', chronicle_scope: chroniclePayload.scope }
            : { report_kind: kind, format: 'html' },
        );
        notify(`${REPORT_LABELS[kind]} HTML saved.`);
      } else {
        reportExportFailure('html', 'download');
        notify('Could not save the HTML file in this browser.', 'error');
      }
    } catch (err) {
      reportExportFailure('html', 'prepare', err);
      notify(`Could not prepare the ${REPORT_LABELS[kind]} HTML export.`, 'error');
    } finally {
      setBusy(null);
    }
  };

  const handleExportMarkdown = async () => {
    if (!isActiveReportReady) return;
    const isChronicle = kind === 'save_chronicle';
    setBusy('markdown');
    try {
      const [recap, exportMod] = await Promise.all([
        resolveSeasonRecapReport(),
        resolvedLoaders.loadChronicleExport(),
      ]);
      const chroniclePayload = isChronicle ? await resolveChronicleExportPayload(recap) : null;
      const exportRecap = isChronicle ? recap : await resolveSeasonRecapForExport(recap);
      const markdown = chroniclePayload
        ? exportMod.buildSaveChronicleMarkdown(chroniclePayload)
        : exportMod.buildSeasonRecapMarkdown(exportRecap, { isDemoMode });
      const filename = exportMod.buildChronicleExportFilename(
        clubName,
        saveDate,
        isChronicle ? 'save-chronicle' : 'season-recap',
        'md',
        isDemoMode,
      );
      const ok = downloadTextFile(filename, markdown, 'text/markdown');
      if (ok) {
        captureEvent(
          'report_exported',
          chroniclePayload
            ? { report_kind: kind, format: 'markdown', chronicle_scope: chroniclePayload.scope }
            : { report_kind: kind, format: 'markdown' },
        );
        notify(`${REPORT_LABELS[kind]} Markdown saved.`);
      } else {
        reportExportFailure('markdown', 'download');
        notify('Could not save the Markdown file in this browser.', 'error');
      }
    } catch (err) {
      reportExportFailure('markdown', 'prepare', err);
      notify(`Could not prepare the ${REPORT_LABELS[kind]} Markdown export.`, 'error');
    } finally {
      setBusy(null);
    }
  };

  const handleCsv = () => {
    if (isExportBlocked) return;
    const csv = buildReportCsv(kind, context);
    const filename = buildReportFileName(kind, context, 'csv');
    const ok = downloadTextFile(filename, csv, 'text/csv');
    if (ok) {
      captureEvent('report_exported', { report_kind: kind, format: 'csv' });
      notify(`${REPORT_LABELS[kind]} CSV saved.`);
    } else {
      reportExportFailure('csv', 'download');
      notify('Could not save the CSV in this browser.', 'error');
    }
  };

  const handlePng = async () => {
    if (isExportBlocked) return;
    setBusy('png');
    try {
      const ok = await downloadReportCardPng(cardSvg, buildReportFileName(kind, context, 'png'));
      if (ok) {
        captureEvent('report_exported', { report_kind: kind, format: 'png' });
        notify(`${REPORT_LABELS[kind]} card saved as PNG.`);
      } else {
        reportExportFailure('png', 'render');
        notify('Could not build the PNG in this browser.', 'error');
      }
    } catch (err) {
      reportExportFailure('png', 'render', err);
      notify('Could not build the PNG in this browser.', 'error');
    } finally {
      setBusy(null);
    }
  };

  const handlePrint = () => {
    if (isExportBlocked) return;
    const report = buildPrintableReportHtml(cardModel, buildReportRows(kind, context));
    const ok = printHtmlDocument(report.html);
    if (ok) {
      captureEvent('report_exported', { report_kind: kind, format: 'print' });
      notify('Print sheet ready. Choose Save as PDF to keep a copy.');
    } else {
      reportExportFailure('print', 'print');
      notify('This browser would not open the print sheet.', 'error');
    }
  };

  const handleShareLink = async () => {
    if (isExportBlocked) return;
    setBusy('link');
    try {
      const { token } = shareEncodeResult;
      if (!token) {
        reportShareLinkFailure('payload_too_large');
        notify('This summary is too large to put in a link.', 'error');
        return;
      }
      const url = buildShareUrl(window.location.origin, window.location.pathname, token);
      setShareUrl(url);
      const outcome = await shareReportLink({
        title: linkMeta.shareTitle,
        text: linkMeta.shareText,
        url,
      });
      if (outcome === 'shared' || outcome === 'copied') {
        captureEvent('club_summary_link_shared', { method: outcome, mode: activeLinkMode });
      }
      if (outcome === 'shared') notify(linkMeta.sharedToast);
      else if (outcome === 'copied') notify(linkMeta.copiedToast);
      else if (outcome === 'failed') {
        reportShareLinkFailure('share_failed');
        notify('Could not copy the link. Select it below instead.', 'error');
      }
    } catch (err) {
      reportShareLinkFailure('share_failed', err);
      notify('Could not copy the link. Select it below instead.', 'error');
    } finally {
      setBusy(null);
    }
  };

  const handleCopyAgain = async () => {
    if (!shareUrl) return;
    const ok = await copyTextToClipboard(shareUrl);
    if (ok) {
      notify('Link copied.');
    } else {
      reportShareLinkFailure('copy_failed');
      notify('Could not copy the link. Select it instead.', 'error');
    }
  };

  return (
    <MobileSheetFrame
      isOpen={isOpen}
      onClose={onClose}
      ariaLabel="Share and export"
      alignTopDesktop
      header={
        <div className="min-w-0">
          <SectionHeading level={2} scale="section" className="text-slate-100">
            Share &amp; export
          </SectionHeading>
          <p className="type-body text-slate-400">
            Pick a report below — CSV, PNG, Print and read-only links match your selection.
          </p>
          {isDemoMode && (
            <StatusBadge
              tone="warning"
              size="sm"
              wrap
              data-testid="share-demo-mode-notice"
              className="mt-1.5"
            >
              Demo Mode · Sample club data — exports and links are labelled as demo data
            </StatusBadge>
          )}
        </div>
      }
    >
      <div className="space-y-4">
        {isFastSync && (
          <PartialSaveNotice
            variant="inline"
            tone="amber"
            testId="share-fast-sync-notice"
            title="Fast Sync · Partial save data"
            description="Match history and player season stats need a Full Sync. Exports and club links remain available and are labelled as partial data."
            actionLabel="Run Full Sync"
            onAction={
              onRequestFullSync
                ? () => {
                    onClose();
                    onRequestFullSync();
                  }
                : undefined
            }
          />
        )}
        <section className="space-y-2" aria-label="Choose a report">
          <SectionHeading level={3} scale="card" className="text-slate-200">
            1. Choose report
          </SectionHeading>
          <div role="group" aria-label="Report to export" className="flex flex-wrap gap-1.5">
            {REPORT_KINDS.map((option) => {
              const selected = option === kind;
              return (
                <button
                  key={option}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => handleSelectKind(option)}
                  className={`min-h-[44px] max-w-full min-w-0 px-3 py-2 rounded-xl border text-xs font-semibold text-center whitespace-normal break-words transition-colors cursor-pointer ${
                    selected
                      ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-200'
                      : 'border-slate-700 bg-slate-800/70 text-slate-300 hover:bg-slate-800'
                  }`}
                >
                  {REPORT_LABELS[option]}
                </button>
              );
            })}
          </div>
          <p className="type-body text-slate-400">{REPORT_HINTS[kind]}</p>

          {kind === 'shortlist' && (
            <div className="pt-1 space-y-1.5">
              <label
                htmlFor="share-shortlist-select"
                className="block type-label font-semibold uppercase tracking-wider text-slate-400"
              >
                Saved shortlist
              </label>
              {shortlistOptions.length > 0 && (
                <select
                  id="share-shortlist-select"
                  value={activeShortlist?.id ?? ''}
                  onChange={(event) => {
                    setSelectedShortlistId(event.target.value);
                    setShareUrl(null);
                  }}
                  className="min-h-[44px] w-full rounded-xl border border-slate-700 bg-slate-900 px-3 text-sm text-slate-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
                >
                  {shortlistOptions.map((option) => (
                    <option key={option.id} value={option.id}>
                      {option.name} ({option.targets.length}{' '}
                      {option.targets.length === 1 ? 'target' : 'targets'})
                    </option>
                  ))}
                </select>
              )}
              {isShortlistEmpty && (
                <p className="rounded-xl border border-slate-800 bg-slate-900/70 px-3 py-2 text-xs text-slate-400">
                  No saved shortlists or recruitment targets yet. Add targets in Transfers to share
                  a shortlist link.
                </p>
              )}
            </div>
          )}

          {kind === 'save_chronicle' && isActiveReportReady && hasMultiClubChronicle && (
            <div className="pt-1 space-y-1.5">
              <span className="block type-label font-semibold uppercase tracking-wider text-slate-400">
                Chronicle scope
              </span>
              <div
                role="group"
                aria-label="Chronicle scope"
                className="inline-flex items-center rounded-xl border border-slate-700 bg-slate-900 p-0.5"
              >
                {(
                  [
                    ['club', 'This Club'],
                    ['all', 'All Clubs'],
                  ] as const
                ).map(([scopeKey, label]) => {
                  const active = effectiveChronicleScope === scopeKey;
                  return (
                    <button
                      key={scopeKey}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setChronicleScopeOverride(scopeKey)}
                      className={`min-h-[44px] desktop-shell:min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                        active
                          ? 'bg-sky-500/15 border border-sky-500/40 text-sky-300'
                          : 'border border-transparent text-slate-400 hover:text-slate-100'
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </section>

        <section
          className="space-y-2"
          aria-label="Export actions"
          aria-busy={isActiveReportLoading}
        >
          <SectionHeading level={3} scale="card" className="text-slate-200">
            2. Export {REPORT_LABELS[kind]}
          </SectionHeading>
          {activeReportError && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
              <div
                role="alert"
                aria-live="assertive"
                aria-atomic="true"
                className="flex items-center gap-2 min-w-0 flex-1"
              >
                <AlertTriangle className="w-4 h-4 shrink-0 text-rose-300" aria-hidden="true" />
                <span>{activeReportError}</span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={handleRetryActiveReport}
                  className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-rose-400/50 bg-rose-500/20 hover:bg-rose-500/30 px-3 text-xs font-semibold text-rose-100 transition-colors cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                  Retry
                </button>
              </div>
            </div>
          )}
          {isActiveReportLoading && (
            <div
              role="status"
              aria-live="polite"
              aria-atomic="true"
              className="flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-900/70 px-3 py-2 text-xs text-slate-300"
            >
              <Loader2
                className="w-4 h-4 shrink-0 text-emerald-400 animate-spin"
                aria-hidden="true"
              />
              <span>Loading {REPORT_LABELS[kind]} report…</span>
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {(kind === 'season_recap' || kind === 'save_chronicle') && (
              <>
                <button
                  type="button"
                  onClick={() => void handleExportStandaloneHtml()}
                  disabled={busy === 'html' || !isActiveReportReady}
                  className={actionClass}
                >
                  <Download className="w-4 h-4 text-sky-400 shrink-0" />
                  <span className="min-w-0">
                    {busy === 'html' ? 'Preparing HTML…' : `Export ${REPORT_LABELS[kind]} HTML`}
                    <span className="block type-meta font-normal text-slate-400">
                      Self-contained offline HTML magazine
                    </span>
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleExportMarkdown()}
                  disabled={busy === 'markdown' || !isActiveReportReady}
                  className={actionClass}
                >
                  <FileText className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span className="min-w-0">
                    {busy === 'markdown'
                      ? 'Preparing Markdown…'
                      : `Export ${REPORT_LABELS[kind]} Markdown`}
                    <span className="block type-meta font-normal text-slate-400">
                      Portable .md story for notes or posts
                    </span>
                  </span>
                </button>
              </>
            )}
            <button
              type="button"
              onClick={handleCsv}
              disabled={isExportBlocked}
              className={actionClass}
            >
              <Download className="w-4 h-4 text-emerald-400 shrink-0" />
              <span className="min-w-0">
                Download {REPORT_LABELS[kind]} CSV
                <span className="block type-meta font-normal text-slate-400">
                  Spreadsheet file ({buildReportFileName(kind, context, 'csv')})
                </span>
              </span>
            </button>
            <button
              type="button"
              onClick={() => void handlePng()}
              disabled={busy === 'png' || isExportBlocked}
              className={actionClass}
            >
              <ImageIcon className="w-4 h-4 text-sky-400 shrink-0" />
              <span className="min-w-0">
                {busy === 'png' ? 'Building PNG…' : `Save ${REPORT_LABELS[kind]} PNG`}
                <span className="block type-meta font-normal text-slate-400">
                  1080 × 1350 card for chat or posts
                </span>
              </span>
            </button>
            <button
              type="button"
              onClick={handlePrint}
              disabled={isExportBlocked}
              className={actionClass}
            >
              <Printer className="w-4 h-4 text-amber-400 shrink-0" />
              <span className="min-w-0">
                Print / PDF {REPORT_LABELS[kind]}
                <span className="block type-meta font-normal text-slate-400">
                  A4 sheet with the {REPORT_LABELS[kind].toLowerCase()} card &amp; table
                </span>
              </span>
            </button>
            <button
              type="button"
              onClick={() => void handleShareLink()}
              disabled={
                busy === 'link' ||
                !shareEncodeResult.token ||
                isExportBlocked ||
                !isClubLinkFinancesReady
              }
              className={actionClass}
            >
              {isClubLinkFinancesLoading ? (
                <Loader2
                  className="w-4 h-4 text-sky-400 shrink-0 animate-spin"
                  aria-hidden="true"
                />
              ) : (
                <Share2 className="w-4 h-4 text-sky-400 shrink-0" />
              )}
              <span className="min-w-0">
                {busy === 'link'
                  ? 'Preparing link…'
                  : isClubLinkFinancesLoading
                    ? 'Loading finances for link…'
                    : linkMeta.buttonLabel}
                <span className="block type-meta font-normal text-slate-400">
                  {isClubLinkFinancesLoading
                    ? 'Waiting for financial summary before building the club link'
                    : clubLinkFinancesError
                      ? 'Financial summary could not be loaded'
                      : linkMeta.buttonHint}
                </span>
              </span>
            </button>
          </div>
          {clubLinkFinancesError && kind !== 'finances' && (
            <div
              data-testid="club-link-finances-error"
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200"
            >
              <div
                role="status"
                aria-live="polite"
                aria-atomic="true"
                className="flex items-center gap-2 min-w-0 flex-1"
              >
                <AlertTriangle className="w-4 h-4 shrink-0 text-rose-300" aria-hidden="true" />
                <span>{clubLinkFinancesError}</span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={handleRetryClubLinkFinances}
                  className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-rose-400/50 bg-rose-500/20 hover:bg-rose-500/30 px-3 text-xs font-semibold text-rose-100 transition-colors cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                  Retry finances
                </button>
              </div>
            </div>
          )}
        </section>

        <section className="space-y-2" aria-label="Report card preview">
          <SectionHeading level={3} scale="card" className="text-slate-200">
            {cardModel.title} preview
          </SectionHeading>
          <div className="flex items-start gap-3">
            <img
              src={previewSrc}
              alt={`Preview of the ${cardModel.clubName} ${cardModel.title.toLowerCase()}`}
              width={180}
              height={225}
              className="w-[120px] sm:w-[160px] rounded-xl border border-slate-700 bg-slate-900 shrink-0"
            />
            <div className="min-w-0 space-y-1 type-meta text-slate-400">
              <p className="text-sm font-semibold text-slate-200">
                {cardModel.clubName} · {cardModel.title}
              </p>
              <p>{formatDisplayDate(cardModel.saveDate)}</p>
              <p>
                {cardModel.headline
                  .slice(0, 3)
                  .map((stat) => `${stat.label}: ${stat.value}`)
                  .join(' · ')}
              </p>
              <p>Saved as {buildReportFileName(kind, context, 'png')}.</p>
            </div>
          </div>
        </section>

        <section className="space-y-2" aria-label="What the shared link contains">
          <div className="flex items-center justify-between gap-2">
            <SectionHeading level={3} scale="card" className="text-slate-200">
              {linkMeta.disclosureHeading}
            </SectionHeading>
            <span
              data-testid="share-link-length-guardrail"
              className="text-xs font-medium text-slate-400 tabular-nums"
            >
              {shareEncodeResult.length.toLocaleString()} /{' '}
              {SHARE_TOKEN_MAX_LENGTH.toLocaleString()} chars
            </span>
          </div>

          <div
            aria-hidden="true"
            className="h-1.5 w-full rounded-full bg-slate-800 overflow-hidden"
          >
            <div
              className={`h-full rounded-full transition-all ${lengthBarTone}`}
              style={{ width: `${lengthPct}%` }}
            />
          </div>

          {shareEncodeResult.trimmed && shareEncodeResult.trimReasons.length > 0 && (
            <div
              role="status"
              data-testid="share-link-trim-notice"
              className="flex items-start gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-200"
            >
              <AlertTriangle
                className="w-4 h-4 mt-0.5 shrink-0 text-amber-300"
                aria-hidden="true"
              />
              <div className="space-y-0.5">
                {shareEncodeResult.trimReasons.map((reason) => (
                  <p key={reason}>{reason}</p>
                ))}
              </div>
            </div>
          )}

          <ul className="space-y-1 type-meta text-slate-300 list-disc pl-4">
            {shareContents.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          <p className="type-body text-slate-400">
            The link carries this summary inside the address, so it works without a server. Anyone
            you send it to sees a read-only page and nothing is written to their save or yours.
          </p>
          {shareUrl && (
            <div className="space-y-1.5">
              <label htmlFor="share-link-url" className="block type-label text-slate-400">
                Your link
              </label>
              <div className="flex gap-2">
                <input
                  id="share-link-url"
                  readOnly
                  value={shareUrl}
                  onFocus={(event) => event.currentTarget.select()}
                  className="min-w-0 flex-1 min-h-[44px] rounded-xl border border-slate-700 bg-slate-900 px-3 text-xs text-slate-200"
                />
                <button
                  type="button"
                  onClick={() => void handleCopyAgain()}
                  className="min-h-[44px] min-w-[44px] shrink-0 inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 hover:bg-slate-700 px-3 text-xs font-semibold text-slate-100 transition-colors cursor-pointer"
                >
                  <Link2 className="w-4 h-4" />
                  Copy
                </button>
              </div>
            </div>
          )}
        </section>

        <p className="flex items-start gap-2 type-body text-slate-400 border-t border-slate-800 pt-3">
          <FileText className="w-3.5 h-3.5 mt-0.5 shrink-0 text-slate-500" />
          <span>
            Exports are made on this device from the save you loaded. Nothing is uploaded, and no
            file is created until you tap an export.
          </span>
        </p>
      </div>
    </MobileSheetFrame>
  );
};
