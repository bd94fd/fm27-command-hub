/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { AlertTriangle, CheckCircle2, TrendingUp } from 'lucide-react';
import { PercentilePizzaChart } from '../charts/PlayerRadarAndPizzaCharts';
import { PlayerOverviewKpiStrip } from '../PlayerModalMobileStrip';
import { MetricInfoPopover } from '../MetricInfoPopover';
import { attrColorClass, durabilityBadgeClass } from '../../utils/playerDetailFormat';
import { formatAge } from '../../utils/displayValue';
import { formatDisplayDate } from '../../utils/dateFormat';
import { MISSING_VALUE, formatStarRating } from '../../utils/formatting';
import { formatPlayerTrainingPlanBadge } from '../../utils/playerBadgeFormatters';
import { StatusBadge } from '../ui/StatusBadge';
import {
  getClubDnaFitTone,
  getDurabilityTone,
  getShortlistTierTone,
  type SemanticTone,
} from '../../design/statusTokens';
import { SectionHeading } from '../ui/SectionHeading';
import type { PlayerCardAnalysis, RankedRoleFit } from '../../utils/playerCardAnalysis';
import type {
  CardIntelligenceSummary,
  PromiseAlignmentTone,
} from '../../utils/cardIntelligenceEngine';
import type { ShortlistTargetAdvice } from '../../utils/shortlistAdviceEngine';
import type { PlayerRecord } from '../../types/fm27';
import type { RecruitmentTarget } from '../../types/fmSave';

export interface OverviewTabProps {
  player: PlayerRecord;
  analysis: PlayerCardAnalysis;
  cardIntel: CardIntelligenceSummary | null;
  shortlistUpgrades: ShortlistTargetAdvice[];
  isFastSync?: boolean;
  onOpenShortlistTarget?: (target: RecruitmentTarget) => void;
  onClose: () => void;
}

const PROMISE_ALIGNMENT_TONE_CLASS: Record<PromiseAlignmentTone, string> = {
  critical: 'text-rose-300',
  warning: 'text-amber-300',
  positive: 'text-emerald-300',
  info: 'text-sky-300',
  neutral: 'text-slate-400',
};

const FAST_SYNC_UNVERIFIED_PROMISE_LABEL =
  'Season minutes skipped by Fast Sync. Run Full Sync to verify promises';
const NO_ACTIVE_PROMISE_LABEL = 'No active playing-time promise tracked';

function resolvePromiseAlignmentDisplay(
  cardIntel: CardIntelligenceSummary,
  isFastSync: boolean,
): { label: string; className: string } {
  if (cardIntel.promiseAlignment) {
    return {
      label: cardIntel.promiseAlignment.label,
      className: PROMISE_ALIGNMENT_TONE_CLASS[cardIntel.promiseAlignment.tone],
    };
  }
  if (isFastSync) {
    return {
      label: FAST_SYNC_UNVERIFIED_PROMISE_LABEL,
      className: PROMISE_ALIGNMENT_TONE_CLASS.neutral,
    };
  }
  if (cardIntel.promiseTag) {
    const tone: PromiseAlignmentTone = cardIntel.promiseTag.startsWith('Promise Risk')
      ? 'critical'
      : cardIntel.promiseTag === 'Promise Met'
        ? 'positive'
        : 'warning';
    return {
      label: cardIntel.promiseTag,
      className: PROMISE_ALIGNMENT_TONE_CLASS[tone],
    };
  }
  return {
    label: NO_ACTIVE_PROMISE_LABEL,
    className: PROMISE_ALIGNMENT_TONE_CLASS.neutral,
  };
}

