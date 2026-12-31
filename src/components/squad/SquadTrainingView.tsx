/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Squad → Training & Mentoring view (R135):
 * Houses the 7-Day FM27 Training Planner, Tactical Effectiveness 4-Pillar Guide,
 * and visible-data Mentoring Group Optimiser alongside squad development.
 */

import React, { useMemo, useRef, useState } from 'react';
import { createRetryableLazy } from '../../utils/lazyModuleCache';
import { LazyBoundary } from '../LazyBoundary';
import { Activity, Calendar, ChevronLeft, ChevronRight, RotateCcw, Upload } from 'lucide-react';
import { EmptyStatePanel } from '../EmptyStatePanel';
import { StatusBanner } from '../StatusBanner';
import { ToggleButton } from '../ToggleButton';
import { PartialSaveNotice } from '../ui/PartialSaveNotice';
import { SectionHeading } from '../ui/SectionHeading';
import { StatusBadge } from '../ui/StatusBadge';
import { EMPTY_STATES, type ImportCoverage } from '../../utils/emptyStateCopy';
import { formatDisplayDate } from '../../utils/dateFormat';
import { VERIFIED_FM27_PATCH_LABEL } from '../../data/fm27GuidanceRegistry';
import type { PlayerRecord } from '../../types/fm27';
import type { RecruitmentTarget } from '../../types/fmSave';
import type { ClubFinancialInput } from '../../utils/transferAudit';
import type { PersistedImportedTrainingSchedule } from '../../services/fmStorage';
import type { DecodedFmSavePayload } from '../../utils/fmSaveHydrator';
import { buildDynamicTrainingSchedule } from '../../utils/fmSyncEngine';
import {
  buildWeeklyPlannerFromDynamicSchedule,
  formatCompactPlannerDate,
  parseFm27TrainerSchedule,
  summarizeWeeklyTrainingLoad,
  type TrainingSlotCategory,
} from '../../utils/trainingPlanner';
import { MentoringOptimizerCard } from '../MentoringOptimizerCard';
import type { DecodedMentoringGroup } from '../../utils/mentoringOptimizer';
import { summarizeSquadTrainingAudit } from '../../utils/individualTrainingAuditSummary';
import { MobileViewLensPicker } from '../mobile/MobileViewLensPicker';
import { feedback } from '../../utils/feedbackBus';
import { captureEvent, reportWorkflowFailure } from '../../utils/telemetry';
import { useSubtabTelemetry } from '../../hooks/useSubtabTelemetry';

const IndividualTrainingAuditPanel = createRetryableLazy(
  () =>
    import('./IndividualTrainingAuditPanel').then((m) => ({
      default: m.IndividualTrainingAuditPanel,
    })),
  'IndividualTrainingAuditPanel',
);

const CATEGORY_STYLES: Record<TrainingSlotCategory, { badge: string; dot: string; label: string }> =
  {
    match: {
      badge: 'border-rose-500/40 bg-rose-500/15 text-rose-200',
      dot: 'bg-rose-400',
      label: 'Match',
    },
    tactics: {
      badge: 'border-sky-500/40 bg-sky-500/15 text-sky-200',
      dot: 'bg-sky-400',
      label: 'Tactics',
    },
    attacking: {
      badge: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-200',
      dot: 'bg-emerald-400',
      label: 'Attacking',
    },
    defending: {
      badge: 'border-amber-500/40 bg-amber-500/15 text-amber-200',
      dot: 'bg-amber-400',
      label: 'Defending',
    },
    physical: {
      badge: 'border-rose-500/40 bg-rose-500/15 text-rose-300',
      dot: 'bg-rose-400',
      label: 'Physical',
    },
    set_pieces: {
      badge: 'border-sky-500/40 bg-sky-500/15 text-sky-300',
      dot: 'bg-sky-400',
      label: 'Set Pieces',
    },
    recovery: {
      badge: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300',
      dot: 'bg-emerald-400',
      label: 'Recovery',
    },
    rest: {
      badge: 'border-slate-700 bg-slate-900/70 text-slate-400',
      dot: 'bg-slate-500',
      label: 'Rest',
    },
  };

