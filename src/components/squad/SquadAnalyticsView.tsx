import React, { useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import type { MatchLogEntry, PlayerRecord } from '../../types/fm27';
import type {
  ClubGovernanceState,
  DivisionBenchmarks,
  LastMatchTacticBlueprint,
  SquadPlannerSlot,
} from '../../types/fmSave';
import type { SquadTransferAuditSummary, TransferActionVerdict } from '../../utils/transferAudit';
import { evaluateSquadPlayerCard } from '../../utils/cardIntelligenceEngine';
import {
  ANALYTICS_DECK_TABS,
  type AnalyticsDeckTabId,
  resolveInitialAnalyticsDeckTab,
} from '../../utils/mobileAnalyticsSelectors';
import {
  AttributeRadarChart,
  PercentilePizzaChart,
} from '../charts/PlayerRadarAndPizzaCharts';
import { MatchXgMomentumChart } from '../charts/MatchXgMomentumChart';
import {
  InteractiveScatterExplorer,
  SquadDepthAndPlannerChart,
} from '../charts/SquadScatterAndPlannerCharts';
import { PitchZoneHeatmap } from '../charts/PitchZoneHeatmap';
import { FinishingDumbbellChart } from '../charts/FinishingDumbbellChart';
import { PressingLeadersCard } from '../charts/PressingLeadersCard';
import { AgeMinutesCurveChart } from '../charts/AgeMinutesCurveChart';
import {
  MatchdayXgPulseRibbon,
  WageValueChart,
} from '../charts/WageValueAndPulseCharts';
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
  saveDate,
  divisionBenchmarks,
  governance,
  lastMatchTactic,
  squadPlanner,
  onSelectPlayer,
  activeRadarPlayer,
  setRadarPlayerId,
  squadTransferAudit,
  transferVerdictById,
}) => {
  const [activeDeckTab, setActiveDeckTab] = useState<AnalyticsDeckTabId>(() =>
    resolveInitialAnalyticsDeckTab(matches.length >= 2)
  );

  const deckTabs = ANALYTICS_DECK_TABS.filter(
    (tab) => tab.id !== 'xg' || matches.length >= 2
  );
  const effectiveDeckTab: AnalyticsDeckTabId =
    activeDeckTab === 'xg' && matches.length < 2 ? 'pitch' : activeDeckTab;

  return (
    <div className="space-y-4 mt-3">
      {/* Focused Single-Row Analytics Deck Switcher (1 visual at a time on mobile; all visible on md+ or selectable) */}
      <div
        role="tablist"
        aria-label="Squad analytics deck"
        className="md:hidden flex flex-nowrap overflow-x-auto gap-1.5 pb-1"
      >
        {deckTabs.map((tab) => {
          const active = effectiveDeckTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setActiveDeckTab(tab.id)}
              className={`shrink-0 whitespace-nowrap min-h-[44px] px-3 py-2 rounded-xl text-xs font-semibold border transition cursor-pointer ${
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

      {/* Row 0: Interactive Vertical Pitch Zone Strength Heatmap (R86) */}
      <div className={effectiveDeckTab === 'pitch' ? 'block' : 'hidden md:block'}>
        <PitchZoneHeatmap players={players} onSelectPlayer={onSelectPlayer} />
      </div>

      {/* Row 0b: xG vs Goals & xA vs Assists Finishing Dumbbell Chart (R87) */}
      <div className={effectiveDeckTab === 'finishing' ? 'block' : 'hidden md:block'}>
        <FinishingDumbbellChart players={players} onSelectPlayer={onSelectPlayer} />
      </div>

      {/* Row 0b-ii: Pressing Leaders Per 90 (R113 — fmsave 0.16.0) */}
      <div className={effectiveDeckTab === 'pressing' ? 'block' : 'hidden md:block'}>
        <PressingLeadersCard players={players} onSelectPlayer={onSelectPlayer} />
      </div>

      {/* Row 0c: Age-Curve & Minutes Peak-Window Strip (R88) */}
      <div className={effectiveDeckTab === 'age' ? 'block' : 'hidden md:block'}>
        <AgeMinutesCurveChart players={players} onSelectPlayer={onSelectPlayer} />
      </div>

      {/* Row 0d: Wage Value-for-Money Ranking (R89) */}
      <div className={effectiveDeckTab === 'value' ? 'block' : 'hidden md:block'}>
        <WageValueChart players={players} onSelectPlayer={onSelectPlayer} />
      </div>

      {/* Row 1: Radar + 8-Spoke Percentile Pizza + Verdict */}
      <div className={effectiveDeckTab === 'radar' ? 'block' : 'hidden md:block'}>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/70 p-3.5 sm:p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <span className="text-xs font-semibold text-slate-900 dark:text-white">
                Player Radar &amp; Position Percentile Pizza
              </span>
              <p className="text-micro text-slate-500 dark:text-slate-400">
                Compare attributes and division-benchmarked percentiles side-by-side
              </p>
            </div>
            <select
              aria-label="Select player for attribute radar"
              value={activeRadarPlayer?.id || ''}
              onChange={(e) => setRadarPlayerId(e.target.value)}
              className="w-full sm:w-auto sm:max-w-[260px] min-h-[44px] sm:min-h-[38px] px-3 py-1.5 text-xs bg-slate-950 border border-slate-700 rounded-lg text-slate-200"
            >
              {players.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.position})
                </option>
              ))}
            </select>
          </div>

          {activeRadarPlayer && (() => {
            const radarIntel = evaluateSquadPlayerCard(activeRadarPlayer, players, {
              divisionBenchmarks,
              activeTactic: lastMatchTactic,
              governance,
              transferVerdict: transferVerdictById.get(activeRadarPlayer.id) ?? null,
            });
            return (
              <div className="space-y-3">
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-center">
                  <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3 flex justify-center min-w-0">
                    <AttributeRadarChart player={activeRadarPlayer} size={265} />
                  </div>
                  <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3 flex justify-center min-w-0">
                    <PercentilePizzaChart
                      slices={radarIntel.pizzaSlices}
                      playerName={activeRadarPlayer.name}
                      subtitle={`Club DNA ${radarIntel.dnaFitPct}% · ${radarIntel.verdictLabel}`}
                      size={265}
                    />
                  </div>
                </div>
                <div className="rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="text-slate-200 min-w-0">
                    <strong className="text-emerald-300">{radarIntel.verdictLabel}:</strong>{' '}
                    {radarIntel.inlineRationale}
                  </span>
                  <button
                    type="button"
                    onClick={() => onSelectPlayer?.(activeRadarPlayer)}
                    className="min-h-[40px] sm:min-h-[32px] px-2.5 rounded-lg text-micro font-semibold text-sky-300 hover:text-sky-200 bg-sky-500/10 border border-sky-500/30 shrink-0 cursor-pointer"
                  >
                    Open Deep Profile →
                  </button>
                </div>
              </div>
            );
          })()}
        </div>
      </div>

      {/* Row 2: Interactive Multi-Preset Scatter Explorer */}
      <div className={effectiveDeckTab === 'scatter' ? 'block' : 'hidden md:block'}>
        <InteractiveScatterExplorer
          players={players}
          selectedPlayerId={activeRadarPlayer?.id || null}
          onSelectPlayer={(p) => {
            setRadarPlayerId(p.id);
            onSelectPlayer?.(p);
          }}
        />
      </div>

      {/* Row 3: Match xG Momentum & Finishing Trends + Competitive xG Pulse (R89) */}
      {matches.length >= 2 && (
        <div className={effectiveDeckTab === 'xg' ? 'space-y-4' : 'hidden md:block space-y-4'}>
          <MatchdayXgPulseRibbon matches={matches} />
          <MatchXgMomentumChart
            matches={matches}
            saveDate={saveDate}
            title="Season xG Momentum & Finishing Variance"
          />
        </div>
      )}

      {/* Row 4: 3-Tier Depth Verdicts + Primary Positional Depth + FM27 Squad Planner */}
      <div className={effectiveDeckTab === 'depth' ? 'space-y-4' : 'hidden md:block space-y-4'}>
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