const RoleFitExplainability = ({ fit }: { fit: RankedRoleFit }) => (
  <div className="space-y-2 rounded-lg surface-elevated p-3">
    <div className="type-label text-slate-400">Why this score</div>
    {fit.hasCustomWeights && (
      <div>
        <StatusBadge tone="warning" size="xs" title="Scored with custom role weights">
          Custom weights
        </StatusBadge>
      </div>
    )}
    <div className="grid grid-cols-1 gap-y-1">
      {fit.attributeWeights.map((attr) => {
        const labelText = `${attr.label}${attr.missing ? ' (missing)' : ''}`;
        return (
          <div key={attr.key} className="flex items-center justify-between gap-2 type-meta min-w-0">
            <span className="text-slate-300 truncate" title={labelText}>
              {labelText}
            </span>
            <span className="font-mono text-slate-400 shrink-0 tabular-nums">
              {attr.value !== null ? `${attr.value}/20` : MISSING_VALUE} · ×{attr.weight} ·{' '}
              {attr.weightSharePct}%
            </span>
          </div>
        );
      })}
    </div>
    <div className="flex flex-wrap gap-1">
      {fit.keyThresholds.map((threshold) => (
        <StatusBadge
          key={threshold.key}
          tone={threshold.met ? 'positive' : 'warning'}
          size="xs"
          className="font-mono tabular-nums"
        >
          {threshold.label} {threshold.value}/20{' '}
          {threshold.met ? '✓' : `✗ < ${threshold.threshold}`}
        </StatusBadge>
      ))}
    </div>
    {fit.nearestAlternative && (
      <div className="type-meta text-slate-400">
        Nearest alternative:{' '}
        <span className="text-slate-200">{fit.nearestAlternative.roleName}</span> (
        {fit.nearestAlternative.fitPct}% · {fit.nearestAlternative.tier})
      </div>
    )}
  </div>
);