export interface SquadTrainingViewProps {
  players: PlayerRecord[];
  mentoringGroups?: DecodedMentoringGroup[];
  recruitmentTargets?: RecruitmentTarget[];
  finances?: ClubFinancialInput | null;
  trackedTargets?: RecruitmentTarget[];
  onToggleTrackTarget?: (target: RecruitmentTarget) => void;
  activeInjuries?: DecodedFmSavePayload['activeInjuries'];
  clubName?: string;
  snapshotResetNonce?: number;
  saveDate: string;
  upcomingFixtures: DecodedFmSavePayload['upcomingFixtures'];
  importedSchedule?: PersistedImportedTrainingSchedule | null;
  onChangeImportedSchedule?: (schedule: PersistedImportedTrainingSchedule | null) => void;
  onSelectPlayer?: (player: PlayerRecord) => void;
  isFastSync?: boolean;
  importCoverage?: ImportCoverage;
  onRequestFullSync?: () => void;
  onRequestImport?: () => void;
  onTrySampleClub?: () => void;
  isLoadingSampleClub?: boolean;
  isColdStartHydrated?: boolean;
  onAskAnalyst?: (prompt: string) => void;
  onOpenKnowledgeBase?: (topicQuery?: string) => void;
}

type SquadTrainingSubTab = 'team' | 'individual';

const TRAINING_SUB_TABS: ReadonlyArray<{
  id: SquadTrainingSubTab;
  label: string;
  detail: string;
}> = [
  {
    id: 'team',
    label: 'Team Schedule & Mentoring',
    detail: 'Mentoring groups, 7-day planner, and 4-pillar guide.',
  },
  {
    id: 'individual',
    label: 'Individual Focus & Traits',
    detail: 'Squad-wide focus attributes, intensity safety, and trait advice.',
  },
];

