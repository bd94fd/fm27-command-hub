/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { lazy, useState } from 'react';
import { Database } from 'lucide-react';
import { LazyBoundary } from '../LazyBoundary';
import { WorkspaceCardSkeleton } from '../WorkspaceSkeletons';
import type { ActiveTab } from '../../hooks/useAppNavigation';
import type { HydratedSaveState } from '../../utils/fmSaveHydrator';
import type { ClubGovernanceState } from '../../types/fmSave';
import type { computeCompetitiveSummary } from '../../utils/competitiveSummary';
import { formatClubMoney } from '../../utils/moneyFormat';

const LiveFmSaveProofCard = lazy(() =>
  import('../LiveFmSaveProofCard').then((m) => ({ default: m.LiveFmSaveProofCard }))
);
const ClubGovernanceBanner = lazy(() =>
  import('../ClubGovernanceBanner').then((m) => ({ default: m.ClubGovernanceBanner }))
);

interface ClubBaselineStripProps {
  activeTab?: ActiveTab;
  hydrated: HydratedSaveState | null;
  hasSave: boolean;
  saveDate: string;
  nextFixture: string;
  managerName: string;
  balance: string;
  wageSpend: string;
  squadSize: number;
  playerBasicWeekly: number;
  summary: ReturnType<typeof computeCompetitiveSummary>;
  leagueStandingSub: string;
  hasManualMatches: boolean;
  manualMatchCount: number;
  isRestoredFromMemory: boolean;
  showMobileDetails: boolean;
  liveGovernance: ClubGovernanceState | null;
  onToggleMobileDetails: () => void;
  onAskAnalystPrompt: (prompt: string) => void;
  developerDiagnosticsEnabled?: boolean;
  onOpenCalibrationLab?: () => void;
}

/**
 * The save receipt above the tabs: full headline KPI strip, save verification
 * card and governance banner on the primary Hub & Analyst tab, and a slim
 * single-row baseline bar with an expandable "Save details" toggle on secondary
 * desktop tabs. Renders nothing until a save exists.
 */