export function OverviewTab({
  player,
  analysis,
  cardIntel,
  shortlistUpgrades,
  isFastSync = false,
  onOpenShortlistTarget,
  onClose,
}: OverviewTabProps) {
  const promiseAlignmentDisplay = cardIntel
    ? resolvePromiseAlignmentDisplay(cardIntel, isFastSync)
    : null;
  return (
    <div className="space-y-4">
      {/* Instant 4-Tile Snapshot Bar */}
      <PlayerOverviewKpiStrip
        player={player}
        analysis={analysis}
        cardIntel={cardIntel}
        durabilityBadgeClass={durabilityBadgeClass(analysis.physical.durability.tier)}
      />

      {/* Scouting Verdict */}
      <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-4 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <SectionHeading level={3} scale="card" className="text-emerald-300">
            Scouting Verdict
          </SectionHeading>
          {analysis.squadDepth && (
            <StatusBadge tone="neutral" wrap>
              {analysis.squadDepth.summary}
            </StatusBadge>
          )}
        </div>
        <p className="text-sm text-slate-200 leading-relaxed">{analysis.scoutingVerdict}</p>
        <p className="type-body text-slate-400">
          Stars ({formatStarRating(player.ability)} / {formatStarRating(player.potential)}) are
          measured relative to your current squad.
        </p>
      </div>

      {/* Role in Squad: Now vs 1–3 Year Future Outlook */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
        <div className="rounded-xl surface-recessed p-4 space-y-1">
          <div className="type-label text-emerald-400">Role in Squad · Right Now</div>
          <p className="text-slate-200 leading-relaxed">
            {analysis.squadDepth ? `${analysis.squadDepth.summary}. ` : ''}
            Best deployed as{' '}
            <strong className="text-emerald-300">
              {analysis.bestIpRole?.role.name || player.ipRole || 'Standard'}
            </strong>{' '}
            (IP) /{' '}
            <strong className="text-sky-300">
              {analysis.bestOopRole?.role.name || player.oopRole || 'Standard'}
            </strong>{' '}
            (OOP) · {analysis.physical.durability.tier} durability (
            {analysis.physical.durability.stamina !== null
              ? `${analysis.physical.durability.stamina}/20 Stamina`
              : 'Stamina unrated'}
            ).
          </p>
        </div>
        <div className="rounded-xl surface-recessed p-4 space-y-1">
          <div className="type-label text-sky-400">
            1–3 Year Squad Outlook · {analysis.development.stage}
          </div>
          <p className="text-slate-200 leading-relaxed">
            {analysis.development.headline} — {analysis.development.note}
            {analysis.contractStanding.monthsRemaining !== null &&
            analysis.contractStanding.monthsRemaining <= 12
              ? ` Contract expires in ${analysis.contractStanding.monthsRemaining}m (${formatDisplayDate(player.expires)}).`
              : ''}
          </p>
        </div>
      </div>

      {/* Inline In-Game Shortlist Upgrade / Replacement Callout */}
      {shortlistUpgrades.length > 0 && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-950/20 p-4 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <SectionHeading level={3} scale="card" className="text-amber-200">
              ★ In-Game Shortlist Upgrade / Replacement Ready ({shortlistUpgrades.length})
            </SectionHeading>
            <span className="type-meta font-mono text-emerald-300">
              Passes Strict Club Budget Gate
            </span>
          </div>
          <div className="divide-y divide-slate-800/80">
            {shortlistUpgrades.slice(0, 2).map((up) => (
              <div
                key={up.target.uid}
                className="py-3 first:pt-0 last:pb-0 flex flex-wrap items-center justify-between gap-2 text-xs"
              >
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="heading-card text-white">
                    {up.target.name}{' '}
                    <span className="font-mono type-meta text-emerald-300">
                      ({up.target.primaryPosition}, Age {formatAge(up.target.age)})
                    </span>{' '}
                    <StatusBadge tone={getShortlistTierTone(up.badgeTone)}>
                      {up.tierLabel}
                    </StatusBadge>
                  </div>
                  <p className="type-body text-slate-300 leading-snug">{up.whyUpgradeOrHold}</p>
                </div>
                {onOpenShortlistTarget && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenShortlistTarget(up.target);
                    }}
                    className="min-h-[44px] desktop-shell:min-h-[36px] shrink-0 rounded-lg border border-emerald-500/40 bg-emerald-500/15 hover:bg-emerald-500/25 px-3 py-1.5 type-meta font-semibold text-emerald-200 transition cursor-pointer"
                  >
                    Open Profile →
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* FM27 Intelligence Profile: 8-Spoke Percentile Pizza + Active Tactic & Promise Audit */}
      {cardIntel && (
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-center rounded-xl surface-recessed p-4">
          <div className="md:col-span-6 flex justify-center">
            <PercentilePizzaChart
              slices={cardIntel.pizzaSlices}
              playerName={player.name}
              subtitle={`Club DNA ${cardIntel.dnaFitPct !== null ? `${cardIntel.dnaFitPct}%` : '--'} · ${cardIntel.valueTag}`}
              size={238}
            />
          </div>
          <div className="md:col-span-6 space-y-3 text-xs">
            <div>
              <div className="type-label text-slate-400">Card Intelligence Verdict</div>
              <div className="text-sm sm:text-base font-bold text-white mt-0.5 leading-snug">
                {cardIntel.verdictLabel}
              </div>
              <p className="text-slate-300 mt-1 leading-relaxed">{cardIntel.inlineRationale}</p>
            </div>
            <div className="border-t border-slate-800/80 pt-3 space-y-1">
              <SectionHeading level={4} scale="card" className="text-sky-400">
                Active Tactic &amp; Promise Alignment
              </SectionHeading>
              <p className="type-body text-slate-200">{cardIntel.tacticalFitNote}</p>
              {promiseAlignmentDisplay && (
                <p className={`type-body ${promiseAlignmentDisplay.className}`}>
                  {promiseAlignmentDisplay.label}
                </p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Strengths & Watchpoints */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div className="rounded-xl surface-recessed p-4 space-y-3">
          <SectionHeading
            level={3}
            scale="card"
            className="flex items-center gap-1.5 text-emerald-300"
          >
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Top Strengths</span>
          </SectionHeading>
          {analysis.strengths.length > 0 ? (
            <div className="space-y-2">
              {analysis.strengths.map((s) => (
                <div key={s.attrKey} className="space-y-0.5">
                  <div className="flex items-center justify-between text-sm">
                    <span className="font-semibold text-slate-100">{s.label}</span>
                    <span className={`font-mono ${attrColorClass(s.value)}`}>{s.value}/20</span>
                  </div>
                  <p className="type-body text-slate-400">{s.summary}</p>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-xs text-slate-500 italic">
              No standout 12+ attributes recorded for this position yet.
            </p>
          )}
        </div>

        <div className="rounded-xl surface-recessed p-4 space-y-3">
          <SectionHeading
            level={3}
            scale="card"
            className="flex items-center gap-1.5 text-amber-300"
          >
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Key Watchpoints</span>
          </SectionHeading>
          {analysis.watchpoints.length > 0 ? (
            <div className="space-y-2">
              {analysis.watchpoints.map((w) => (
                <div key={w.attrKey} className="space-y-0.5">
                  <div className="flex items-center justify-between text-sm">
                    <span className="font-semibold text-slate-100">{w.label}</span>
                    <span className="font-mono text-rose-300 font-semibold">{w.value}/20</span>
                  </div>
                  <p className="type-body text-slate-400">{w.summary}</p>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-xs text-emerald-300">
              No major attribute weaknesses (all key positional traits are 10+).
            </p>
          )}
        </div>
      </div>

      {/* Recommended Dual-Phase Setup */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {analysis.bestIpRole && (
          <div className="rounded-xl surface-recessed p-4 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="type-label text-emerald-400 min-w-0">
                Best In-Possession (IP) Role
              </span>
              <StatusBadge
                tone={
                  analysis.bestIpRole.tier === 'Natural Fit'
                    ? 'positive'
                    : analysis.bestIpRole.tier === 'Solid'
                      ? 'info'
                      : 'warning'
                }
                size="sm"
              >
                {analysis.bestIpRole.fitPct}% · {analysis.bestIpRole.tier}
              </StatusBadge>
            </div>
            <div className="text-sm font-bold text-white">{analysis.bestIpRole.role.name}</div>
            <RoleFitExplainability fit={analysis.bestIpRole} />
            {analysis.bestIpRole.topSupporting.length > 0 && (
              <div className="type-meta text-slate-400">
                Driven by:{' '}
                <span className="text-slate-200">
                  {analysis.bestIpRole.topSupporting
                    .map((x) => `${x.label} ${x.value}`)
                    .join(' · ')}
                </span>
              </div>
            )}
          </div>
        )}

        {analysis.bestOopRole && (
          <div className="rounded-xl surface-recessed p-4 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="type-label text-sky-400 min-w-0">
                Best Out-of-Possession (OOP) Role
              </span>
              <StatusBadge
                tone={
                  analysis.bestOopRole.tier === 'Natural Fit'
                    ? 'positive'
                    : analysis.bestOopRole.tier === 'Solid'
                      ? 'info'
                      : 'warning'
                }
                size="sm"
              >
                {analysis.bestOopRole.fitPct}% · {analysis.bestOopRole.tier}
              </StatusBadge>
            </div>
            <div className="text-sm font-bold text-white">{analysis.bestOopRole.role.name}</div>
            <RoleFitExplainability fit={analysis.bestOopRole} />
            {analysis.bestOopRole.topSupporting.length > 0 && (
              <div className="type-meta text-slate-400">
                Driven by:{' '}
                <span className="text-slate-200">
                  {analysis.bestOopRole.topSupporting
                    .map((x) => `${x.label} ${x.value}`)
                    .join(' · ')}
                </span>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Actionable Manager Advice: Durability, Development & Club DNA */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <div className="rounded-xl surface-recessed p-4 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1 type-label text-slate-400 min-w-0">
              <span>Durability &amp; Workload</span>
              <MetricInfoPopover metricId="durability" />
            </span>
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
              size="sm"
            >
              {analysis.physical.durability.tier}
            </StatusBadge>
          </div>
          <div className="heading-card text-white">{analysis.physical.durability.headline}</div>
          <p className="type-body text-slate-400 leading-relaxed">
            {analysis.physical.durability.advice}
          </p>
        </div>

        <div className="rounded-xl surface-recessed p-4 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="type-label text-slate-400 min-w-0">Development &amp; Training</span>
            <StatusBadge tone="info" icon={<TrendingUp className="h-3 w-3" />}>
              {analysis.development.stage}
            </StatusBadge>
          </div>
          <div className="heading-card text-white">{analysis.development.headline}</div>
          <div className="type-meta text-slate-300">
            Focus:{' '}
            <span className="text-emerald-300">
              {analysis.development.audit.recommendedFocus.length > 0
                ? analysis.development.audit.recommendedFocus
                    .map((item) => `${item.label} (${item.value})`)
                    .join(', ')
                : analysis.development.trainingFocus.join(', ')}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {(() => {
              const livePlan =
                analysis.development.audit.intensity.livePlanLabel ??
                formatPlayerTrainingPlanBadge(player);
              return livePlan ? (
                <StatusBadge tone="positive" size="xs" wrap className="font-medium">
                  Live Plan: {livePlan}
                </StatusBadge>
              ) : null;
            })()}
            {analysis.development.audit.intensity.isMismatch && (
              <MetricInfoPopover
                title={analysis.development.audit.intensity.statusLabel}
                description={
                  analysis.development.audit.intensity.reasons.length <= 1
                    ? (analysis.development.audit.intensity.reasons[0] ??
                      analysis.development.audit.intensity.statusLabel)
                    : undefined
                }
                items={
                  analysis.development.audit.intensity.reasons.length > 1
                    ? analysis.development.audit.intensity.reasons.map((reason) => ({
                        label: reason,
                      }))
                    : undefined
                }
                ariaLabel={`Explain intensity mismatch: ${analysis.development.audit.intensity.statusLabel}`}
                triggerTone={
                  analysis.development.audit.intensity.severity === 'critical'
                    ? 'critical'
                    : 'warning'
                }
                triggerClassName="type-meta"
                triggerContent={
                  <>
                    <AlertTriangle aria-hidden="true" className="h-3 w-3 shrink-0" />
                    <span>{analysis.development.audit.intensity.statusLabel}</span>
                  </>
                }
              />
            )}
          </div>
          {analysis.development.audit.hasTraitActions && (
            <div className="flex flex-wrap gap-1.5">
              {analysis.development.audit.traitsToLearn.map((rec) => (
                <MetricInfoPopover
                  key={`overview-learn-${rec.trait}`}
                  title={`Learn: ${rec.trait}`}
                  description={rec.reason}
                  ariaLabel={`Explain learn trait ${rec.trait}`}
                  triggerTone="positive"
                  triggerContent={`+ ${rec.trait}`}
                />
              ))}
              {analysis.development.audit.traitsToUnlearn.map((rec) => (
                <MetricInfoPopover
                  key={`overview-unlearn-${rec.trait}`}
                  title={`Unlearn: ${rec.trait}`}
                  description={rec.reason}
                  ariaLabel={`Explain unlearn trait ${rec.trait}`}
                  triggerTone="critical"
                  triggerContent={`- ${rec.trait}`}
                />
              ))}
            </div>
          )}
          <p className="type-body text-slate-400 leading-relaxed">{analysis.development.note}</p>
        </div>

        <div className="surface-recessed rounded-xl p-4 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1 type-label text-slate-400 min-w-0">
              <span>Club DNA Fit</span>
              <MetricInfoPopover metricId="club_dna_fit" />
            </span>
            <StatusBadge
              tone={getClubDnaFitTone(analysis.clubDna.overallDnaScore)}
              className="font-mono font-bold"
            >
              {analysis.clubDna.overallDnaScore !== null
                ? `${analysis.clubDna.overallDnaScore}/100`
                : 'Unrated'}
            </StatusBadge>
          </div>
          <div className="text-xs font-semibold text-white">
            {analysis.clubDna.bestArchetypeLabel}
          </div>
          <div className="grid grid-cols-2 gap-1.5 type-meta">
            <div className="flex justify-between rounded-md bg-slate-900/70 px-2 py-1">
              <span className="text-slate-400">Physical</span>
              <span className="font-mono text-slate-200">
                {analysis.clubDna.pillarScores.physicalIntensity ?? '--'}
              </span>
            </div>
            <div className="flex justify-between rounded-md bg-slate-900/70 px-2 py-1">
              <span className="text-slate-400">Technical</span>
              <span className="font-mono text-slate-200">
                {analysis.clubDna.pillarScores.technicalSecurity ?? '--'}
              </span>
            </div>
            <div className="flex justify-between rounded-md bg-slate-900/70 px-2 py-1">
              <span className="text-slate-400">Tactical</span>
              <span className="font-mono text-slate-200">
                {analysis.clubDna.pillarScores.tacticalDiscipline ?? '--'}
              </span>
            </div>
            <div className="flex justify-between rounded-md bg-slate-900/70 px-2 py-1">
              <span className="text-slate-400">Aerial</span>
              <span className="font-mono text-slate-200">
                {analysis.clubDna.pillarScores.aerialDominance ?? '--'}
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
