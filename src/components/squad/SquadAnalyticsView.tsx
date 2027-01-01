import React, { useCallback, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { PlayerRecord } from '../../types/fm27';
import type {
  LastMatchTacticBlueprint,
  RecruitmentTarget,
  SquadPlannerSlot,
} from '../../types/fmSave';
import type { SquadTransferAuditSummary } from '../../utils/transferAudit';
import type { ImportCoverage } from '../../utils/sectionLabels';
import {
  ANALYTICS_DECK_TABS,
  type AnalyticsDeckTabId,
  resolveInitialAnalyticsDeckTab,
} from '../../utils/mobileAnalyticsSelectors';
import {
  InteractiveScatterExplorer,
  SquadDepthAndPlannerChart,
} from '../charts/SquadScatterAndPlannerCharts';
import type { ScatterExplorerState } from './squadTableConfig';
import { PitchZoneHeatmap } from '../charts/PitchZoneHeatmap';
import { FinishingDumbbellChart } from '../charts/FinishingDumbbellChart';
import { PressingLeadersCard } from '../charts/PressingLeadersCard';
import { AgeMinutesCurveChart } from '../charts/AgeMinutesCurveChart';
import { WageValueChart } from '../charts/WageValueAndPulseCharts';
import { MobileViewLensPicker } from '../mobile/MobileViewLensPicker';
import { SquadDepthVerdictCard } from './SquadDepthVerdictCard';
import { SquadStatsNotice, type SquadStatsNoticeMode } from './SquadStatsNotice';
import { useIsMobileViewport } from '../../hooks/useIsMobileViewport';

interface SquadAnalyticsViewProps {
  players: PlayerRecord[];
  lastMatchTactic: LastMatchTacticBlueprint | null;
  squadPlanner: SquadPlannerSlot[] | null;
  onSelectPlayer?: (player: PlayerRecord) => void;
  activeRadarPlayer: PlayerRecord | null;
  setRadarPlayerId: Dispatch<SetStateAction<string>>;
  squadTransferAudit: SquadTransferAuditSummary;
  recruitmentTargets?: RecruitmentTarget[];
  scatterState?: ScatterExplorerState;
  onChangeScatterState?: Dispatch<SetStateAction<ScatterExplorerState>>;
  missingMatchStats?: boolean;
  statsNoticeMode?: SquadStatsNoticeMode;
  importCoverage?: ImportCoverage;
  isFastSync?: boolean;
  onRequestImport?: () => void;
  onRequestFullSync?: () => void;
}

const ANALYTICS_DECK_TAB_OPTIONS = ANALYTICS_DECK_TABS.map((tab) => ({
  id: tab.id,
  label: tab.shortLabel,
}));

export const SquadAnalyticsView: React.FC<SquadAnalyticsViewProps> = React.memo(
  ({
    players,
    lastMatchTactic,
    squadPlanner,
    onSelectPlayer,
    activeRadarPlayer,
    setRadarPlayerId,
    squadTransferAudit,
    recruitmentTargets,
    scatterState,
    onChangeScatterState,
    missingMatchStats = false,
    statsNoticeMode,
    importCoverage,
    isFastSync = false,
    onRequestImport,
    onRequestFullSync,
  }) => {
    const handleScatterSelectPlayer = useCallback(
      (p: PlayerRecord) => {
        setRadarPlayerId(p.id);
        onSelectPlayer?.(p);
      },
      [setRadarPlayerId, onSelectPlayer],
    );
    const isMobileDeck = useIsMobileViewport('compact');
    const [activeDeckTab, setActiveDeckTab] = useState<AnalyticsDeckTabId>(() =>
      resolveInitialAnalyticsDeckTab(),
    );
    const resolvedStatsNoticeMode: SquadStatsNoticeMode =
      statsNoticeMode ??
      (importCoverage === 'squad_view' ? 'squad_view' : isFastSync ? 'fast_sync' : 'preseason');
    const activeDeckIndex = Math.max(
      0,
      ANALYTICS_DECK_TABS.findIndex((tab) => tab.id === activeDeckTab),
    );
    const stepDeckTab = (delta: -1 | 1) => {
      const nextIndex =
        (activeDeckIndex + delta + ANALYTICS_DECK_TABS.length) % ANALYTICS_DECK_TABS.length;
      const nextTab = ANALYTICS_DECK_TABS[nextIndex];
      if (nextTab) setActiveDeckTab(nextTab.id);
    };

    return (
      <div className="space-y-4 mt-3">
        <SquadStatsNotice
          showStatsNotice={missingMatchStats}
          statsNoticeMode={resolvedStatsNoticeMode}
          onRequestImport={onRequestImport}
          onRequestFullSync={onRequestFullSync}
        />

        {/* Compact mobile Chart Picker (replaces stacked tablist below desktop-shell; desktop-shell stacks all 5 charts) */}
        <div className="desktop-shell:hidden flex items-center justify-between gap-2">
          <MobileViewLensPicker
            options={ANALYTICS_DECK_TAB_OPTIONS}
            activeId={activeDeckTab}
            onChange={setActiveDeckTab}
            prefix="View"
            dialogTitle="Squad Analytics View"
            dialogSubtitle="Choose which squad chart to inspect."
            className="flex-1 min-w-0"
          />
          <div className="inline-flex items-center gap-1 shrink-0">
            <button
              type="button"
              aria-label="Previous analytics view"
              onClick={() => stepDeckTab(-1)}
              className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg border border-slate-800 bg-slate-900 text-slate-200 hover:border-emerald-500/40 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
            >
              <ChevronLeft aria-hidden="true" className="w-4 h-4" />
            </button>
            <button
              type="button"
              aria-label="Next analytics view"
              onClick={() => stepDeckTab(1)}
              className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg border border-slate-800 bg-slate-900 text-slate-200 hover:border-emerald-500/40 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
            >
              <ChevronRight aria-hidden="true" className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* 1. Pitch Zone Strength Heatmap */}
        {(!isMobileDeck || activeDeckTab === 'pitch') && (
          <div className={activeDeckTab === 'pitch' ? 'block' : 'hidden desktop-shell:block'}>
            <PitchZoneHeatmap players={players} onSelectPlayer={onSelectPlayer} />
          </div>
        )}

        {/* 2. Finishing Dumbbell & Squad Scatter Explorer */}
        {(!isMobileDeck || activeDeckTab === 'finishing') && (
          <div
            className={
              activeDeckTab === 'finishing' ? 'space-y-4' : 'hidden desktop-shell:block space-y-4'
            }
          >
            <FinishingDumbbellChart
              players={players}
              onSelectPlayer={onSelectPlayer}
              isFastSync={isFastSync}
              importCoverage={importCoverage}
            />
            <InteractiveScatterExplorer
              players={players}
              recruitmentTargets={recruitmentTargets}
              selectedPlayerId={activeRadarPlayer?.id || null}
              scatterState={scatterState}
              onChangeScatterState={onChangeScatterState}
              onSelectPlayer={handleScatterSelectPlayer}
            />
          </div>
        )}

        {/* 3. Pressing Leaders Per 90 */}
        {(!isMobileDeck || activeDeckTab === 'pressing') && (
          <div className={activeDeckTab === 'pressing' ? 'block' : 'hidden desktop-shell:block'}>
            <PressingLeadersCard
              players={players}
              onSelectPlayer={onSelectPlayer}
              isFastSync={isFastSync}
              importCoverage={importCoverage}
            />
          </div>
        )}

        {/* 4. Age-Curve, Minutes & Wage Value-for-Money */}
        {(!isMobileDeck || activeDeckTab === 'age') && (
          <div
            className={
              activeDeckTab === 'age' ? 'space-y-4' : 'hidden desktop-shell:block space-y-4'
            }
          >
            <AgeMinutesCurveChart
              players={players}
              onSelectPlayer={onSelectPlayer}
              isFastSync={isFastSync}
              importCoverage={importCoverage}
            />
            <WageValueChart
              players={players}
              lastMatchTactic={lastMatchTactic}
              squadPlanner={squadPlanner}
              squadTransferAudit={squadTransferAudit}
              onSelectPlayer={onSelectPlayer}
            />
          </div>
        )}

        {/* 5. 3-Tier Depth Verdicts & FM27 Squad Planner */}
        {(!isMobileDeck || activeDeckTab === 'depth') && (
          <div
            className={
              activeDeckTab === 'depth' ? 'space-y-4' : 'hidden desktop-shell:block space-y-4'
            }
          >
            <SquadDepthVerdictCard players={players} onSelectPlayer={onSelectPlayer} />
            <SquadDepthAndPlannerChart
              positionalNeeds={squadTransferAudit.positionalNeeds}
              squadPlanner={squadPlanner}
              lastMatchTactic={lastMatchTactic}
            />
          </div>
        )}
      </div>
    );
  },
);
SquadAnalyticsView.displayName = 'SquadAnalyticsView';
