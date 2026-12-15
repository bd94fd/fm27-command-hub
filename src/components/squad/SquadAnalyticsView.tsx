import React, { useEffect, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import { useRovingTablist } from '../../hooks/useRovingTablist';
import type { MatchLogEntry, PlayerRecord } from '../../types/fm27';
import type {
  ClubGovernanceState,
  DivisionBenchmarks,
  LastMatchTacticBlueprint,
  SquadPlannerSlot,
} from '../../types/fmSave';
import type { SquadTransferAuditSummary, TransferActionVerdict } from '../../utils/transferAudit';
import {
  ANALYTICS_DECK_TABS,
  type AnalyticsDeckTabId,
  resolveInitialAnalyticsDeckTab,
} from '../../utils/mobileAnalyticsSelectors';
import {
  InteractiveScatterExplorer,
  SquadDepthAndPlannerChart,
} from '../charts/SquadScatterAndPlannerCharts';
import { PitchZoneHeatmap } from '../charts/PitchZoneHeatmap';
import { FinishingDumbbellChart } from '../charts/FinishingDumbbellChart';
import { PressingLeadersCard } from '../charts/PressingLeadersCard';
import { AgeMinutesCurveChart } from '../charts/AgeMinutesCurveChart';
import { WageValueChart } from '../charts/WageValueAndPulseCharts';
import { SquadDepthVerdictCard } from './SquadDepthVerdictCard';

interface SquadAnalyticsViewProps {
  players: PlayerRecord[];
  matches: MatchLogEntry[];
  saveDate: string;
  divisionBenchmarks: DivisionBenchmarks | null;
  governance: ClubGovernanceState | null;
  lastMatchTactic: LastMatchTacticBlueprint | null;
  squadPlanner: SquadPlannerSlot[] | null;
  onSelectPlayer?: (player: PlayerRecord) => void;
  activeRadarPlayer: PlayerRecord | null;
  setRadarPlayerId: Dispatch<SetStateAction<string>>;
  squadTransferAudit: SquadTransferAuditSummary;
  transferVerdictById: Map<string, TransferActionVerdict>;
}

export const SquadAnalyticsView: React.FC<SquadAnalyticsViewProps> = ({
  players,
  matches,
  lastMatchTactic,
  squadPlanner,
  onSelectPlayer,
  activeRadarPlayer,
  setRadarPlayerId,
  squadTransferAudit,
}) => {
  const [activeDeckTab, setActiveDeckTab] = useState<AnalyticsDeckTabId>(() =>
    resolveInitialAnalyticsDeckTab(matches.length >= 2),
  );
  const [isMobileDeck, setIsMobileDeck] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return false;
    }
    return window.matchMedia('(max-width: 767px)').matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mq = window.matchMedia('(max-width: 767px)');
    const update = () => setIsMobileDeck(mq.matches);
    update();
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', update);
      return () => mq.removeEventListener('change', update);
    }
    mq.addListener(update);
    return () => mq.removeListener(update);
  }, []);

  const deckTablist = useRovingTablist<AnalyticsDeckTabId>({
    items: ANALYTICS_DECK_TABS.map((tab) => tab.id),
    activeId: activeDeckTab,
    onChange: setActiveDeckTab,
    ariaLabel: 'Squad analytics deck',
  });

  const panelPropsFor = (id: AnalyticsDeckTabId) =>
    isMobileDeck ? deckTablist.getPanelProps(id) : {};

  return (
    <div className="space-y-4 mt-3">
      {/* Focused 5-Slide Squad Analytics Deck Switcher (R128: zero duplicate xG Trend or single-player Radar) */}
      <div
        {...deckTablist.getTablistProps()}
        className="md:hidden flex flex-nowrap overflow-x-auto no-scrollbar mobile-strip-fade gap-1.5 pb-1"
      >
        {ANALYTICS_DECK_TABS.map((tab, index) => {
          const active = activeDeckTab === tab.id;
          return (
            <button
              key={tab.id}
              {...deckTablist.getTabProps(tab.id, index)}
              className={`shrink-0 whitespace-nowrap min-h-[40px] px-3 py-1.5 rounded-xl text-xs font-semibold border transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                active
                  ? 'bg-emerald-500/20 text-emerald-800 dark:text-emerald-300 border-emerald-500/40'
                  : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400 border-slate-200 dark:border-slate-800'
              }`}
            >
              {tab.shortLabel}
            </button>
          );
        })}
      </div>

      {/* 1. Pitch Zone Strength Heatmap */}
      <div
        {...panelPropsFor('pitch')}
        className={activeDeckTab === 'pitch' ? 'block' : 'hidden md:block'}
      >
        <PitchZoneHeatmap players={players} onSelectPlayer={onSelectPlayer} />
      </div>

      {/* 2. Finishing Dumbbell & Squad Scatter Explorer */}
      <div
        {...panelPropsFor('finishing')}
        className={activeDeckTab === 'finishing' ? 'space-y-4' : 'hidden md:block space-y-4'}
      >
        <FinishingDumbbellChart players={players} onSelectPlayer={onSelectPlayer} />
        <InteractiveScatterExplorer
          players={players}
          selectedPlayerId={activeRadarPlayer?.id || null}
          onSelectPlayer={(p) => {
            setRadarPlayerId(p.id);
            onSelectPlayer?.(p);
          }}
        />
      </div>

      {/* 3. Pressing Leaders Per 90 */}
      <div
        {...panelPropsFor('pressing')}
        className={activeDeckTab === 'pressing' ? 'block' : 'hidden md:block'}
      >
        <PressingLeadersCard players={players} onSelectPlayer={onSelectPlayer} />
      </div>

      {/* 4. Age-Curve, Minutes & Wage Value-for-Money */}
      <div
        {...panelPropsFor('age')}
        className={activeDeckTab === 'age' ? 'space-y-4' : 'hidden md:block space-y-4'}
      >
        <AgeMinutesCurveChart players={players} onSelectPlayer={onSelectPlayer} />
        <WageValueChart players={players} onSelectPlayer={onSelectPlayer} />
      </div>

      {/* 5. 3-Tier Depth Verdicts & FM27 Squad Planner */}
      <div
        {...panelPropsFor('depth')}
        className={activeDeckTab === 'depth' ? 'space-y-4' : 'hidden md:block space-y-4'}
      >
        <SquadDepthVerdictCard players={players} onSelectPlayer={onSelectPlayer} />
        <SquadDepthAndPlannerChart
          positionalNeeds={squadTransferAudit.positionalNeeds}
          squadPlanner={squadPlanner}
          lastMatchTactic={lastMatchTactic}
        />
      </div>
    </div>
  );
};
