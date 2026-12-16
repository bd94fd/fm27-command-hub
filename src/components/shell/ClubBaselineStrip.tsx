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
import { MISSING_VALUE } from '../../utils/formatting';
import { ScrollableTableRegion } from '../ScrollableTableRegion';
import { SectionHeading } from '../ui/SectionHeading';

export interface ClubBaselineStripProps {
  activeTab?: ActiveTab;
  isPrimaryHeading?: boolean;
  hubPanel?: HubPanel;
  clubName?: string;
  hydrated: HydratedSaveState | null;
  hasSave: boolean;
  saveDate: string;
  nextFixture: string;
  wageSpend: string;
  summary: ReturnType<typeof computeCompetitiveSummary>;
  leagueStandingSub: string;
  hasManualMatches: boolean;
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
  saveDate,
  nextFixture,
  wageSpend,
  summary,
  leagueStandingSub,
  hasManualMatches,
  onOpenDataAndSave,
}: ClubBaselineStripProps) {
  const isCompactShell = useIsMobileViewport('compact');
  const { currencyBadge } = useCurrency();
  if (!hasSave) return null;

  const ownsPrimaryHeading = isPrimaryHeading ?? (!isCompactShell && activeTab === 'sync');

  const clubTitle = hydrated?.decodedPayload?.meta?.clubName || clubName || 'FM27 Command Hub';
  const displaySaveDate = !saveDate || saveDate === 'Awaiting .fm Save' ? 'View Export' : saveDate;
  const leagueSummary =
    hydrated?.leagueStandingLabel ||
    (summary.played > 0 ? leagueStandingSub : null) ||
    (hasManualMatches ? null : hydrated?.leagueRecordLabel) ||
    MISSING_VALUE;
  const isDataAndSaveActive = activeTab === 'sync' && hubPanel === 'quality';

  return (
    <div className="hidden desktop-shell:block">
      <section
        aria-label="Club context"
        data-surface="recessed"
        title="Live save data · FM27 Patch 27.1.0"
        className="min-h-[44px] px-4 py-2 surface-recessed border rounded-xl flex items-center justify-between gap-4 text-xs"
      >
        <ScrollableTableRegion
          label="Club summary details"
          className="flex items-center gap-3.5 text-slate-600 dark:text-slate-400 overflow-x-auto min-w-0"
        >
          <div className="flex items-center gap-2 shrink-0">
            <span
              aria-hidden="true"
              className="w-2 h-2 rounded-full bg-emerald-500 dark:bg-emerald-400 inline-block shrink-0"
            />
            {ownsPrimaryHeading ? (
              <SectionHeading
                level={1}
                scale="page"
                className="text-slate-900 dark:text-white truncate"
              >
                {clubTitle}
              </SectionHeading>
            ) : (
              <span className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                {clubTitle}
              </span>
            )}
          </div>

          <span aria-hidden="true" className="text-slate-300 dark:text-slate-700 shrink-0">
            |
          </span>

          <div className="shrink-0">
            <span>Save Date: </span>
            <strong className="font-mono font-medium tabular-nums text-slate-800 dark:text-slate-200">
              {displaySaveDate}
            </strong>
          </div>

          <span aria-hidden="true" className="text-slate-300 dark:text-slate-700 shrink-0">
            |
          </span>

          <div className="shrink-0">
            <span>Next Fixture: </span>
            <strong className="font-medium text-slate-800 dark:text-slate-200">
              {nextFixture}
            </strong>
          </div>

          <span aria-hidden="true" className="text-slate-300 dark:text-slate-700 shrink-0">
            |
          </span>

          <div className="shrink-0 tabular-nums">
            <span>League: </span>
            <strong className="font-medium text-emerald-700 dark:text-emerald-400">
              {leagueSummary}
            </strong>
          </div>

          <span aria-hidden="true" className="text-slate-300 dark:text-slate-700 shrink-0">
            |
          </span>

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
        </ScrollableTableRegion>

        {onOpenDataAndSave && (
          <button
            type="button"
            onClick={onOpenDataAndSave}
            aria-current={isDataAndSaveActive ? 'page' : undefined}
            className={`shrink-0 inline-flex items-center min-h-[32px] px-2.5 py-1 rounded-lg font-medium transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
              isDataAndSaveActive
                ? 'text-emerald-700 dark:text-emerald-400 bg-emerald-500/10'
                : 'text-slate-600 dark:text-slate-400 hover:text-emerald-700 dark:hover:text-emerald-400'
            }`}
          >
            Data &amp; Save
          </button>
        )}
      </section>
    </div>
  );
}
