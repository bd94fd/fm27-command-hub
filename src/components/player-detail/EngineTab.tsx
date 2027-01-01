/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useId, useMemo, useState } from 'react';
import { ChevronDown, ChevronUp, Sparkles } from 'lucide-react';
import { DisclosureButton } from '../DisclosureButton';
import { KpiStrip, KpiTile } from '../KpiTile';
import { SectionHeading } from '../ui/SectionHeading';
import { StatusBadge } from '../ui/StatusBadge';
import {
  getDurabilityTone,
  getPhysicalScoreTone,
  getPhysicalTierTone,
  getStatusTextClass,
  type SemanticTone,
} from '../../design/statusTokens';
import {
  AttributeRadarChart,
  PlayerProgressionSparkline,
  RolePercentilePizzaChart,
} from '../charts/PlayerRadarAndPizzaCharts';
import { OutputPercentilePizzaChart } from '../charts/OutputPercentilePizzaChart';
import { buildPlayerProgressionSeries } from '../../utils/progressionDiff';
import { useDeferredProgressionArchive } from '../../hooks/useDeferredProgressionArchive';
import { useWorkspaceSession } from '../../context/WorkspaceSessionContext';
import { buildPlayerRoleChartProfile } from '../../utils/playerRoleChartProfile';
import type { PlayerCardAnalysis } from '../../utils/playerCardAnalysis';
import type { PlayerRecord } from '../../types/fm27';
import type { DivisionBenchmarks } from '../../types/fmSave';
import { MISSING_VALUE } from '../../utils/formatting';
import { readValidAttribute } from '../../utils/attributeValidity';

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
  const { storage: sessionStorage, sessionResetNonce } = useWorkspaceSession();
  const [showMoreVisuals, setShowMoreVisuals] = useState(false);
  const moreVisualsPanelId = useId();

  const roleProfile = useMemo(
    () =>
      buildPlayerRoleChartProfile(
        player,
        squadPlayers,
        divisionBenchmarks,
        effectiveIpRole,
        effectiveOopRole,
      ),
    [player, squadPlayers, divisionBenchmarks, effectiveIpRole, effectiveOopRole],
  );

  const progressionArchive = useDeferredProgressionArchive({
    storage: sessionStorage,
    enabled: true,
    sessionResetNonce,
  });

  const progressionSeries = useMemo(
    () => buildPlayerProgressionSeries(player.uid, progressionArchive),
    [player.uid, progressionArchive],
  );

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* Role-Personalised Verdict Banner (R136) */}
      <div className="rounded-xl border border-emerald-500/35 bg-emerald-950/20 p-3 sm:p-4 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <SectionHeading
            level={3}
            scale="card"
            className="inline-flex items-center gap-1.5 text-emerald-300"
          >
            <Sparkles aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
            <span>Role Profile · {roleProfile.roleLabel}</span>
          </SectionHeading>
          <StatusBadge tone="positive" wrap={false} className="font-mono font-semibold">
            {roleProfile.positionGroup}
          </StatusBadge>
        </div>
        <p className="text-xs sm:text-sm font-semibold text-white leading-snug">
          {roleProfile.headline}
        </p>
        {roleProfile.strengths.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {roleProfile.strengths.map((item) => (
              <span
                key={item}
                className="rounded-md border border-emerald-500/30 surface-recessed px-2 py-0.5 type-meta text-emerald-200"
              >
                {item}
              </span>
            ))}
          </div>
        )}
        {roleProfile.watchOut && (
          <p className="type-body text-amber-200 leading-snug">{roleProfile.watchOut}</p>
        )}
      </div>

      {/* Compact Physical Strip */}
      <KpiStrip columns={4}>
        <KpiTile
          label="Physical"
          badge={
            <StatusBadge
              tone={getPhysicalTierTone(analysis.physical.tier)}
              className="font-semibold"
            >
              {analysis.physical.tier}
            </StatusBadge>
          }
          value={
            analysis.physical.score !== null ? `${analysis.physical.score}/100` : MISSING_VALUE
          }
          valueClassName={getStatusTextClass(getPhysicalTierTone(analysis.physical.tier))}
          sublabel={analysis.physical.explanation}
          sublabelClassName="hidden sm:block text-slate-400"
        />
        <KpiTile
          label="Speed Index"
          value={
            analysis.physical.speedIndex !== null
              ? `${analysis.physical.speedIndex}/100`
              : MISSING_VALUE
          }
          valueClassName={getStatusTextClass(getPhysicalScoreTone(analysis.physical.speedIndex))}
          sublabel={`Pace ${readValidAttribute(a?.pace) ?? MISSING_VALUE} · Acc ${readValidAttribute(a?.acceleration) ?? MISSING_VALUE}`}
          sublabelClassName="font-mono tabular-nums text-slate-400"
        />
        <KpiTile
          label="Aerial Index"
          value={
            analysis.physical.aerialIndex !== null
              ? `${analysis.physical.aerialIndex}/100`
              : MISSING_VALUE
          }
          valueClassName={getStatusTextClass(getPhysicalScoreTone(analysis.physical.aerialIndex))}
          sublabel={`Jump ${readValidAttribute(a?.jumpingReach) ?? MISSING_VALUE}/20 · Head ${readValidAttribute(a?.heading) ?? MISSING_VALUE}/20`}
          sublabelClassName="font-mono tabular-nums text-slate-400"
        />
        <KpiTile
          label="Durability"
          badge={
            <StatusBadge
              tone={((): SemanticTone => {
                const t = analysis.physical.durability.tier;
                if (
                  t === 'Ironman' ||
                  t === 'Reliable' ||
                  t === 'Manage Load' ||
                  t === 'Fragile' ||
                  t === 'Unrated'
                ) {
                  return getDurabilityTone(t);
                }
                return 'critical';
              })()}
              className="font-semibold"
            >
              {analysis.physical.durability.tier}
            </StatusBadge>
          }
          value={
            <>
              {analysis.physical.durability.stamina ?? MISSING_VALUE}
              <span className="text-xs sm:text-sm font-normal text-slate-400"> / </span>
              {analysis.physical.durability.naturalFitness ?? MISSING_VALUE}
            </>
          }
          valueClassName="text-slate-100"
          sublabel="Stamina / Nat. Fitness"
        />
      </KpiStrip>

      {/* Role-Focused Primary Output Visual */}
      <OutputPercentilePizzaChart
        player={player}
        squadPlayers={squadPlayers}
        divisionBenchmarks={divisionBenchmarks}
        defaultBaseline="position_group"
        highlightKeys={roleProfile.keySliceKeys}
      />

      {/* Mobile Progressive Disclosure for Secondary Charts (always open on sm+ desktop) */}
      <DisclosureButton
        onClick={() => setShowMoreVisuals((prev) => !prev)}
        expanded={showMoreVisuals}
        controlsId={moreVisualsPanelId}
        alwaysMounted
        className="sm:hidden w-full min-h-[44px] rounded-xl border border-slate-700 bg-slate-900 px-4 py-2 flex items-center justify-between gap-2 text-xs font-semibold text-slate-200 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
      >
        <span>More visuals &amp; teammate radar</span>
        <span className="inline-flex items-center gap-1 type-meta font-mono text-emerald-300">
          {showMoreVisuals ? 'Hide' : 'Show'}
          {showMoreVisuals ? (
            <ChevronUp aria-hidden="true" className="h-3.5 w-3.5" />
          ) : (
            <ChevronDown aria-hidden="true" className="h-3.5 w-3.5" />
          )}
        </span>
      </DisclosureButton>

      <div
        id={moreVisualsPanelId}
        className={showMoreVisuals ? 'space-y-4' : 'hidden sm:block space-y-4'}
      >
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="rounded-xl border border-slate-800 surface-recessed p-3 sm:p-4 flex items-center justify-center min-w-0">
            <RolePercentilePizzaChart
              player={player}
              squadPlayers={squadPlayers}
              ipRoleName={effectiveIpRole}
              oopRoleName={effectiveOopRole}
              highlightedPrimaryKeys={highlightedPrimaryKeys}
            />
          </div>
          <div className="rounded-xl border border-slate-800 surface-recessed p-3 sm:p-4 flex flex-col items-center justify-center space-y-2 min-w-0">
            <div className="w-full flex flex-wrap items-center justify-between gap-2">
              <SectionHeading level={3} scale="card" className="text-slate-200">
                6-Axis Comparison Radar
              </SectionHeading>
              {compareCandidates.length > 0 && (
                <select
                  value={comparePlayerId}
                  onChange={(e) => onComparePlayerChange(e.target.value)}
                  aria-label="Compare with teammate"
                  className="w-full sm:w-auto sm:max-w-[210px] min-h-[44px] desktop-shell:min-h-[34px] rounded-lg border border-slate-700 bg-slate-900 px-3 py-1 text-xs text-slate-200"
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
        <PlayerProgressionSparkline points={progressionSeries} playerName={player.name} />
      </div>
    </div>
  );
}