export const SquadTrainingView: React.FC<SquadTrainingViewProps> = ({
  players,
  mentoringGroups = [],
  recruitmentTargets = [],
  finances = null,
  trackedTargets = [],
  onToggleTrackTarget,
  activeInjuries = [],
  clubName,
  snapshotResetNonce = 0,
  saveDate,
  upcomingFixtures,
  importedSchedule: controlledImportedSchedule,
  onChangeImportedSchedule,
  onSelectPlayer,
  isFastSync = false,
  importCoverage,
  onRequestFullSync,
  onRequestImport,
  onTrySampleClub,
  isLoadingSampleClub = false,
  isColdStartHydrated = true,
  onAskAnalyst,
  onOpenKnowledgeBase,
}) => {
  const [activeSubTab, setActiveSubTab] = useState<SquadTrainingSubTab>('team');
  useSubtabTelemetry({
    workspace: 'training',
    activeSubtab: activeSubTab,
  });
  const trainingSchedule = useMemo(
    () => buildDynamicTrainingSchedule(saveDate, upcomingFixtures),
    [saveDate, upcomingFixtures],
  );
  const auditSummary = useMemo(
    () => summarizeSquadTrainingAudit(players, activeInjuries),
    [players, activeInjuries],
  );

  const [selectedMobileDay, setSelectedMobileDay] = useState<number>(0);
  const importFileInputRef = useRef<HTMLInputElement>(null);
  const [localImportedSchedule, setLocalImportedSchedule] =
    useState<PersistedImportedTrainingSchedule | null>(null);
  const [importError, setImportError] = useState<string | null>(null);

  const importedSchedule =
    controlledImportedSchedule !== undefined ? controlledImportedSchedule : localImportedSchedule;

  const updateImportedSchedule = (next: PersistedImportedTrainingSchedule | null) => {
    if (controlledImportedSchedule === undefined) {
      setLocalImportedSchedule(next);
    }
    onChangeImportedSchedule?.(next);
  };

  const autoWeeklyDays = useMemo(
    () => buildWeeklyPlannerFromDynamicSchedule(trainingSchedule),
    [trainingSchedule],
  );

  const activeWeeklyDays = importedSchedule?.days ?? autoWeeklyDays;
  const loadSummary = useMemo(
    () => summarizeWeeklyTrainingLoad(activeWeeklyDays),
    [activeWeeklyDays],
  );

  const handleImportTrainerFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = parseFm27TrainerSchedule(text);
      if (!parsed) {
        reportWorkflowFailure({
          scope: 'training.schedule_import',
          stage: 'parse_schedule',
          message: 'Failed to parse training schedule file',
          event: {
            name: 'training_schedule_import_failed',
            properties: { reason: 'parse_error' },
          },
        });
        setImportError(
          'Could not read that schedule. Upload an exported FM27 training schedule (.json) or a Mon–Sun 3-slot CSV file.',
        );
        return;
      }
      setImportError(null);
      updateImportedSchedule({
        days: parsed.days,
        sourceLabel: `${parsed.sourceLabel} (${file.name})`,
      });
      captureEvent('training_schedule_imported', { day_count: parsed.days.length });
    } catch (err) {
      reportWorkflowFailure({
        scope: 'training.schedule_import',
        stage: 'read_file',
        error: err,
        event: {
          name: 'training_schedule_import_failed',
          properties: { reason: 'file_read_error' },
        },
      });
      setImportError('Failed to read the selected training schedule file.');
    }
  };

  const isSquadViewImport = !isFastSync && importCoverage === 'squad_view';
  const hasIncompleteCoverage = Boolean(isFastSync || isSquadViewImport);
  const fullSyncAction = onRequestFullSync ?? onRequestImport;

  if (players.length === 0) {
    return (
      <div className="py-6">
        <EmptyStatePanel
          copy={EMPTY_STATES.squad}
          onRequestImport={onRequestImport}
          onTrySampleClub={onTrySampleClub}
          isLoadingSampleClub={isLoadingSampleClub}
          isColdStartHydrated={isColdStartHydrated}
          icon={<Calendar className="h-5 w-5" />}
        />
      </div>
    );
  }

  const isMissingFixtureContext = !importedSchedule && upcomingFixtures.length === 0;
  const zeroAlertDotClass = hasIncompleteCoverage
    ? isFastSync
      ? 'bg-amber-400'
      : 'bg-slate-400'
    : 'bg-emerald-400';

  return (
    <div className="mt-3 sm:mt-4 desktop-shell:mt-2 space-y-4 desktop-shell:space-y-3">
      {isFastSync && (
        <PartialSaveNotice
          variant="inline"
          tone="amber"
          testId="squad-training-partial-save-notice"
          title="Fast Sync skips global injuries"
          description="Fast Sync skips the global injury list, so training intensity safety alerts may be incomplete. Run a Full Sync to verify injured players are not on heavy training."
          actionLabel="Run Full Sync"
          onAction={fullSyncAction}
        />
      )}

      {isSquadViewImport && (
        <PartialSaveNotice
          variant="inline"
          tone="amber"
          testId="squad-training-partial-save-notice"
          title="Partial training coverage from Squad View import"
          description="Squad View imports omit active injuries, live training intensities, and upcoming fixtures. Import a full .fm save for verified safety alerts and fixture-based periodisation. Custom JSON/CSV schedule import remains available."
          actionLabel="Import Full Save"
          onAction={onRequestImport}
        />
      )}

      {/* Desktop Segmented Sub-View Switcher + Inline Audit Summary */}
      <div className="hidden desktop-shell:flex flex-wrap items-center justify-between gap-3">
        <div
          role="group"
          aria-label="Squad Training Views"
          className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-900/70 border border-slate-800"
        >
          {TRAINING_SUB_TABS.map((tab) => {
            const isActive = activeSubTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                aria-pressed={isActive}
                onClick={() => setActiveSubTab(tab.id)}
                className={`min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center justify-center px-3 py-1 rounded-md border text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                  isActive
                    ? 'bg-slate-800/70 border-slate-700 text-white shadow-xs'
                    : 'border-transparent text-slate-300 hover:text-slate-100 hover:bg-slate-800/70'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
        <div className="flex items-center gap-2 type-meta font-mono text-slate-400">
          <span
            aria-hidden="true"
            className={`inline-block h-1.5 w-1.5 rounded-full ${
              auditSummary.intensityAlertCount > 0 ? 'bg-amber-400' : zeroAlertDotClass
            }`}
          />
          <span className="text-slate-100">
            {auditSummary.intensityAlertCount > 0
              ? `${auditSummary.intensityAlertCount} Intensity ${auditSummary.intensityAlertCount === 1 ? 'Alert' : 'Alerts'}`
              : hasIncompleteCoverage
                ? isFastSync
                  ? 'Partial Intensity Check'
                  : 'Intensity Unverified'
                : '0 Intensity Alerts'}
          </span>
          <span aria-hidden="true" className="text-slate-400">
            ·
          </span>
          <span className="text-slate-100">
            {auditSummary.traitActionCount} Trait{' '}
            {auditSummary.traitActionCount === 1 ? 'Action' : 'Actions'}
          </span>
          <span aria-hidden="true" className="text-slate-400">
            ·
          </span>
          <span>{auditSummary.totalAudited} Players Audited</span>
        </div>
      </div>

      {/* Mobile Sub-View Picker (avoids stacked tablist rows on compact-shell) */}
      <div className="desktop-shell:hidden space-y-2">
        <MobileViewLensPicker
          options={TRAINING_SUB_TABS}
          activeId={activeSubTab}
          onChange={setActiveSubTab}
          prefix="View"
          dialogTitle="Squad Training View"
          dialogSubtitle="Switch between Team Schedule & Mentoring and Individual Focus & Traits."
          className="w-full"
        />
        <div className="flex flex-wrap items-center gap-2 type-meta font-mono text-slate-400 px-1">
          <span
            aria-hidden="true"
            className={`inline-block h-1.5 w-1.5 rounded-full ${
              auditSummary.intensityAlertCount > 0 ? 'bg-amber-400' : zeroAlertDotClass
            }`}
          />
          <span className="text-slate-100">
            {auditSummary.intensityAlertCount > 0
              ? `${auditSummary.intensityAlertCount} Alerts`
              : hasIncompleteCoverage
                ? isFastSync
                  ? 'Partial Check'
                  : 'Unverified'
                : '0 Alerts'}
          </span>
          <span aria-hidden="true">·</span>
          <span className="text-slate-100">{auditSummary.traitActionCount} Traits</span>
          <span aria-hidden="true">·</span>
          <span>{auditSummary.totalAudited} Audited</span>
        </div>
      </div>

      <div className="space-y-4 desktop-shell:space-y-3">
        {activeSubTab === 'individual' ? (
          <LazyBoundary
            scopeLabel="Individual Focus & Traits Audit"
            fallback={
              <div className="rounded-xl border border-slate-800 bg-slate-900 p-6 text-center text-xs text-slate-400">
                Loading Individual Focus &amp; Traits audit...
              </div>
            }
          >
            <IndividualTrainingAuditPanel
              players={players}
              activeInjuries={activeInjuries}
              isFastSync={isFastSync}
              importCoverage={importCoverage}
              onSelectPlayer={onSelectPlayer}
            />
          </LazyBoundary>
        ) : (
          <>
            <MentoringOptimizerCard
              players={players}
              existingGroups={mentoringGroups}
              recruitmentTargets={recruitmentTargets}
              finances={finances}
              trackedTargets={trackedTargets}
              onToggleTrackTarget={onToggleTrackTarget}
              clubName={clubName}
              saveDate={saveDate}
              snapshotResetNonce={snapshotResetNonce}
              onSelectPlayer={onSelectPlayer}
              onAskAnalyst={onAskAnalyst}
              onOpenKnowledgeBase={onOpenKnowledgeBase}
            />

            {/* 7-Day FM27 Training Planner (Mon-Sun, 3 slots/day, Mobile Day-by-Day + fm27-trainer JSON/CSV Import) */}
            <div className="p-4 sm:p-5 surface-elevated border border-slate-800 rounded-xl space-y-4">
              <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 pb-3 border-b border-slate-800">
                <div className="flex items-start gap-3">
                  <Calendar className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <SectionHeading level={2} scale="section" className="text-slate-100">
                        7-Day Training Planner &amp; Recovery ({formatDisplayDate(saveDate)})
                      </SectionHeading>
                      {importedSchedule && (
                        <StatusBadge tone="positive" size="sm">
                          Saved to Campaign
                        </StatusBadge>
                      )}
                    </div>
                    <p className="text-xs text-slate-400 mt-0.5">
                      {importedSchedule
                        ? `Active Custom Schedule: ${importedSchedule.sourceLabel}`
                        : isMissingFixtureContext
                          ? isSquadViewImport
                            ? 'Generic baseline week · Squad View omits upcoming fixtures (import a full .fm save or custom JSON/CSV schedule)'
                            : 'Generic baseline week · No upcoming fixtures in save for match-day periodisation'
                          : `Auto-periodised from ${upcomingFixtures.length} upcoming fixtures · Mandatory Post-Match Rest`}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <input
                    ref={importFileInputRef}
                    id="fm27-trainer-import"
                    name="trainerScheduleFile"
                    type="file"
                    accept=".json,.csv,.txt"
                    onChange={handleImportTrainerFile}
                    tabIndex={-1}
                    aria-hidden="true"
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => importFileInputRef.current?.click()}
                    className="min-h-[44px] desktop-shell:min-h-[38px] inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/25 transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                  >
                    <Upload aria-hidden="true" className="h-3.5 w-3.5" />
                    Import Schedule JSON/CSV
                  </button>
                  {importedSchedule && (
                    <button
                      type="button"
                      onClick={() => {
                        const priorSchedule = structuredClone(importedSchedule);
                        updateImportedSchedule(null);
                        setImportError(null);
                        let undone = false;
                        feedback.undo('Reset training schedule to auto', () => {
                          if (undone) return;
                          undone = true;
                          updateImportedSchedule(priorSchedule);
                        });
                      }}
                      className="min-h-[44px] desktop-shell:min-h-[38px] inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-slate-700 transition cursor-pointer"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      Reset Auto
                    </button>
                  )}
                </div>
              </div>

              <StatusBanner
                severity="error"
                message={importError}
                className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300"
              />

              {/* Intensity & Fatigue Summary Bar */}
              <div className="rounded-xl border border-slate-800 surface-recessed p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-bold text-slate-200">
                    <Activity className="h-4 w-4 text-emerald-400" />
                    Weekly Intensity &amp; Fatigue Summary
                  </div>
                  {isMissingFixtureContext ? (
                    <StatusBadge
                      tone="neutral"
                      size="sm"
                      data-testid="training-planner-fallback-badge"
                    >
                      Baseline Template · No Fixtures · Fatigue {loadSummary.fatigueIndex}/100
                    </StatusBadge>
                  ) : (
                    <StatusBadge
                      tone={
                        loadSummary.riskTier === 'Optimal / Low Injury Risk'
                          ? 'positive'
                          : loadSummary.riskTier === 'Moderate Load'
                            ? 'warning'
                            : 'critical'
                      }
                      size="sm"
                    >
                      {loadSummary.riskTier} · Fatigue {loadSummary.fatigueIndex}/100
                    </StatusBadge>
                  )}
                </div>

                <div className="h-2 w-full rounded-full bg-slate-800 overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-[width] ${
                      isMissingFixtureContext
                        ? 'bg-slate-500'
                        : loadSummary.fatigueIndex >= 72
                          ? 'bg-rose-500'
                          : loadSummary.fatigueIndex >= 52
                            ? 'bg-amber-400'
                            : 'bg-emerald-400'
                    }`}
                    style={{ width: `${loadSummary.fatigueIndex}%` }}
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 type-meta text-slate-400">
                  <div className="flex flex-wrap gap-3 font-mono">
                    <span className="text-amber-300">High: {loadSummary.highCount}</span>
                    <span className="text-sky-300">Med: {loadSummary.mediumCount}</span>
                    <span className="text-emerald-300">Low: {loadSummary.lowCount}</span>
                    <span className="text-slate-300">Rest: {loadSummary.restCount}</span>
                  </div>
                  <span>{loadSummary.summaryNote}</span>
                </div>
              </div>

              {/* Mobile-Friendly Day-by-Day View */}
              <div className="desktop-shell:hidden space-y-3">
                <div className="flex overflow-x-auto no-scrollbar mobile-strip-fade gap-1.5">
                  {activeWeeklyDays.map((day, idx) => (
                    <ToggleButton
                      key={day.dayShort}
                      pressed={selectedMobileDay === idx}
                      onClick={() => setSelectedMobileDay(idx)}
                      className={`min-w-[44px] flex-1 min-h-[44px] shrink-0 rounded-lg border px-1 py-2 text-center type-meta font-semibold transition cursor-pointer ${
                        selectedMobileDay === idx
                          ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                          : 'surface-recessed text-slate-400 border-slate-800'
                      }`}
                    >
                      {day.dayShort}
                    </ToggleButton>
                  ))}
                </div>

                {(() => {
                  const activeDay = activeWeeklyDays[selectedMobileDay] ?? activeWeeklyDays[0];
                  return (
                    <div className="rounded-xl border border-slate-800 surface-recessed p-4 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-sm font-bold text-white">
                            {activeDay.dayFull}
                            {activeDay.dateLabel ? ` · ${activeDay.dateLabel}` : ''}
                          </div>
                          {activeDay.fixtureContext && (
                            <div className="type-meta text-emerald-400 mt-0.5">
                              {activeDay.fixtureContext}
                            </div>
                          )}
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            aria-label="Previous day"
                            onClick={() => setSelectedMobileDay((d) => (d + 6) % 7)}
                            className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg border border-slate-700 bg-slate-900 text-slate-300 cursor-pointer"
                          >
                            <ChevronLeft className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            aria-label="Next day"
                            onClick={() => setSelectedMobileDay((d) => (d + 1) % 7)}
                            className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg border border-slate-700 bg-slate-900 text-slate-300 cursor-pointer"
                          >
                            <ChevronRight className="h-4 w-4" />
                          </button>
                        </div>
                      </div>

                      <div className="space-y-2">
                        {activeDay.slots.map((slot, sIdx) => {
                          const style = CATEGORY_STYLES[slot.category];
                          const slotTitle =
                            sIdx === 0
                              ? 'Slot 1 (Morning)'
                              : sIdx === 1
                                ? 'Slot 2 (Afternoon)'
                                : 'Slot 3 (Extra / Rest)';
                          return (
                            <div key={sIdx} className={`rounded-lg border p-3 ${style.badge}`}>
                              <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 type-label uppercase tracking-wider">
                                <span>{slotTitle}</span>
                                <span>{style.label}</span>
                              </div>
                              <div className="mt-1 text-xs font-semibold">{slot.label}</div>
                            </div>
                          );
                        })}
                      </div>

                      {activeDay.directive && (
                        <p className="type-body text-slate-400 border-t border-slate-800 pt-2">
                          {activeDay.directive}
                        </p>
                      )}
                    </div>
                  );
                })()}
              </div>

              {/* Desktop 7-Column Mon-Sun Planner Grid */}
              <div className="hidden desktop-shell:grid desktop-shell:grid-cols-7 gap-3">
                {activeWeeklyDays.map((day) => (
                  <div
                    key={day.dayShort}
                    className="rounded-xl border border-slate-800 surface-recessed p-3 flex flex-col gap-2"
                  >
                    <div className="border-b border-slate-800 pb-2">
                      <div className="flex items-center justify-between gap-2 min-w-0">
                        <span className="text-xs font-bold text-white shrink-0">
                          {day.dayShort}
                        </span>
                        {day.dateLabel && (
                          <span
                            className="min-w-0 truncate text-right font-mono type-meta text-slate-400"
                            title={day.dateLabel}
                          >
                            {formatCompactPlannerDate(day.dateLabel)}
                          </span>
                        )}
                      </div>
                      <div
                        className="min-h-4 type-meta text-emerald-400 truncate mt-0.5"
                        title={day.fixtureContext || undefined}
                      >
                        {day.fixtureContext ?? ''}
                      </div>
                    </div>

                    <div className="space-y-1.5 flex-1">
                      {day.slots.map((slot, sIdx) => {
                        const style = CATEGORY_STYLES[slot.category];
                        return (
                          <div
                            key={sIdx}
                            className={`rounded-lg border px-2 py-2 type-meta leading-snug ${style.badge}`}
                          >
                            <div className="flex items-center gap-1.5 type-meta uppercase tracking-wider mb-0.5">
                              <span className={`h-1.5 w-1.5 rounded-full ${style.dot}`} />
                              <span>{style.label}</span>
                            </div>
                            <div className="font-semibold break-words">{slot.label}</div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* FM27 Tactical Effectiveness — 4-Pillar Weekly Training Focus */}
            <div className="surface-elevated border border-slate-800 rounded-xl p-4 sm:p-5">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 mb-3">
                <div>
                  <SectionHeading level={2} scale="section" className="text-slate-100">
                    FM27 Tactical Effectiveness — 4-Pillar Training Guide
                  </SectionHeading>
                  <p className="text-xs text-slate-400">
                    Target your weakest Tactical Effectiveness pillar each week to raise matchday
                    execution.
                  </p>
                </div>
                <span className="type-meta font-mono text-emerald-400">
                  FM27 {VERIFIED_FM27_PATCH_LABEL}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                {[
                  {
                    pillar: '1. Tactical Understanding',
                    sessions: 'Match Tactics · Shadow Play · IP/OOP Shape',
                    cue: 'Prioritise after formation tweaks, new signings, or dip in familiarity.',
                  },
                  {
                    pillar: '2. Player Ability',
                    sessions: 'Positional Role · Attacking/Defending Units',
                    cue: 'Target weak IP/OOP role slots and individual focus attributes.',
                  },
                  {
                    pillar: '3. Player Buy-In',
                    sessions: 'Team Bonding · Community Outreach · Praise',
                    cue: 'Schedule weekly when morale, dynamics, or squad cohesion slip.',
                  },
                  {
                    pillar: '4. Next Match Info',
                    sessions: 'Match Preview · Match Review · Set Pieces',
                    cue: 'Always slot Match Preview pre-game and Match Review post-game.',
                  },
                ].map((item) => (
                  <div
                    key={item.pillar}
                    className="rounded-lg border border-slate-800 surface-recessed p-3 space-y-1.5"
                  >
                    <div className="heading-card text-slate-100">{item.pillar}</div>
                    <div className="type-meta font-medium text-emerald-400">{item.sessions}</div>
                    <p className="type-body text-slate-400 leading-relaxed">{item.cue}</p>
                  </div>
                ))}
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
