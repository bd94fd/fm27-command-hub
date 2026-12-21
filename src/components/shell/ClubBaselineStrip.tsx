/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { ActiveTab } from '../../hooks/useAppNavigation';
import type { HydratedSaveState } from '../../utils/fmSaveHydrator';
import type { computeCompetitiveSummary } from '../../utils/competitiveSummary';
import type { HubPanel } from '../../utils/navigationUrl';
import { useIsMobileViewport } from '../../hooks/useIsMobileViewport';
import { useCurrency } from '../../context/CurrencyContext';
import { MISSING_VALUE, formatDisplayDate } from '../../utils/formatting';
import type { ImportCoverage } from '../../utils/sectionLabels';
import { VERIFIED_FM27_PATCH_LABEL } from '../../data/fm27PatchVersion';
import { captureEvent } from '../../utils/telemetry';
import { SectionHeading } from '../ui/SectionHeading';

const StripDivider = () => (
  <span
    aria-hidden="true"
    className="text-slate-300 dark:text-slate-700 shrink-0 hidden 2xl:inline"
  >
    |
  </span>
);

export interface ClubBaselineStripProps {
  activeTab?: ActiveTab;
  isPrimaryHeading?: boolean;
  hubPanel?: HubPanel;
  clubName?: string;
  hydrated: HydratedSaveState | null;
  hasSave: boolean;
  importCoverage?: ImportCoverage;
  saveDate: string;
  nextFixture: string;
  wageSpend: string;
  summary: ReturnType<typeof computeCompetitiveSummary>;
  leagueStandingSub: string;
  hasManualMatches: boolean;
  isDemoMode?: boolean;
  onImportOwnSave?: () => void;
  onExitDemoMode?: () => void;
  onRequestFullSync?: () => void;
  onOpenLeagueReport?: () => void;
  onOpenDataAndSave?: () => void;
}

/**
 * Compact single-row desktop club context bar shown above workspace tabs once
 * a save is loaded. Save proof and governance cards live inside their dedicated
 * Hub sub-tabs (`Data & Save` and `Finances`). Renders nothing until a save exists.
 */
