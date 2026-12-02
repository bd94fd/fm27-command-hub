/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useMemo, useState } from 'react';
import { ChevronDown, ChevronUp, Sparkles } from 'lucide-react';
import {
  AttributeRadarChart,
  PlayerProgressionSparkline,
  RolePercentilePizzaChart,
} from '../charts/PlayerRadarAndPizzaCharts';
import { OutputPercentilePizzaChart } from '../charts/OutputPercentilePizzaChart';
import { buildPlayerProgressionSeries, loadProgressionArchive } from '../../utils/progressionDiff';
import { durabilityBadgeClass } from '../../utils/playerDetailFormat';
import { buildPlayerRoleChartProfile } from '../../utils/playerRoleChartProfile';
import type { PlayerCardAnalysis } from '../../utils/playerCardAnalysis';
import type { PlayerRecord } from '../../types/fm27';
import type { DivisionBenchmarks } from '../../types/fmSave';

export interface EngineTabProps {
  player: PlayerRecord;
  analysis: PlayerCardAnalysis;
  squadPlayers: PlayerRecord[];
  divisionBenchmarks?: DivisionBenchmarks | null;
  effectiveIpRole: string;
  effectiveOopRole: string;
  highlightedPrimaryKeys: Set<string>;
  compareCandidates: PlayerRecord[];
  comparePlayerId: string;
  onComparePlayerChange: (playerId: string) => void;
  resolvedComparePlayer: PlayerRecord | null;
}