export function ClubBaselineStrip({
  activeTab = 'sync',
  hydrated,
  hasSave,
  saveDate,
  nextFixture,
  managerName,
  balance,
  wageSpend,
  squadSize,
  playerBasicWeekly,
  summary,
  leagueStandingSub,
  hasManualMatches,
  manualMatchCount,
  isRestoredFromMemory,
  showMobileDetails,
  liveGovernance,
  onToggleMobileDetails,
  onAskAnalystPrompt,
  developerDiagnosticsEnabled = false,
  onOpenCalibrationLab,
}: ClubBaselineStripProps) {
  const [showSaveDetails, setShowSaveDetails] = useState(false);

  if (!hasSave) return null;
  void showMobileDetails;
  void onToggleMobileDetails;

  const isPrimaryHub = activeTab === 'sync';
  const clubTitle = hydrated?.decodedPayload?.meta?.clubName || 'FM27 Command Hub';
  const saveFileName =
    hydrated?.decodedPayload?.meta?.fileName ||
    hydrated?.decodedPayload?.meta?.saveName ||
    '.fm save';
  const leagueSummary =
    hydrated?.leagueStandingLabel ||
    (summary.played > 0 ? leagueStandingSub : null) ||
    (hasManualMatches ? null : hydrated?.leagueRecordLabel) ||
    '--';
  const transferBudgetRemaining =
    hydrated?.decodedPayload?.finances?.transferBudgetRemaining;
  const compactFinanceLabel =
    typeof transferBudgetRemaining === 'number' && Number.isFinite(transferBudgetRemaining)
      ? `${formatClubMoney(transferBudgetRemaining)} Budget · ${wageSpend}`
      : `${balance} Balance · ${wageSpend}`;

  return (
    <>
        {/* Executive Club & Save Baseline Strip (desktop only; mobile uses MobileClubHome 2x2 snapshot) */}
        {hasSave && (
        <div className="hidden md:block space-y-5">
          {isPrimaryHub ? (
            <>
              <section className="p-4 sm:p-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl space-y-5">
                <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
                  <div>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                      <span>
                        {hydrated
                          ? `${hydrated?.decodedPayload?.meta?.clubName} (${hydrated?.decodedPayload?.meta?.game} Build ${hydrated?.decodedPayload?.meta?.build})`
                          : 'Football Manager 27 · Local Browser Engine'}
                      </span>
                      <span>&middot;</span>
                      <span>
                        Save Date:{' '}
                        <span className="font-mono font-semibold text-slate-900 dark:text-emerald-300">
                          {saveDate}
                        </span>
                      </span>
                      <span
                        className={`px-2 py-0.5 text-2xs font-mono font-semibold rounded-md border ${
                          hydrated
                            ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/40'
                            : 'bg-slate-800 text-slate-400 border-slate-700'
                        }`}
                      >
                        {hydrated
                          ? `LIVE .FM SYNCED (${saveFileName})`
                          : 'AWAITING .FM SAVE — DROP .FM SAVE TO SYNC'}
                      </span>

                      {isRestoredFromMemory && squadSize > 0 && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 text-2xs font-mono font-semibold rounded-md bg-blue-500/15 text-blue-300 border border-blue-500/30">
                          <Database className="w-3 h-3 text-blue-400" />
                          MEMORY ACTIVE
                        </span>
                      )}
                    </div>
                    <h2 className="text-xl sm:text-3xl font-bold text-slate-900 dark:text-slate-100 mt-1">
                      {hydrated
                        ? `${hydrated?.decodedPayload?.meta?.clubName} Command Hub`
                        : 'FM27 Command Hub & AI Tactical Co-Pilot'}
                    </h2>
                  </div>

                  <div className="text-xs text-slate-600 dark:text-slate-400 lg:text-right space-y-1">
                    <div className="font-semibold text-emerald-700 dark:text-emerald-400">
                      Next Fixture: {nextFixture}
                    </div>
                    <div>
                      {hydrated
                        ? `Manager: ${managerName} · Live save data · FM27 Patch 27.1.0`
                        : 'Live save data · FM27 Patch 27.1.0'}
                    </div>
                  </div>
                </div>

                {/* 4-Column Quantitative KPI Strip */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 pt-4 border-t border-slate-200 dark:border-slate-800">
                  <div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      {hydrated
                        ? `Live League Standing (${hydrated?.decodedPayload?.leagueStanding?.competitionName || 'League'})`
                        : 'League Standing'}
                    </div>
                    <div className="text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
                      {(hasManualMatches ? null : hydrated?.leagueRecordLabel) ||
                        (summary.played > 0
                          ? `${summary.played} GP · ${summary.wins}W-${summary.draws}D-${summary.losses}L · ${summary.points} Pts`
                          : '--')}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      {hasManualMatches
                        ? hydrated
                          ? `Includes ${manualMatchCount} chat-logged match${manualMatchCount === 1 ? '' : 'es'} not yet in the .fm save`
                          : 'Awaiting .fm save'
                        : hydrated?.leagueStandingLabel ||
                          (summary.played > 0
                            ? leagueStandingSub
                            : hydrated
                              ? '0 competitive matches played yet'
                              : 'Awaiting .fm save')}
                    </div>
                  </div>

                  <div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      {hydrated?.squadOutputLabel
                        ? 'Live Squad Season Output (All Comp)'
                        : 'Cumulative Expected Goals'}
                    </div>
                    <div className="text-lg font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-400 mt-0.5">
                      {hydrated?.squadOutputLabel ||
                        (summary.played > 0
                          ? `${summary.totalXgFor.toFixed(2)} xGF vs ${summary.totalXgAgainst.toFixed(2)} xGA`
                          : '--')}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      {hydrated?.squadOutputSubLabel ||
                        (summary.played > 0
                          ? `Net Quality Differential: ${summary.xgDiff >= 0 ? '+' : ''}${summary.xgDiff.toFixed(2)} xG`
                          : 'Awaiting .fm save')}
                    </div>
                  </div>

                  <div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      {hydrated
                        ? 'Live Active Tactic, Injuries & Mentoring'
                        : 'Dual-Phase Tactic & Setup'}
                    </div>
                    <div className="text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
                      {hydrated?.tacticHeadlineLabel || '--'}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      {hydrated?.tacticSubLabel || 'Awaiting .fm save'}
                    </div>
                  </div>

                  <div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      Player Wage Bill &amp; Wage Compliance
                    </div>
                    <div className="text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
                      {wageSpend}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      Balance: {balance} · {squadSize}-Man Squad
                      {(() => {
                        const basicSum = playerBasicWeekly;
                        const clubPayroll = hydrated?.decodedPayload?.finances?.wagePayrollWeekly;
                        if (basicSum <= 0) return null;
                        if (typeof clubPayroll === 'number' && Math.abs(clubPayroll - basicSum) < 5) {
                          return null;
                        }
                        return ` · Player Basic: £${basicSum.toLocaleString()}/wk`;
                      })()}
                    </div>
                  </div>
                </div>
              </section>

              {/* Live .fm Save Verification Receipt & Club Governance Banner */}
              {developerDiagnosticsEnabled && hydrated && (
                <LazyBoundary
                  scopeLabel="Save Verification"
                  fallback={
                    <WorkspaceCardSkeleton
                      label="Save verification"
                      heightClass="min-h-[84px]"
                      compact
                    />
                  }
                >
                  <LiveFmSaveProofCard hydrated={hydrated} />
                </LazyBoundary>
              )}
              {hydrated && liveGovernance && (
                <LazyBoundary
                  scopeLabel="Club Governance"
                  fallback={
                    <WorkspaceCardSkeleton
                      label="Club governance"
                      heightClass="min-h-[84px]"
                      compact
                    />
                  }
                >
                  <ClubGovernanceBanner
                    governance={liveGovernance}
                    extractionManifest={hydrated?.decodedPayload?.extractionManifest ?? null}
                    developerDiagnosticsEnabled={developerDiagnosticsEnabled}
                    onAskAnalyst={onAskAnalystPrompt}
                    onOpenCalibrationLab={
                      developerDiagnosticsEnabled ? onOpenCalibrationLab : undefined
                    }
                  />
                </LazyBoundary>
              )}
            </>
          ) : (
            <div className="space-y-3">
              {/* Slim single-row Club Baseline Bar for secondary desktop tabs */}
              <section
                aria-label="Club baseline summary"
                className="min-h-[44px] px-4 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl flex items-center justify-between gap-4"
              >
                <div className="flex items-center gap-3.5 text-xs text-slate-600 dark:text-slate-400 overflow-x-auto min-w-0">
                  <div className="flex items-center gap-2 shrink-0">
                    <span
                      aria-hidden="true"
                      className="w-2.5 h-2.5 rounded-full bg-emerald-500 inline-block shrink-0"
                    />
                    <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {clubTitle}
                    </span>
                  </div>

                  <span aria-hidden="true" className="text-slate-300 dark:text-slate-700 shrink-0">
                    |
                  </span>

                  <div className="shrink-0 tabular-nums font-medium text-slate-700 dark:text-slate-200">
                    {leagueSummary}
                  </div>

                  <span aria-hidden="true" className="text-slate-300 dark:text-slate-700 shrink-0">
                    |
                  </span>

                  <div className="shrink-0 tabular-nums text-slate-700 dark:text-slate-200">
                    {compactFinanceLabel}
                  </div>

                  <span aria-hidden="true" className="text-slate-300 dark:text-slate-700 shrink-0">
                    |
                  </span>

                  <div className="shrink-0">
                    <span>Next: </span>
                    <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                      {nextFixture}
                    </span>
                  </div>
                </div>

                <button
                  type="button"
                  aria-expanded={showSaveDetails}
                  aria-controls="compact-save-details-panel"
                  onClick={() => setShowSaveDetails((prev) => !prev)}
                  className="shrink-0 inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1 rounded-lg bg-slate-100 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                >
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className={`w-3.5 h-3.5 transition-transform duration-150 ${
                      showSaveDetails ? 'rotate-180' : ''
                    }`}
                  >
                    <path d="m6 9 6 6 6-6" />
                  </svg>
                  <span>Save details</span>
                </button>
              </section>

              {showSaveDetails && (
                <div
                  id="compact-save-details-panel"
                  className="space-y-4"
                >
                  <div className="px-4 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600 dark:text-slate-400">
                    <div className="flex flex-wrap items-center gap-4">
                      <span>
                        Save File:{' '}
                        <strong className="font-mono text-slate-900 dark:text-slate-100">
                          {saveFileName}
                        </strong>
                      </span>
                      <span>
                        In-Game Date:{' '}
                        <strong className="font-mono tabular-nums text-slate-900 dark:text-emerald-300">
                          {saveDate}
                        </strong>
                      </span>
                      <span>
                        Manager:{' '}
                        <strong className="text-slate-900 dark:text-slate-100">
                          {managerName}
                        </strong>
                      </span>
                    </div>
                    <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                      Live save data · FM27 Patch 27.1.0
                    </span>
                  </div>

                  {developerDiagnosticsEnabled && hydrated && (
                    <LazyBoundary
                      scopeLabel="Save Verification"
                      fallback={
                        <WorkspaceCardSkeleton
                          label="Save verification"
                          heightClass="min-h-[84px]"
                          compact
                        />
                      }
                    >
                      <LiveFmSaveProofCard hydrated={hydrated} />
                    </LazyBoundary>
                  )}
                  {hydrated && liveGovernance && (
                    <LazyBoundary
                      scopeLabel="Club Governance"
                      fallback={
                        <WorkspaceCardSkeleton
                          label="Club governance"
                          heightClass="min-h-[84px]"
                          compact
                        />
                      }
                    >
                      <ClubGovernanceBanner
                        governance={liveGovernance}
                        extractionManifest={hydrated?.decodedPayload?.extractionManifest ?? null}
                        developerDiagnosticsEnabled={developerDiagnosticsEnabled}
                        onAskAnalyst={onAskAnalystPrompt}
                        onOpenCalibrationLab={
                          developerDiagnosticsEnabled ? onOpenCalibrationLab : undefined
                        }
                      />
                    </LazyBoundary>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
        )}
    </>
  );
}