export function ClubBaselineStrip({
  activeTab = 'sync',
  isPrimaryHeading,
  hubPanel = 'analyst',
  clubName,
  hydrated,
  hasSave,
  importCoverage,
  saveDate,
  nextFixture,
  wageSpend,
  summary,
  leagueStandingSub,
  hasManualMatches,
  isDemoMode = false,
  onExitDemoMode,
  onRequestFullSync,
  onOpenLeagueReport,
  onOpenDataAndSave,
}: ClubBaselineStripProps) {
  const isCompactShell = useIsMobileViewport('compact');
  const { currencyBadge } = useCurrency();
  if (!hasSave) return null;

  const ownsPrimaryHeading = isPrimaryHeading ?? (!isCompactShell && activeTab === 'sync');
  const partialKind = isDemoMode
    ? null
    : hydrated?.fastSync ||
        hydrated?.decodedPayload?.fastSync ||
        hydrated?.decodedPayload?.meta?.fastSync
      ? 'Fast Sync'
      : importCoverage === 'squad_view'
        ? 'Squad View'
        : null;

  const clubTitle = hydrated?.decodedPayload?.meta?.clubName || clubName || 'FM27 Command Hub';
  const displaySaveDate =
    !saveDate || saveDate === 'Awaiting .fm Save' ? 'View Export' : formatDisplayDate(saveDate);
  const leagueSummary =
    hydrated?.leagueStandingLabel ||
    (summary.played > 0 ? leagueStandingSub : null) ||
    (hasManualMatches ? null : hydrated?.leagueRecordLabel) ||
    MISSING_VALUE;
  const isLeagueActive = activeTab === 'sync' && hubPanel === 'league';
  const isDataAndSaveActive = activeTab === 'sync' && hubPanel === 'quality';

  return (
    <div className="hidden desktop-shell:block">
      <section
        aria-label="Club context"
        data-surface="recessed"
        data-demo-mode-banner={isDemoMode ? 'desktop' : undefined}
        title={
          isDemoMode
            ? `Demo Mode · Sample Club · FM27 ${VERIFIED_FM27_PATCH_LABEL}`
            : partialKind
              ? `${partialKind} · FM27 ${VERIFIED_FM27_PATCH_LABEL}`
              : `Live save data · FM27 ${VERIFIED_FM27_PATCH_LABEL}`
        }
        className={`min-h-[44px] desktop-shell:min-h-8 px-4 py-1.5 surface-recessed border rounded-xl flex items-start xl:items-center justify-between gap-4 text-xs ${
          isDemoMode ? 'border-emerald-500/35' : ''
        }`}
      >
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-slate-600 dark:text-slate-400 min-w-0">
          <div className="flex items-center gap-2 min-w-0 max-w-full">
            <span
              aria-hidden="true"
              className={`w-2 h-2 rounded-full inline-block shrink-0 ${
                partialKind
                  ? 'bg-amber-500 dark:bg-amber-400'
                  : 'bg-emerald-500 dark:bg-emerald-400'
              }`}
            />
            {ownsPrimaryHeading && (
              <SectionHeading level={1} scale="page" className="sr-only">
                {clubTitle}
              </SectionHeading>
            )}
            <span
              aria-hidden={ownsPrimaryHeading ? 'true' : undefined}
              className="font-display text-sm font-semibold text-slate-900 dark:text-white truncate"
            >
              {clubTitle}
            </span>
            {isDemoMode && (
              <span className="inline-flex items-center shrink-0 rounded-lg border border-emerald-500/35 bg-emerald-500/15 px-2 py-0.5 type-meta font-semibold text-emerald-800 dark:text-emerald-300 whitespace-nowrap">
                Demo Mode
              </span>
            )}
            {partialKind && (
              <span className="inline-flex items-center shrink-0 rounded-lg border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 type-meta font-semibold text-amber-800 dark:text-amber-300 whitespace-nowrap">
                {partialKind} · Partial
              </span>
            )}
          </div>

          <StripDivider />

          <div className="shrink-0">
            <span>Save Date: </span>
            <strong className="font-mono font-medium tabular-nums text-slate-800 dark:text-slate-200">
              {displaySaveDate}
            </strong>
          </div>

          <StripDivider />

          <div className="shrink-0">
            <span>Next Fixture: </span>
            <strong className="font-medium text-slate-800 dark:text-slate-200">
              {nextFixture}
            </strong>
          </div>

          <StripDivider />

          {onOpenLeagueReport ? (
            <button
              type="button"
              onClick={onOpenLeagueReport}
              aria-current={isLeagueActive ? 'page' : undefined}
              className={`shrink-0 tabular-nums inline-flex items-center gap-1 min-h-6 rounded-md px-1.5 py-0.5 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                isLeagueActive
                  ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
                  : 'hover:bg-slate-200/70 dark:hover:bg-slate-800/70'
              }`}
            >
              <span>League: </span>
              <strong className="font-medium text-emerald-700 dark:text-emerald-400">
                {leagueSummary}
              </strong>
            </button>
          ) : (
            <div className="shrink-0 tabular-nums">
              <span>League: </span>
              <strong className="font-medium text-emerald-700 dark:text-emerald-400">
                {leagueSummary}
              </strong>
            </div>
          )}

          <StripDivider />

          <div className="shrink-0 tabular-nums flex items-center gap-2">
            <span>
              <span>Wages: </span>
              <strong className="font-medium text-slate-800 dark:text-slate-200">
                {wageSpend}
              </strong>
            </span>
            <span
              className="rounded-md border border-slate-300 dark:border-slate-700/80 bg-slate-100 dark:bg-slate-800/70 px-2 py-0.5 font-mono type-meta font-medium tracking-wide text-slate-600 dark:text-slate-300"
              title="Active save currency"
            >
              {currencyBadge}
            </span>
          </div>
        </div>

        {(partialKind && onRequestFullSync) ||
        (isDemoMode && onExitDemoMode) ||
        onOpenDataAndSave ? (
          <div className="shrink-0 flex items-center gap-2">
            {partialKind && onRequestFullSync && (
              <button
                type="button"
                onClick={() => {
                  captureEvent('full_sync_cta_clicked', { source: 'baseline_strip' });
                  onRequestFullSync();
                }}
                className="shrink-0 inline-flex items-center min-h-[44px] desktop-shell:min-h-[32px] px-3 py-1 rounded-lg border border-amber-500/40 bg-amber-500/15 hover:bg-amber-500/25 text-amber-800 dark:text-amber-200 font-semibold transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
              >
                Upgrade to Full Sync
              </button>
            )}
            {isDemoMode && onExitDemoMode && (
              <button
                type="button"
                onClick={onExitDemoMode}
                className="shrink-0 inline-flex items-center min-h-[44px] desktop-shell:min-h-[32px] px-3 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800/70 hover:bg-slate-200 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 font-medium transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
              >
                Exit Demo
              </button>
            )}
            {onOpenDataAndSave && (
              <button
                type="button"
                onClick={onOpenDataAndSave}
                aria-current={isDataAndSaveActive ? 'page' : undefined}
                className={`shrink-0 inline-flex items-center min-h-[44px] desktop-shell:min-h-[32px] px-2.5 py-1 rounded-lg font-medium transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                  isDataAndSaveActive
                    ? 'text-emerald-700 dark:text-emerald-400 bg-emerald-500/10'
                    : 'text-slate-600 dark:text-slate-400 hover:text-emerald-700 dark:hover:text-emerald-400'
                }`}
              >
                Data &amp; Save
              </button>
            )}
          </div>
        ) : null}
      </section>
    </div>
  );
}