export function EngineTab({
  player,
  analysis,
  squadPlayers,
  divisionBenchmarks = null,
  effectiveIpRole,
  effectiveOopRole,
  highlightedPrimaryKeys,
  compareCandidates,
  comparePlayerId,
  onComparePlayerChange,
  resolvedComparePlayer,
}: EngineTabProps) {
  const a = player.attributes;
  const [showMoreVisuals, setShowMoreVisuals] = useState(false);

  const roleProfile = useMemo(
    () =>
      buildPlayerRoleChartProfile(
        player,
        squadPlayers,
        divisionBenchmarks,
        effectiveIpRole,
        effectiveOopRole
      ),
    [player, squadPlayers, divisionBenchmarks, effectiveIpRole, effectiveOopRole]
  );

  return (
    <div className="space-y-3.5 sm:space-y-5">
      {/* Role-Personalised Verdict Banner (R136) */}
      <div className="rounded-xl border border-emerald-500/35 bg-emerald-950/20 p-3 sm:p-4 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex items-center gap-1.5 text-2xs font-mono font-bold uppercase tracking-wider text-emerald-300">
            <Sparkles aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
            <span>Role Profile · {roleProfile.roleLabel}</span>
          </div>
          <span className="rounded-md border border-emerald-500/35 bg-emerald-500/15 px-1.5 py-0.5 text-2xs font-mono font-semibold text-emerald-200">
            {roleProfile.positionGroup}
          </span>
        </div>
        <p className="text-xs sm:text-sm font-semibold text-white leading-snug">
          {roleProfile.headline}
        </p>
        {roleProfile.strengths.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {roleProfile.strengths.map((item) => (
              <span
                key={item}
                className="rounded-md border border-emerald-500/30 bg-slate-950/60 px-2 py-0.5 text-micro text-emerald-200"
              >
                {item}
              </span>
            ))}
          </div>
        )}
        {roleProfile.watchOut && (
          <p className="text-micro text-amber-200/90 leading-snug">
            {roleProfile.watchOut}
          </p>
        )}
      </div>

      {/* Compact Physical Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 sm:gap-3">
        <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-2.5 sm:p-4 space-y-1 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-1">
            <span className="text-2xs uppercase tracking-wider text-slate-400">Physical</span>
            <span className="rounded-md bg-emerald-500/15 border border-emerald-500/30 px-1.5 py-0.5 text-3xs sm:text-2xs font-semibold text-emerald-300">
              {analysis.physical.tier}
            </span>
          </div>
          <div className="text-lg sm:text-2xl font-bold text-emerald-400 font-mono tabular-nums">
            {analysis.physical.score}/100
          </div>
          <div className="hidden sm:block text-micro text-slate-400 leading-snug">
            {analysis.physical.explanation}
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-2.5 sm:p-4 space-y-1 min-w-0">
          <div className="text-2xs uppercase tracking-wider text-slate-400">Sprint Speed</div>
          <div className="text-lg sm:text-2xl font-bold text-sky-300 font-mono tabular-nums">
            {analysis.physical.topSpeedKmh}{' '}
            <span className="text-xs sm:text-sm font-normal">km/h</span>
          </div>
          <div className="text-2xs text-slate-400 font-mono truncate">
            Pace {a.pace} · Acc {a.acceleration}
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-2.5 sm:p-4 space-y-1 min-w-0">
          <div className="text-2xs uppercase tracking-wider text-slate-400">Aerial Reach</div>
          <div className="text-lg sm:text-2xl font-bold text-amber-300 font-mono tabular-nums">
            +{analysis.physical.jumpHeightMeters} m
          </div>
          <div className="text-2xs text-slate-400 font-mono truncate">
            Jump {a.jumpingReach}/20 · Head {a.heading ?? '—'}/20
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-2.5 sm:p-4 space-y-1 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-1">
            <span className="text-2xs uppercase tracking-wider text-slate-400">Durability</span>
            <span
              className={`rounded-md border px-1.5 py-0.5 text-3xs sm:text-2xs font-semibold ${durabilityBadgeClass(
                analysis.physical.durability.tier
              )}`}
            >
              {analysis.physical.durability.tier}
            </span>
          </div>
          <div className="text-lg sm:text-2xl font-bold text-slate-100 font-mono tabular-nums">
            {analysis.physical.durability.stamina}
            <span className="text-xs sm:text-sm font-normal text-slate-400"> / </span>
            {analysis.physical.durability.naturalFitness ?? '—'}
          </div>
          <div className="text-2xs text-slate-400 truncate">Stamina / Nat. Fitness</div>
        </div>
      </div>

      {/* Role-Focused Primary Output Visual */}
      <OutputPercentilePizzaChart
        player={player}
        squadPlayers={squadPlayers}
        divisionBenchmarks={divisionBenchmarks}
        defaultBaseline="position_group"
        highlightKeys={roleProfile.keySliceKeys}
      />

      {/* Mobile Progressive Disclosure for Secondary Charts (always open on sm+ desktop) */}
      <button
        type="button"
        onClick={() => setShowMoreVisuals((prev) => !prev)}
        aria-expanded={showMoreVisuals}
        className="sm:hidden w-full min-h-[42px] rounded-xl border border-slate-700 bg-slate-900 px-3.5 py-2 flex items-center justify-between gap-2 text-xs font-semibold text-slate-200 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
      >
        <span>More visuals &amp; teammate radar</span>
        <span className="inline-flex items-center gap-1 text-micro font-mono text-emerald-300">
          {showMoreVisuals ? 'Hide' : 'Show'}
          {showMoreVisuals ? (
            <ChevronUp aria-hidden="true" className="h-3.5 w-3.5" />
          ) : (
            <ChevronDown aria-hidden="true" className="h-3.5 w-3.5" />
          )}
        </span>
      </button>

      <div className={showMoreVisuals ? 'space-y-4' : 'hidden sm:block space-y-4'}>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3 sm:p-4 flex items-center justify-center min-w-0">
            <RolePercentilePizzaChart
              player={player}
              squadPlayers={squadPlayers}
              ipRoleName={effectiveIpRole}
              oopRoleName={effectiveOopRole}
              highlightedPrimaryKeys={highlightedPrimaryKeys}
            />
          </div>
          <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3 sm:p-4 flex flex-col items-center justify-center space-y-2 min-w-0">
            <div className="w-full flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-bold text-slate-200">6-Axis Comparison Radar</div>
              {compareCandidates.length > 0 && (
                <select
                  value={comparePlayerId}
                  onChange={(e) => onComparePlayerChange(e.target.value)}
                  aria-label="Compare with teammate"
                  className="w-full sm:w-auto sm:max-w-[210px] min-h-[44px] sm:min-h-[34px] rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-micro text-slate-200"
                >
                  {analysis.squadDepth?.bestTeammate && (
                    <option value="__AUTO__">
                      vs {analysis.squadDepth.bestTeammate.name} (Best{' '}
                      {analysis.squadDepth.positionLabel.split(' ')[0]})
                    </option>
                  )}
                  <option value="__NONE__">No comparison</option>
                  {compareCandidates.map((c) => (
                    <option key={c.id} value={c.id}>
                      vs {c.name} ({c.position})
                    </option>
                  ))}
                </select>
              )}
            </div>
            <AttributeRadarChart player={player} comparePlayer={resolvedComparePlayer} />
          </div>
        </div>
        <PlayerProgressionSparkline
          points={buildPlayerProgressionSeries(player.uid, loadProgressionArchive())}
          playerName={player.name}
        />
      </div>
    </div>
  );
}
