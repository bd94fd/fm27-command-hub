/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Download,
  FileText,
  Image as ImageIcon,
  Link2,
  Printer,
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
import type { enrichChronicleChapters } from '../utils/saveChronicle';
import { useWorkspaceSession } from '../context/WorkspaceSessionContext';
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
import { captureEvent } from '../utils/telemetry';
import { useCurrency } from '../context/CurrencyContext';
import { DEFAULT_CURRENCY_SYMBOL, resolveCurrencySymbol } from '../utils/formatting';
import { MobileSheetFrame } from './MobileSheetFrame';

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
  onToast?: (message: string, tone?: FeedbackTone) => void;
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

const actionClass =
  'min-h-[48px] w-full inline-flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-800/70 hover:bg-slate-800 px-3 py-2 text-left text-sm font-semibold text-slate-100 transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed';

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
  onToast,
}) => {
  const { currencySymbol } = useCurrency();
  const { isDemoMode, sessionResetNonce, storage } = useWorkspaceSession();
  const [kind, setKind] = useState<ReportKind>(initialKind);
  const [selectedShortlistId, setSelectedShortlistId] = useState<string>('');
  const [busy, setBusy] = useState<null | 'png' | 'link'>(null);
  const [shareUrl, setShareUrl] = useState<string | null>(null);
  const [chronicleChapters, setChronicleChapters] = useState<ChronicleChapter[]>([]);
  const [chronicleSnapshots, setChronicleSnapshots] = useState<SaveHistoryPoint[]>([]);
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
  const [chronicleEnricher, setChronicleEnricher] = useState<typeof enrichChronicleChapters | null>(
    null,
  );

  useEffect(() => {
    if (isOpen) {
      setKind(initialKind);
      setShareUrl(null);
    }
  }, [isOpen, initialKind]);

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;

    if (finances === undefined && !financesBuilder) {
      void import('../utils/clubFinances').then((mod) => {
        if (!cancelled) {
          setFinancesBuilder(() => mod.buildFinancesPanelFromSave);
        }
      });
    }

    if (kind === 'tactics' && !tacticsBuilder) {
      void import('../utils/pitchTacticHelpers').then((mod) => {
        if (!cancelled) {
          setTacticsBuilder(() => mod.buildTacticsReportData);
        }
      });
    }

    if (kind === 'shortlist' && !shortlistBuilder) {
      void import('../utils/shortlistShareBuilder').then((mod) => {
        if (!cancelled) {
          setShortlistBuilder(() => mod.buildShareableShortlistOptions);
        }
      });
    }

    if ((kind === 'season_recap' || kind === 'save_chronicle') && !seasonRecapBuilder) {
      void import('../utils/seasonRecapAwards').then((mod) => {
        if (!cancelled) {
          setSeasonRecapBuilder(() => mod.buildSeasonRecapReport);
        }
      });
    }

    if (kind === 'save_chronicle') {
      void Promise.all([
        import('../services/chronicleStorage'),
        chronicleEnricher ? Promise.resolve(null) : import('../utils/saveChronicle'),
      ]).then(([storageMod, chronicleMod]) => {
        if (cancelled) return;
        if (chronicleMod) {
          setChronicleEnricher(() => chronicleMod.enrichChronicleChapters);
        }
        const adapter = storageMod.createChronicleStorageAdapter({
          isDemoMode,
          storage,
          sessionResetNonce,
        });
        return Promise.all([adapter.listChapters(clubName), adapter.listHistoryPoints()]).then(
          ([loadedChapters, loadedSnapshots]) => {
            if (cancelled) return;
            setChronicleChapters(loadedChapters);
            setChronicleSnapshots(loadedSnapshots);
          },
        );
      });
    }

    return () => {
      cancelled = true;
    };
  }, [
    isOpen,
    kind,
    clubName,
    finances,
    financesBuilder,
    tacticsBuilder,
    shortlistBuilder,
    seasonRecapBuilder,
    chronicleEnricher,
    isDemoMode,
    storage,
    sessionResetNonce,
    idbSyncNonce,
  ]);

  useEffect(() => {
    if (!isOpen || kind !== 'save_chronicle' || isDemoMode) return;
    let active = true;
    let unsubChronicle: (() => void) | null = null;
    let unsubSnapshots: (() => void) | null = null;
    void import('../services/crossTabSync').then(({ subscribeCrossTabStore }) => {
      if (!active) return;
      const bump = () => {
        if (!active) return;
        setIdbSyncNonce((nonce) => nonce + 1);
      };
      unsubChronicle = subscribeCrossTabStore('chronicleChapters', bump);
      unsubSnapshots = subscribeCrossTabStore('snapshotHistory', bump);
    });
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

  const shortlistOptions: ResolvedShortlistOption[] = useMemo(() => {
    if (shortlistBuilder) {
      return shortlistBuilder({
        shortlists,
        recruitmentTargets: recruitmentPool,
        players,
        clubName,
        currency: shareCurrency,
      });
    }
    const fallback: ResolvedShortlistOption[] = shortlists.map((sl) => ({
      id: sl.id,
      name: sl.name,
      description: sl.description || '',
      targets: sl.playerIds.map((pid) => ({
        name: pid,
        position: '',
        age: null,
        currentClub: '',
        tierLabel: '',
        bestIpRole: '',
        ipRoleFitPct: null,
        feeLabel: '',
        contractLabel: '',
      })),
      csvRows: [],
    }));
    if (recruitmentPool.length > 0) {
      fallback.push({
        id: 'fm-in-game-shortlist',
        name: `${clubName} Recruitment Shortlist`,
        description: 'Live recruitment targets',
        targets: recruitmentPool.map((t) => ({
          name: t.name,
          position: t.primaryPosition || '',
          age: t.age ?? null,
          currentClub: t.currentClub || '',
          tierLabel: '',
          bestIpRole: t.primaryPosition || '',
          ipRoleFitPct: null,
          feeLabel: '',
          contractLabel: t.expires || '',
        })),
        csvRows: [],
      });
    }
    return fallback;
  }, [shortlistBuilder, shortlists, recruitmentPool, players, clubName, shareCurrency]);

  const activeShortlist = useMemo(() => {
    if (shortlistOptions.length === 0) return null;
    return (
      shortlistOptions.find((option) => option.id === selectedShortlistId) ?? shortlistOptions[0]
    );
  }, [shortlistOptions, selectedShortlistId]);

  const isShortlistEmpty = kind === 'shortlist' && (activeShortlist?.targets.length ?? 0) === 0;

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
    }),
    [clubName, saveDate, players, matches, hydratedFmSave, shareCurrency],
  );

  const seasonRecapReport = useMemo(
    () => (seasonRecapBuilder ? seasonRecapBuilder(seasonRecapInput) : null),
    [seasonRecapBuilder, seasonRecapInput],
  );

  const enrichedChronicleChapters = useMemo(
    () =>
      chronicleEnricher
        ? chronicleEnricher({
            clubName,
            chapters: chronicleChapters,
            snapshots: chronicleSnapshots,
            matches,
            recapReport: seasonRecapReport,
            currencySymbol: shareCurrency,
          })
        : [],
    [
      chronicleEnricher,
      clubName,
      chronicleChapters,
      chronicleSnapshots,
      matches,
      seasonRecapReport,
      shareCurrency,
    ],
  );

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
    ],
  );

  const cardModel = useMemo(() => buildReportCardModel(context, kind), [context, kind]);
  const cardSvg = useMemo(() => buildReportCardSvg(cardModel), [cardModel]);
  const previewSrc = useMemo(
    () => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(cardSvg)}`,
    [cardSvg],
  );

  const activeLinkMode =
    kind === 'tactics' ? 'tactics' : kind === 'shortlist' ? 'shortlist' : 'club';

  const shareEncodeResult = useMemo(() => {
    let payload: SharePayload;
    let totalTargets: number | undefined;

    if (activeLinkMode === 'tactics') {
      payload = buildTacticsSharePayload({
        clubName: context.clubName,
        saveDate: context.saveDate,
        formation: tacticsReport?.formation ?? activeShape,
        presetName: tacticsReport?.presetName ?? activePresetName,
        mentality: tacticsReport?.mentality ?? activePresetMentality,
        restDefenseStructure: tacticsReport?.restDefenseStructure ?? '3+2',
        restDefenseScore: tacticsReport?.restDefenseScore ?? 0,
        avgFitPct: tacticsReport?.avgFitPct ?? 0,
        teamInstructions: tacticsReport?.teamInstructions ?? null,
        slots: (tacticsReport?.slots ?? []).map((slot) => ({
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
      const targets = activeShortlist?.targets ?? [];
      totalTargets = targets.length;
      payload = buildShortlistSharePayload({
        clubName: context.clubName,
        saveDate: context.saveDate,
        shortlistName: activeShortlist?.name || 'Recruitment Shortlist',
        description: activeShortlist?.description,
        currency: shareCurrency,
        targets,
      });
    } else {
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
    context,
    tacticsReport,
    activeShape,
    activePresetName,
    activePresetMentality,
    activeShortlist,
    shareCurrency,
  ]);

  const shareContents = useMemo(
    () => describeSharePayload(shareEncodeResult.payload),
    [shareEncodeResult.payload],
  );

  const linkMeta = useMemo(() => {
    if (activeLinkMode === 'tactics') {
      return {
        buttonLabel: 'Share tactic pitch link',
        buttonHint: 'Interactive 2D pitch, 11 IP/OOP slots & instructions',
        disclosureHeading: 'What the tactic pitch link shows',
        shareTitle: `${shareEncodeResult.payload.club} — FM27 tactic pitch`,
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
        shareTitle: `${shareEncodeResult.payload.club} — FM27 recruitment shortlist`,
        shareText: 'Read-only FM27 recruitment shortlist.',
        sharedToast: 'Shortlist link shared.',
        copiedToast: 'Read-only shortlist link copied to your clipboard.',
      };
    }
    return {
      buttonLabel: 'Share club summary link',
      buttonHint: `Read-only club overview (not ${REPORT_LABELS[kind].toLowerCase()}-only)`,
      disclosureHeading: 'What the club summary link shows',
      shareTitle: `${shareEncodeResult.payload.club} — FM27 club summary`,
      shareText: 'Read-only FM27 club summary.',
      sharedToast: 'Club summary link shared.',
      copiedToast: 'Read-only club summary link copied to your clipboard.',
    };
  }, [activeLinkMode, kind, shareEncodeResult.payload.club]);

  const lengthPct = Math.min(
    100,
    Math.round((shareEncodeResult.length / SHARE_TOKEN_MAX_LENGTH) * 100),
  );
  const lengthBarTone =
    shareEncodeResult.token === null
      ? 'bg-rose-500'
      : lengthPct >= 85
        ? 'bg-amber-400'
        : 'bg-emerald-500';

  const notify = (message: string, tone: FeedbackTone = 'success') => onToast?.(message, tone);

  const handleSelectKind = (nextKind: ReportKind) => {
    setKind(nextKind);
    setShareUrl(null);
  };

  const resolveSeasonRecapReport = async (): Promise<SeasonRecapReport> => {
    if (seasonRecapReport) return seasonRecapReport;
    const mod = await import('../utils/seasonRecapAwards');
    setSeasonRecapBuilder(() => mod.buildSeasonRecapReport);
    return mod.buildSeasonRecapReport(seasonRecapInput);
  };

  const handleExportStandaloneHtml = async () => {
    const isChronicle = kind === 'save_chronicle';
    const [recap, exportMod] = await Promise.all([
      resolveSeasonRecapReport(),
      import('../utils/chronicleExport'),
    ]);
    const html = isChronicle
      ? exportMod.buildSaveChronicleHtml({
          clubName,
          saveDate,
          chapters: enrichedChronicleChapters,
          recap: recap.hasData ? recap : null,
        })
      : exportMod.buildSeasonRecapHtml(recap);
    const filename = exportMod.buildChronicleExportFilename(
      clubName,
      saveDate,
      isChronicle ? 'save-chronicle' : 'season-recap',
      'html',
    );
    const ok = downloadTextFile(filename, html, 'text/html');
    if (ok) {
      captureEvent('report_exported', { report_kind: kind, format: 'html' });
      notify(`${REPORT_LABELS[kind]} HTML saved.`);
    } else {
      notify('Could not save the HTML file in this browser.', 'error');
    }
  };

  const handleExportMarkdown = async () => {
    const isChronicle = kind === 'save_chronicle';
    const [recap, exportMod] = await Promise.all([
      resolveSeasonRecapReport(),
      import('../utils/chronicleExport'),
    ]);
    const markdown = isChronicle
      ? exportMod.buildSaveChronicleMarkdown({
          clubName,
          saveDate,
          chapters: enrichedChronicleChapters,
          recap: recap.hasData ? recap : null,
        })
      : exportMod.buildSeasonRecapMarkdown(recap);
    const filename = exportMod.buildChronicleExportFilename(
      clubName,
      saveDate,
      isChronicle ? 'save-chronicle' : 'season-recap',
      'md',
    );
    const ok = downloadTextFile(filename, markdown, 'text/markdown');
    if (ok) {
      captureEvent('report_exported', { report_kind: kind, format: 'markdown' });
      notify(`${REPORT_LABELS[kind]} Markdown saved.`);
    } else {
      notify('Could not save the Markdown file in this browser.', 'error');
    }
  };

  const handleCsv = () => {
    if (isShortlistEmpty) return;
    const csv = buildReportCsv(kind, context);
    const filename = buildReportFileName(kind, context, 'csv');
    const ok = downloadTextFile(filename, csv, 'text/csv');
    if (ok) {
      captureEvent('report_exported', { report_kind: kind, format: 'csv' });
      notify(`${REPORT_LABELS[kind]} CSV saved.`);
    } else {
      notify('Could not save the CSV in this browser.', 'error');
    }
  };

  const handlePng = async () => {
    if (isShortlistEmpty) return;
    setBusy('png');
    try {
      const ok = await downloadReportCardPng(cardSvg, buildReportFileName(kind, context, 'png'));
      if (ok) {
        captureEvent('report_exported', { report_kind: kind, format: 'png' });
        notify(`${REPORT_LABELS[kind]} card saved as PNG.`);
      } else {
        notify('Could not build the PNG in this browser.', 'error');
      }
    } finally {
      setBusy(null);
    }
  };

  const handlePrint = () => {
    if (isShortlistEmpty) return;
    const report = buildPrintableReportHtml(cardModel, buildReportRows(kind, context));
    const ok = printHtmlDocument(report.html);
    if (ok) {
      captureEvent('report_exported', { report_kind: kind, format: 'print' });
      notify('Print sheet ready. Choose Save as PDF to keep a copy.');
    } else {
      notify('This browser would not open the print sheet.', 'error');
    }
  };

  const handleShareLink = async () => {
    if (isShortlistEmpty) return;
    setBusy('link');
    try {
      const { token } = shareEncodeResult;
      if (!token) {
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
      else if (outcome === 'failed')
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
          <h2 className="text-base font-semibold text-slate-100">Share &amp; export</h2>
          <p className="type-body text-slate-400">
            Pick a report below — CSV, PNG, Print and read-only links match your selection.
          </p>
        </div>
      }
    >
      <div className="space-y-4">
        <section className="space-y-2" aria-label="Choose a report">
          <h3 className="type-label font-semibold uppercase tracking-wider text-slate-400">
            1. Choose report
          </h3>
          <div
            role="group"
            aria-label="Report to export"
            className="grid grid-cols-3 gap-1.5 sm:flex sm:flex-wrap"
          >
            {REPORT_KINDS.map((option) => {
              const selected = option === kind;
              return (
                <button
                  key={option}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => handleSelectKind(option)}
                  className={`min-h-[44px] px-3 rounded-xl border text-xs font-semibold transition-colors cursor-pointer ${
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
        </section>

        <section className="space-y-2" aria-label="Export actions">
          <h3 className="type-label font-semibold uppercase tracking-wider text-slate-400">
            2. Export {REPORT_LABELS[kind]}
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {(kind === 'season_recap' || kind === 'save_chronicle') && (
              <>
                <button
                  type="button"
                  onClick={() => void handleExportStandaloneHtml()}
                  className={actionClass}
                >
                  <Download className="w-4 h-4 text-sky-400 shrink-0" />
                  <span className="min-w-0">
                    Export {REPORT_LABELS[kind]} HTML
                    <span className="block type-meta font-normal text-slate-400">
                      Self-contained offline HTML magazine
                    </span>
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleExportMarkdown()}
                  className={actionClass}
                >
                  <FileText className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span className="min-w-0">
                    Export {REPORT_LABELS[kind]} Markdown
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
              disabled={isShortlistEmpty}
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
              disabled={busy === 'png' || isShortlistEmpty}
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
              disabled={isShortlistEmpty}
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
              disabled={busy === 'link' || !shareEncodeResult.token || isShortlistEmpty}
              className={actionClass}
            >
              <Share2 className="w-4 h-4 text-sky-400 shrink-0" />
              <span className="min-w-0">
                {busy === 'link' ? 'Preparing link…' : linkMeta.buttonLabel}
                <span className="block type-meta font-normal text-slate-400">
                  {linkMeta.buttonHint}
                </span>
              </span>
            </button>
          </div>
        </section>

        <section className="space-y-2" aria-label="Report card preview">
          <h3 className="type-label font-semibold uppercase tracking-wider text-slate-400">
            {cardModel.title} preview
          </h3>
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
              <p>{cardModel.saveDate}</p>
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
            <h3 className="type-label font-semibold uppercase tracking-wider text-slate-400">
              {linkMeta.disclosureHeading}
            </h3>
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
