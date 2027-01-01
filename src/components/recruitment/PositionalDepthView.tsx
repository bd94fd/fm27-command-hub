import React from 'react';
import { AlertTriangle, CheckCircle2, Sparkles } from 'lucide-react';
import type { PlayerRecord } from '../../types/fm27';
import type { RecruitmentTarget } from '../../types/fmSave';
import type { ShortlistTargetAdvice } from '../../utils/shortlistAdviceEngine';
import type { PositionBucketCode } from '../../utils/transferAudit';
import { formatAge } from '../../utils/displayValue';
import { formatWeeklyWage } from '../../utils/formatting';
import type { PositionalNeed, SquadAudit } from './recruitmentTypes';
import { useCurrency } from '../../context/CurrencyContext';
import {
  getPositionalDepthCountTone,
  getPositionalDepthTone,
  STATUS_PILL_CAPS,
  STATUS_PRIORITY,
  type PrioritizedStatusPill,
} from '../../design/statusTokens';
import { StatusPillOverflow } from '../StatusPillOverflow';
import { SectionHeading } from '../ui/SectionHeading';
import { StatusBadge } from '../ui/StatusBadge';
import { captureEvent, type PositionalDepthNeedStatusValue } from '../../utils/telemetry';

interface PositionalDepthViewProps {
  audit: SquadAudit;
  thinPositions: PositionalNeed[];
  promoteInternalPositions: PositionalNeed[];
  successionGapPositions: PositionalNeed[];
  overstockedPositions: PositionalNeed[];
  shortlistByBucketCode?: Record<PositionBucketCode, ShortlistTargetAdvice[]>;
  onSelectPlayer: (player: PlayerRecord) => void;
  onOpenShortlistTarget?: (target: RecruitmentTarget) => void;
}

