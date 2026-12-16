/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useState } from 'react';
import { Download, FileText, Image as ImageIcon, Link2, Printer, Share2 } from 'lucide-react';
import type { MatchLogEntry, PlayerRecord, StaffRecord } from '../types/fm27';
import type { HydratedSaveState } from '../utils/fmSaveHydrator';
import type { FormationPresetKey } from '../utils/bestXiSolver';
import type { PersistedCustomSlot } from '../services/fmStorage';
import { buildTacticsReportData } from '../utils/pitchTacticHelpers';
import { buildFinancesPanelFromSave, type ClubFinancesPanelData } from '../utils/clubFinances';
import {
  REPORT_KINDS,
  REPORT_LABELS,
  buildPrintableReportHtml,
  buildReportCardModel,
  buildReportCardSvg,
  buildReportCsv,
  buildReportFileName,
  buildReportRows,
  buildShareSummary,
  describeShareSummary,
  encodeShareSummary,
  type ReportContext,
  type ReportKind,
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
  hydratedFmSave?: HydratedSaveState | null;
  balanceLabel?: string;
  wageSpendLabel?: string;
  finances?: ClubFinancesPanelData | null;
  initialKind?: ReportKind;
  activeShape?: FormationPresetKey;
  customSlots?: PersistedCustomSlot[];
  activePresetName?: string;
  selectedSavedTacticIndex?: number;
  onToast?: (message: string, tone?: FeedbackTone) => void;
}

const REPORT_HINTS: Record<ReportKind, string> = {
  squad: 'Every player with season totals, ability, wage and contract.',
  staff: 'The backroom with department, wage and contract.',
  matches: 'Every match with result, xG, shots and player of the match.',
  finances: 'Balance, monthly net, runway, wages and sponsorships.',
  contracts: 'Players and staff sorted by the soonest expiry.',
  tactics: 'Active formation, Rest-Defence stability score, and all 11 IP/OOP role assignments.',
};

const actionClass =
  'min-h-[48px] w-full inline-flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-800/70 hover:bg-slate-800 px-3 py-2.5 text-left text-sm font-semibold text-slate-100 transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed';