export const PositionalDepthView: React.FC<PositionalDepthViewProps> = ({
  audit,
  thinPositions,
  promoteInternalPositions,
  successionGapPositions,
  overstockedPositions,
  shortlistByBucketCode,
  onSelectPlayer,
  onOpenShortlistTarget,
}) => {
  const { currencySymbol } = useCurrency();
  return (
    <div className="space-y-3">
      {/* Squad Depth Audit Summary Bar */}
      <div className="rounded-xl border border-slate-800 bg-slate-900/70 px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-2 text-slate-300">
          <span className="font-semibold text-white">Squad-Relative Primary Depth</span>
          <span className="text-slate-500">·</span>
          <span>
            First-Team Ready U21s (≥{' '}
            <strong className="font-mono text-emerald-300">
              {audit.tierBenchmarks.firstTeamRotationFloor.toFixed(1)}★
            </strong>
            , Starter ≥{' '}
            <strong className="font-mono text-emerald-300">
              {audit.tierBenchmarks.firstTeamStarterFloor.toFixed(1)}★
            </strong>
            ) are separated from raw Academy prospects so 3.5★ ready players are never mixed with
            1.0★ teenagers.
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 font-mono tabular-nums">
          <StatusBadge tone={getPositionalDepthCountTone('Need Signing', thinPositions.length)}>
            Need Signing: {thinPositions.length}
          </StatusBadge>
          <StatusBadge
            tone={getPositionalDepthCountTone('Promote Internal', promoteInternalPositions.length)}
          >
            Promote Internal: {promoteInternalPositions.length}
          </StatusBadge>
          <StatusBadge
            tone={getPositionalDepthCountTone('Succession Gap', successionGapPositions.length)}
          >
            Succession: {successionGapPositions.length}
          </StatusBadge>
          <StatusBadge
            tone={getPositionalDepthCountTone('Overstocked', overstockedPositions.length)}
          >
            Overstocked: {overstockedPositions.length}
          </StatusBadge>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
        {audit.positionalNeeds.map((b) => {
          const isThin = b.status === 'Need Signing';
          const isPromoteInternal = b.status === 'Promote Internal';
          const isOver = b.status === 'Overstocked';
          const isSuccessionGap = b.hasSuccessionGap;
          const needStatus: PositionalDepthNeedStatusValue = isThin
            ? 'need_signing'
            : isPromoteInternal
              ? 'promote_internal'
              : isSuccessionGap
                ? 'succession_gap'
                : isOver
                  ? 'overstocked'
                  : 'covered';
          const readyYouthCount = b.firstTeamReadyYouthPlayers.length;
          return (
            <div
              key={b.code}
              className={`rounded-2xl border p-4 space-y-3 flex flex-col ${
                isThin
                  ? 'border-rose-500/40 bg-rose-950/20'
                  : isPromoteInternal
                    ? 'border-emerald-500/45 bg-emerald-950/15'
                    : isSuccessionGap
                      ? 'border-sky-500/45 bg-sky-950/20'
                      : isOver
                        ? 'border-amber-500/40 bg-amber-950/15'
                        : 'border-slate-800 bg-slate-900/70'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <SectionHeading level={3} scale="card" className="text-white">
                  {b.label}
                </SectionHeading>
                <StatusPillOverflow
                  pills={(() => {
                    const countLabel = `${b.currentCount} Senior${
                      readyYouthCount > 0 ? ` + ${readyYouthCount} Ready` : ''
                    } (Ideal ${b.idealMin}–${b.idealMax})`;
                    const headerPills: PrioritizedStatusPill[] = [
                      {
                        id: `${b.code}-depth-count`,
                        label: countLabel,
                        ariaLabel: countLabel,
                        tone: isThin
                          ? getPositionalDepthTone('Need Signing')
                          : isPromoteInternal
                            ? getPositionalDepthTone('Promote Internal')
                            : isOver
                              ? getPositionalDepthTone('Overstocked')
                              : getPositionalDepthTone('Covered'),
                        priority: isThin
                          ? STATUS_PRIORITY.availabilityCritical
                          : isOver
                            ? STATUS_PRIORITY.availabilityWarning
                            : STATUS_PRIORITY.verdictOrFit,
                      },
                    ];
                    if (isPromoteInternal) {
                      headerPills.push({
                        id: `${b.code}-promote-internal`,
                        label: 'Promote Internal',
                        ariaLabel: 'Promote Internal',
                        tone: getPositionalDepthTone('Promote Internal'),
                        priority: STATUS_PRIORITY.verdictOrFit + 1,
                      });
                    }
                    if (isSuccessionGap) {
                      headerPills.push({
                        id: `${b.code}-succession-gap`,
                        label: 'Succession Gap',
                        ariaLabel: 'Succession Gap',
                        tone: getPositionalDepthTone('Succession Gap'),
                        priority: STATUS_PRIORITY.availabilityInfo,
                      });
                    }
                    return headerPills;
                  })()}
                  maxVisible={STATUS_PILL_CAPS.card}
                  size="xs"
                  className="font-mono tabular-nums"
                  popoverAriaLabel={`${b.label} depth status`}
                />
              </div>

              {isSuccessionGap && (
                <div className="rounded-lg border border-sky-500/35 bg-sky-950/35 p-3 type-meta text-sky-200 leading-snug">
                  All senior primary options are <strong>28+</strong> with{' '}
                  <strong>no U23 cover</strong> — scout a U23 successor.
                </div>
              )}

              {isPromoteInternal && (
                <div className="rounded-lg border border-emerald-500/35 bg-emerald-950/30 p-3 type-meta text-emerald-100 space-y-1">
                  <div className="font-bold flex items-center gap-1 text-emerald-300">
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                    <span>
                      No External Signing Needed — Promote {readyYouthCount} First-Team Ready U21
                      Option{readyYouthCount === 1 ? '' : 's'}
                    </span>
                  </div>
                  <div className="type-meta text-slate-300 leading-snug">
                    {b.firstTeamReadyYouthPlayers
                      .map((p) => `${p.name} (Age ${formatAge(p.age)}, ${p.ability.toFixed(1)}★)`)
                      .join(', ')}{' '}
                    already meet your {audit.tierBenchmarks.firstTeamRotationFloor.toFixed(1)}★
                    First-Team standard.
                  </div>
                </div>
              )}

              {isThin && (
                <div className="rounded-lg border border-rose-500/30 bg-rose-950/40 p-3 type-meta text-rose-200 space-y-1">
                  <div className="font-bold flex items-center gap-1 text-rose-300">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                    <span>
                      First-Team Primary Gap ({b.effectiveReadyCount}/{b.idealMin} ready
                      {b.secondaryCoverPlayers.length > 0
                        ? `, ${b.secondaryCoverPlayers.length} versatile cover`
                        : ''}
                      )
                    </span>
                  </div>
                  <div className="type-meta text-slate-300 leading-snug">{b.scoutProfile}</div>
                </div>
              )}

              {isOver && (
                <div className="type-meta text-amber-300 leading-snug">
                  Senior primary depth is overstocked ({b.currentCount} vs ideal {b.idealMin}–
                  {b.idealMax}) — review paid backups before adding wages.
                </div>
              )}

              {/* Contextual In-Game Shortlist Matches for Gaps & Succession */}
              {(isThin || isSuccessionGap) &&
                shortlistByBucketCode &&
                (() => {
                  const bucketMatches = (shortlistByBucketCode[b.code] || []).filter(
                    (m) => m.isActionable || m.tier === 'monitor_budget_blocked',
                  );
                  const actionableMatches = bucketMatches.filter((m) => m.isActionable);
                  return (
                    <div className="rounded-lg border border-sky-500/30 bg-sky-950/20 p-3 space-y-1.5 type-meta">
                      <div className="flex items-center justify-between gap-1.5 font-bold text-sky-200">
                        <span className="inline-flex items-center gap-1">
                          <Sparkles className="h-3.5 w-3.5 text-sky-300 shrink-0" />
                          On Your In-Game Shortlist ({actionableMatches.length} Budget-Ready)
                        </span>
                      </div>
                      {bucketMatches.length === 0 ? (
                        <p className="text-slate-400 leading-snug">
                          No matching {b.code} on your in-game shortlist yet — add a {b.code}{' '}
                          matching the profile above in FM27 and re-sync.
                        </p>
                      ) : (
                        <div className="space-y-1">
                          {bucketMatches.slice(0, 3).map((m) => (
                            <button
                              key={m.target.uid}
                              type="button"
                              onClick={() => {
                                captureEvent('positional_depth_item_clicked', {
                                  item_kind: 'shortlist_target',
                                  need_status: needStatus,
                                  is_actionable: Boolean(m.isActionable),
                                });
                                onOpenShortlistTarget?.(m.target);
                              }}
                              className="w-full rounded-lg border border-slate-800 surface-recessed hover:border-emerald-500/50 px-3 py-2 text-left transition cursor-pointer"
                            >
                              <div className="flex items-center justify-between gap-1.5">
                                <span className="font-semibold text-white truncate">
                                  {m.target.name}{' '}
                                  <span className="font-normal text-slate-400">
                                    ({formatAge(m.target.age)}y · {m.bestIpRole} {m.ipRoleFitPct}%)
                                  </span>
                                </span>
                                <StatusBadge
                                  tone={m.isActionable ? 'positive' : 'warning'}
                                  wrap={false}
                                  className="shrink-0"
                                >
                                  {m.tierLabel}
                                </StatusBadge>
                              </div>
                              <div className="type-meta text-slate-400 truncate mt-0.5">
                                {m.budget.feeLabel} · {m.character.personalityLabel}
                              </div>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })()}

              {/* 1. Senior Primary Players (All rows shown cleanly, zero mid-row clipping) */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between type-label font-mono uppercase tracking-wider text-slate-400">
                  <span>Senior First Team (Primary)</span>
                  <span>{b.seniorPrimaryPlayers.length}</span>
                </div>
                {b.seniorPrimaryPlayers.length === 0 ? (
                  <div className="type-meta text-slate-400 italic px-1">
                    {readyYouthCount > 0
                      ? '0 assigned to Senior slot — promote Ready U21 below'
                      : 'No senior primary options'}
                  </div>
                ) : (
                  <div className="space-y-1">
                    {b.seniorPrimaryPlayers.map((p) => {
                      const isSurplus =
                        p.status === 'Surplus' ||
                        /surplus/i.test(p.contractDetails?.promisedPlayingTime || '');
                      const isTeenStarter =
                        p.age <= 20 && p.ability >= audit.tierBenchmarks.firstTeamStarterFloor;
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => {
                            captureEvent('positional_depth_item_clicked', {
                              item_kind: 'senior_primary',
                              need_status: needStatus,
                            });
                            onSelectPlayer(p);
                          }}
                          className="w-full flex flex-wrap items-center justify-between gap-x-2 gap-y-1 min-h-[44px] desktop-shell:min-h-0 rounded-lg surface-recessed border border-slate-800/80 px-3 py-2 text-xs hover:border-emerald-500/40 transition text-left cursor-pointer"
                        >
                          <div className="min-w-0 flex-[1_1_8rem]">
                            <div className="font-medium text-slate-100 break-words leading-tight">
                              {p.name}
                            </div>
                            <div className="type-meta text-slate-400 mt-0.5 flex flex-wrap items-center gap-1.5">
                              <span>Age {formatAge(p.age)}</span>
                              <span>·</span>
                              <span className="font-mono tabular-nums">
                                {formatWeeklyWage(p.wagePw, currencySymbol)}
                              </span>
                              {isTeenStarter && (
                                <StatusBadge tone="positive">Young Starter</StatusBadge>
                              )}
                              {isSurplus && <StatusBadge tone="critical">Surplus</StatusBadge>}
                            </div>
                          </div>
                          <span className="font-mono tabular-nums text-amber-300 font-semibold type-meta shrink-0 ml-auto">
                            {p.ability.toFixed(1)}★/{p.potential.toFixed(1)}★
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* 2. First-Team Ready U21 / Reserve Players (Meet squad rotation/starter CA floor — Promote Now) */}
              {b.firstTeamReadyYouthPlayers.length > 0 && (
                <div className="space-y-1.5 pt-2 border-t border-slate-800/70">
                  <div className="flex items-center justify-between type-label font-mono uppercase tracking-wider text-emerald-300">
                    <span>First-Team Ready (U21 / Reserve — Promote)</span>
                    <span>{b.firstTeamReadyYouthPlayers.length}</span>
                  </div>
                  <div className="space-y-1">
                    {b.firstTeamReadyYouthPlayers.map((p) => {
                      const isStarterQual = p.ability >= audit.tierBenchmarks.firstTeamStarterFloor;
                      return (
                        <button
                          key={`rdy-${p.id}`}
                          type="button"
                          onClick={() => {
                            captureEvent('positional_depth_item_clicked', {
                              item_kind: 'ready_youth',
                              need_status: needStatus,
                            });
                            onSelectPlayer(p);
                          }}
                          className="w-full flex flex-wrap items-center justify-between gap-x-2 gap-y-1 min-h-[44px] desktop-shell:min-h-0 rounded-lg bg-emerald-950/30 border border-emerald-500/35 px-3 py-2 type-meta hover:border-emerald-400/70 transition text-left cursor-pointer"
                        >
                          <div className="min-w-0 flex-[1_1_8rem]">
                            <span className="text-emerald-50 font-semibold break-words">
                              {p.name}{' '}
                              <span className="type-meta font-normal text-emerald-200">
                                (Age {formatAge(p.age)})
                              </span>
                            </span>
                            <div className="mt-0.5 flex flex-wrap items-center gap-1">
                              <StatusBadge tone={isStarterQual ? 'positive' : 'info'}>
                                {isStarterQual ? 'Starter Level' : 'Rotation Ready'}
                              </StatusBadge>
                              <span className="type-meta font-mono text-slate-400">
                                {formatWeeklyWage(p.wagePw, currencySymbol)}
                              </span>
                            </div>
                          </div>
                          <span className="font-mono tabular-nums text-amber-300 font-semibold shrink-0 ml-auto">
                            {p.ability.toFixed(1)}★/{p.potential.toFixed(1)}★
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* 3. Secondary Versatility / Cover (Marked clearly as cover, NOT counted as separate bodies) */}
              {b.secondaryCoverPlayers.length > 0 && (
                <div className="space-y-1.5 pt-2 border-t border-slate-800/70">
                  <div className="flex items-center justify-between type-label font-mono uppercase tracking-wider text-sky-300">
                    <span>Versatility / Cover (Secondary)</span>
                    <span>+{b.secondaryCoverPlayers.length}</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {b.secondaryCoverPlayers.map((p) => (
                      <button
                        key={`cov-${p.id}`}
                        type="button"
                        onClick={() => {
                          captureEvent('positional_depth_item_clicked', {
                            item_kind: 'secondary_cover',
                            need_status: needStatus,
                          });
                          onSelectPlayer(p);
                        }}
                        className="inline-flex items-center justify-center gap-1.5 min-h-[44px] min-w-[44px] desktop-shell:min-h-0 desktop-shell:min-w-0 rounded-lg bg-sky-500/10 border border-sky-500/25 px-3 py-1 desktop-shell:px-2 type-meta text-sky-200 hover:border-sky-400 transition cursor-pointer"
                      >
                        <span className="font-medium">{p.name}</span>
                        <span className="type-meta font-mono text-sky-300">
                          ({p.position.split(',')[0].trim()})
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* 4. Academy / Developing Prospects (Below First-Team CA floor — long-term pipeline) */}
              {b.academyProspectPlayers.length > 0 && (
                <div className="space-y-1.5 pt-2 border-t border-slate-800/70">
                  <div className="flex items-center justify-between type-label font-mono uppercase tracking-wider text-sky-300">
                    <span>Academy / Developing (Not Senior-Ready Yet)</span>
                    <span>{b.academyProspectPlayers.length}</span>
                  </div>
                  <div className="space-y-1">
                    {b.academyProspectPlayers.map((p) => {
                      const isDeveloping =
                        p.ability >=
                        Math.max(2.0, audit.tierBenchmarks.firstTeamRotationFloor - 1.0);
                      const isHighCeiling = p.potential >= 4.0;
                      return (
                        <button
                          key={`yth-${p.id}`}
                          type="button"
                          onClick={() => {
                            captureEvent('positional_depth_item_clicked', {
                              item_kind: 'academy_prospect',
                              need_status: needStatus,
                            });
                            onSelectPlayer(p);
                          }}
                          className="w-full flex flex-wrap items-center justify-between gap-x-2 gap-y-1 min-h-[44px] desktop-shell:min-h-0 rounded-lg surface-recessed border border-sky-500/25 px-3 py-2 type-meta hover:border-sky-400/50 transition text-left cursor-pointer"
                        >
                          <div className="min-w-0 flex-[1_1_8rem]">
                            <span className="text-slate-100 font-medium break-words">
                              {p.name}{' '}
                              <span className="type-meta text-slate-300">
                                (Age {formatAge(p.age)})
                              </span>
                            </span>
                            <div className="mt-0.5 flex flex-wrap items-center gap-1">
                              <StatusBadge tone={isDeveloping ? 'info' : 'neutral'}>
                                {isDeveloping ? 'Developing U21' : 'Raw Academy'}
                              </StatusBadge>
                              {isHighCeiling && (
                                <StatusBadge tone="positive">High Ceiling</StatusBadge>
                              )}
                            </div>
                          </div>
                          <span className="font-mono tabular-nums text-amber-300 shrink-0 ml-auto">
                            {p.ability.toFixed(1)}★/{p.potential.toFixed(1)}★
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* 4. On Loan In */}
              {b.onLoanPlayers.length > 0 && (
                <div className="space-y-1.5 pt-2 border-t border-slate-800/70">
                  <div className="flex items-center justify-between type-label font-mono uppercase tracking-wider text-sky-300">
                    <span>On Loan In</span>
                    <span>{b.onLoanPlayers.length}</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {b.onLoanPlayers.map((p) => (
                      <button
                        key={`loan-${p.id}`}
                        type="button"
                        onClick={() => {
                          captureEvent('positional_depth_item_clicked', {
                            item_kind: 'on_loan_in',
                            need_status: needStatus,
                          });
                          onSelectPlayer(p);
                        }}
                        className="inline-flex items-center justify-center gap-1.5 min-h-[44px] min-w-[44px] desktop-shell:min-h-0 desktop-shell:min-w-0 rounded-lg bg-sky-500/10 border border-sky-500/30 px-3 py-1 desktop-shell:px-2 type-meta text-sky-200 hover:border-sky-400 transition cursor-pointer"
                      >
                        <span>{p.name}</span>
                        <span className="font-mono type-meta text-amber-300">
                          {p.ability.toFixed(1)}★/{p.potential.toFixed(1)}★
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};