export const ShareReportModal: React.FC<ShareReportModalProps> = ({
  isOpen,
  onClose,
  clubName,
  saveDate,
  players,
  staff,
  matches,
  hydratedFmSave = null,
  balanceLabel = '--',
  wageSpendLabel = '--',
  finances,
  initialKind = 'squad',
  activeShape = '4-3-3 DM Wide',
  customSlots = [],
  activePresetName,
  selectedSavedTacticIndex = 0,
  onToast,
}) => {
  const { currencySymbol } = useCurrency();
  const [kind, setKind] = useState<ReportKind>(initialKind);
  const [busy, setBusy] = useState<null | 'png' | 'link'>(null);
  const [shareUrl, setShareUrl] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setKind(initialKind);
    }
  }, [isOpen, initialKind]);

  const resolvedFinances = useMemo(
    () =>
      finances !== undefined
        ? finances
        : buildFinancesPanelFromSave({
            hydratedSave: hydratedFmSave,
            players,
            staff,
            balanceLabel,
            wageSpendLabel,
          }),
    [finances, hydratedFmSave, players, staff, balanceLabel, wageSpendLabel],
  );

  const tacticsReport = useMemo(
    () =>
      buildTacticsReportData({
        players,
        activeShape,
        customSlots,
        presetName: activePresetName,
        savedTactics: hydratedFmSave?.decodedPayload?.tactics,
        selectedSavedTacticIndex,
        activeSuspensions: hydratedFmSave?.activeSuspensions,
        nextCompetitionName:
          hydratedFmSave?.decodedPayload?.upcomingFixtures?.[0]?.competition ?? null,
      }),
    [players, activeShape, customSlots, activePresetName, hydratedFmSave, selectedSavedTacticIndex],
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
    }),
    [clubName, saveDate, players, staff, matches, resolvedFinances, tacticsReport],
  );

  const cardModel = useMemo(() => buildReportCardModel(context, kind), [context, kind]);
  const cardSvg = useMemo(() => buildReportCardSvg(cardModel), [cardModel]);
  const previewSrc = useMemo(
    () => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(cardSvg)}`,
    [cardSvg],
  );
  const shareCurrency = useMemo(
    () =>
      currencySymbol !== DEFAULT_CURRENCY_SYMBOL
        ? currencySymbol
        : resolveCurrencySymbol(resolvedFinances?.currencySymbol, currencySymbol),
    [currencySymbol, resolvedFinances?.currencySymbol],
  );
  const shareSummary = useMemo(
    () =>
      buildShareSummary({
        ...context,
        currency: shareCurrency,
        currencySymbol: shareCurrency,
        tactic: {
          formation: tacticsReport.formation,
          presetName: tacticsReport.presetName,
          mentality: tacticsReport.mentality,
          restDefenseScore: tacticsReport.restDefenseScore,
        },
      }),
    [context, shareCurrency, tacticsReport],
  );
  const shareContents = useMemo(() => describeShareSummary(shareSummary), [shareSummary]);

  const notify = (message: string, tone: FeedbackTone = 'success') => onToast?.(message, tone);

  const handleCsv = () => {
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
    setBusy('link');
    try {
      const token = encodeShareSummary(shareSummary);
      if (!token) {
        notify('This summary is too large to put in a link.', 'error');
        return;
      }
      const url = buildShareUrl(window.location.origin, window.location.pathname, token);
      setShareUrl(url);
      const outcome = await shareReportLink({
        title: `${shareSummary.club} — FM27 club summary`,
        text: 'Read-only FM27 club summary.',
        url,
      });
      if (outcome === 'shared' || outcome === 'copied') {
        captureEvent('club_summary_link_shared', { method: outcome });
      }
      if (outcome === 'shared') notify('Club summary link shared.');
      else if (outcome === 'copied')
        notify('Read-only club summary link copied to your clipboard.');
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
            Pick a report below — CSV, PNG and Print all export that report.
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
                  onClick={() => setKind(option)}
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
        </section>

        <section className="space-y-2" aria-label="Export actions">
          <h3 className="type-label font-semibold uppercase tracking-wider text-slate-400">
            2. Export {REPORT_LABELS[kind]}
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <button type="button" onClick={handleCsv} className={actionClass}>
              <Download className="w-4 h-4 text-emerald-400 shrink-0" />
              <span className="min-w-0">
                Download {REPORT_LABELS[kind]} CSV
                <span className="block text-micro font-normal text-slate-400">
                  Spreadsheet file ({buildReportFileName(kind, context, 'csv')})
                </span>
              </span>
            </button>
            <button
              type="button"
              onClick={() => void handlePng()}
              disabled={busy === 'png'}
              className={actionClass}
            >
              <ImageIcon className="w-4 h-4 text-sky-400 shrink-0" />
              <span className="min-w-0">
                {busy === 'png' ? 'Building PNG…' : `Save ${REPORT_LABELS[kind]} PNG`}
                <span className="block text-micro font-normal text-slate-400">
                  1080 × 1350 card for chat or posts
                </span>
              </span>
            </button>
            <button type="button" onClick={handlePrint} className={actionClass}>
              <Printer className="w-4 h-4 text-amber-400 shrink-0" />
              <span className="min-w-0">
                Print / PDF {REPORT_LABELS[kind]}
                <span className="block text-micro font-normal text-slate-400">
                  A4 sheet with the {REPORT_LABELS[kind].toLowerCase()} card &amp; table
                </span>
              </span>
            </button>
            <button
              type="button"
              onClick={() => void handleShareLink()}
              disabled={busy === 'link'}
              className={actionClass}
            >
              <Share2 className="w-4 h-4 text-sky-400 shrink-0" />
              <span className="min-w-0">
                {busy === 'link' ? 'Preparing link…' : 'Share club summary link'}
                <span className="block text-micro font-normal text-slate-400">
                  Read-only club overview (not {REPORT_LABELS[kind].toLowerCase()}-only)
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
            <div className="min-w-0 space-y-1 text-micro text-slate-400">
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
          <h3 className="type-label font-semibold uppercase tracking-wider text-slate-400">
            What the club summary link shows
          </h3>
          <ul className="space-y-1 text-micro text-slate-300 list-disc pl-4">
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
                  className="min-w-0 flex-1 min-h-[44px] rounded-xl border border-slate-700 bg-slate-950/60 px-3 text-xs text-slate-200"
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
