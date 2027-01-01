/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Captaincy & Succession Audit panel rendered beside MentoringInfluenceMap (R716).
 */

import React, { useId, useState } from 'react';
import { AlertTriangle, ChevronDown, ChevronUp, Shield, Sparkles, UserCheck } from 'lucide-react';
import type { CaptaincyAuditReport } from '../utils/captaincyAudit';
import { buildCaptaincyAuditPrompt } from '../utils/captaincyAudit';
import { MISSING_VALUE } from '../utils/formatting';
import { captureEvent } from '../utils/telemetry';
import { DisclosureButton } from './DisclosureButton';
import { StatusPillOverflow } from './StatusPillOverflow';
import { SectionHeading } from './ui/SectionHeading';
import { StatusBadge } from './ui/StatusBadge';
import {
  STATUS_PILL_CAPS,
  STATUS_PRIORITY,
  type PrioritizedStatusPill,
} from '../design/statusTokens';

export interface CaptaincyAuditPanelProps {
  report: CaptaincyAuditReport;
  onAskAnalyst?: (prompt: string) => void;
  onSelectPlayer?: (playerId: string) => void;
}

const CAPTAINCY_CONCERNS_PREVIEW_LIMIT = 5;

const PLAYER_DRILLDOWN_BUTTON_CLASS =
  'min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center text-left font-bold text-slate-100 hover:text-emerald-300 hover:underline transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 rounded-md';

export const CaptaincyAuditPanel: React.FC<CaptaincyAuditPanelProps> = ({
  report,
  onAskAnalyst,
  onSelectPlayer,
}) => {
  const [showExcluded, setShowExcluded] = useState(false);
  const [showAllConcerns, setShowAllConcerns] = useState(false);
  const excludedPanelId = useId();
  const concernsPanelId = useId();
  const visibleConcerns = showAllConcerns
    ? report.concerns
    : report.concerns.slice(0, CAPTAINCY_CONCERNS_PREVIEW_LIMIT);

  return (
    <div
      data-testid="captaincy-audit-panel"
      className="rounded-xl border border-slate-800 surface-recessed p-3 sm:p-4 space-y-3"
    >
      <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-start sm:justify-between gap-2">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Shield className="w-4 h-4 text-amber-400 shrink-0" aria-hidden="true" />
            <SectionHeading level={4} scale="card" className="text-slate-100">
              Captaincy &amp; Succession Audit
            </SectionHeading>
          </div>
          <p className="type-body text-slate-400">{report.headline}</p>
        </div>

        {onAskAnalyst && (
          <button
            type="button"
            onClick={() => {
              captureEvent('captaincy_audit_analyst_handoff', {
                has_concerns: report.concerns.length > 0,
                candidate_count: report.topCandidates.length,
              });
              onAskAnalyst(buildCaptaincyAuditPrompt(report));
            }}
            className="min-h-[44px] desktop-shell:min-h-[36px] w-full sm:w-auto px-3 py-1.5 rounded-lg border border-sky-500/40 bg-sky-500/15 text-sky-200 hover:bg-sky-500/25 text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-normal text-center cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
          >
            <Sparkles className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>Audit Captaincy in Analyst</span>
          </button>
        )}
      </div>

      {/* Multi-column horizontal band on desktop (xl:), single-column stack on mobile */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-3 items-start">
        {/* Current Armband Holders */}
        <div className="xl:col-span-3 grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-1 gap-2 min-w-0">
          {[
            { label: 'Club Captain', holder: report.currentCaptain },
            { label: 'Vice-Captain', holder: report.currentViceCaptain },
          ].map(({ label, holder }) => (
            <div
              key={label}
              className="rounded-lg border border-slate-800 bg-slate-900 p-3 space-y-1"
            >
              <div className="heading-card text-slate-300">{label}</div>
              {holder ? (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    {onSelectPlayer ? (
                      <button
                        type="button"
                        onClick={() => onSelectPlayer(holder.playerId)}
                        className={`heading-card truncate max-w-full ${PLAYER_DRILLDOWN_BUTTON_CLASS}`}
                      >
                        {holder.name}
                      </button>
                    ) : (
                      <span className="heading-card text-slate-100 truncate">{holder.name}</span>
                    )}
                    <span className="font-mono tabular-nums type-meta text-slate-400">
                      Lead {holder.leadership ?? MISSING_VALUE}
                    </span>
                  </div>
                  <StatusPillOverflow
                    pills={(() => {
                      const holderPills: PrioritizedStatusPill[] = [];
                      if (holder.onLoan) {
                        holderPills.push({
                          id: `${holder.playerId}-on-loan`,
                          label: 'On Loan',
                          ariaLabel: 'On Loan',
                          tone: 'critical',
                          priority: STATUS_PRIORITY.availabilityCritical,
                        });
                      }
                      if (holder.isExpiringSoon && holder.contractMonthsRemaining !== null) {
                        const expiryLabel = `${holder.contractMonthsRemaining}m left`;
                        holderPills.push({
                          id: `${holder.playerId}-expiring`,
                          label: expiryLabel,
                          ariaLabel: expiryLabel,
                          tone: 'warning',
                          priority: STATUS_PRIORITY.contractWarning,
                        });
                      }
                      holderPills.push({
                        id: `${holder.playerId}-personality`,
                        label: holder.personality,
                        ariaLabel: holder.personality,
                        tone: 'neutral',
                        priority: STATUS_PRIORITY.secondaryMeta,
                      });
                      return holderPills;
                    })()}
                    maxVisible={STATUS_PILL_CAPS.card}
                    size="xs"
                    popoverAriaLabel={`${holder.name} captaincy status`}
                  />
                </>
              ) : (
                <div className="type-body text-slate-400">Not assigned in save</div>
              )}
            </div>
          ))}
        </div>

        {/* Top 3 Permanent Candidates */}
        <div
          className={`${report.concerns.length > 0 ? 'xl:col-span-5' : 'xl:col-span-9'} space-y-2 min-w-0`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 heading-card text-emerald-300">
              <UserCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Top 3 Permanent Candidates</span>
            </div>
            <span className="font-mono tabular-nums type-meta text-slate-400">
              {report.eligibleCount} eligible (23+, 12m+)
            </span>
          </div>

          {report.topCandidates.length === 0 ? (
            <div className="rounded-lg border border-slate-800 bg-slate-900 p-3 type-body text-slate-400">
              No permanent senior players meet the 23+ age and 12+ contract month threshold.
            </div>
          ) : (
            <div className="space-y-2">
              {report.topCandidates.map((c) => (
                <div
                  key={c.playerId}
                  className="rounded-lg border border-slate-800 bg-slate-900 p-3 space-y-1.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                      <span className="font-mono tabular-nums text-xs font-bold text-amber-300">
                        #{c.rank}
                      </span>
                      {onSelectPlayer ? (
                        <button
                          type="button"
                          onClick={() => onSelectPlayer(c.playerId)}
                          className={`heading-card truncate max-w-full ${PLAYER_DRILLDOWN_BUTTON_CLASS}`}
                        >
                          {c.name}
                        </button>
                      ) : (
                        <span className="heading-card text-slate-100 truncate">{c.name}</span>
                      )}
                      <span className="font-mono tabular-nums type-meta text-slate-400">
                        {c.position} · {c.age}y
                      </span>
                    </div>
                    <span className="font-mono text-xs font-bold text-emerald-300 tabular-nums">
                      {c.score}/100
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 font-mono tabular-nums type-meta text-slate-300">
                    <span>Lead {c.leadership ?? MISSING_VALUE}</span>
                    <span>Det {c.determination ?? MISSING_VALUE}</span>
                    <span>Team {c.teamwork ?? MISSING_VALUE}</span>
                    <span>Inf {c.influence}</span>
                  </div>

                  <StatusPillOverflow
                    pills={(() => {
                      const candidatePills: PrioritizedStatusPill[] = [];
                      if (c.isCurrentCaptain) {
                        candidatePills.push({
                          id: `${c.playerId}-role-captain`,
                          label: 'Captain',
                          ariaLabel: 'Current Club Captain',
                          tone: 'positive',
                          priority: STATUS_PRIORITY.verdictOrFit,
                        });
                      }
                      if (c.isCurrentViceCaptain) {
                        candidatePills.push({
                          id: `${c.playerId}-role-vice`,
                          label: 'Vice-Captain',
                          ariaLabel: 'Current Vice-Captain',
                          tone: 'info',
                          priority: STATUS_PRIORITY.verdictOrFit,
                        });
                      }
                      c.strengthReasons.forEach((reason, idx) => {
                        candidatePills.push({
                          id: `${c.playerId}-reason-${idx}`,
                          label: reason,
                          ariaLabel: reason,
                          tone: 'neutral',
                          priority: STATUS_PRIORITY.secondaryMeta + idx,
                        });
                      });
                      return candidatePills;
                    })()}
                    maxVisible={STATUS_PILL_CAPS.card}
                    size="xs"
                    popoverAriaLabel={`${c.name} captaincy factors`}
                  />
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Succession & Dressing-Room Concerns */}
        {report.concerns.length > 0 && (
          <div className="xl:col-span-4 space-y-1.5 min-w-0">
            <div className="flex flex-wrap items-center gap-1.5 heading-card text-rose-300">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Dressing-Room &amp; Succession Concerns ({report.concerns.length})</span>
            </div>
            <div id={concernsPanelId} className="space-y-1.5">
              {visibleConcerns.map((concern) => (
                <div
                  key={concern.id}
                  className={`rounded-lg border p-3 text-xs space-y-0.5 ${
                    concern.severity === 'high'
                      ? 'border-rose-500/35 bg-rose-500/10'
                      : 'border-amber-500/35 bg-amber-500/10'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-1">
                    <span className="heading-card text-slate-100">{concern.title}</span>
                    {onSelectPlayer && concern.playerId ? (
                      <button
                        type="button"
                        onClick={() => onSelectPlayer(concern.playerId as string)}
                        className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center rounded-md px-2 py-1 text-xs font-semibold text-slate-100 hover:text-emerald-300 hover:underline transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                      >
                        {concern.playerName}
                      </button>
                    ) : (
                      <StatusBadge
                        tone={concern.severity === 'high' ? 'critical' : 'warning'}
                        wrap
                        className="max-w-full break-words"
                      >
                        {concern.playerName}
                      </StatusBadge>
                    )}
                  </div>
                  <p className="type-body text-slate-300">{concern.detail}</p>
                </div>
              ))}
            </div>
            {report.concerns.length > CAPTAINCY_CONCERNS_PREVIEW_LIMIT && (
              <DisclosureButton
                expanded={showAllConcerns}
                controlsId={concernsPanelId}
                onClick={() => setShowAllConcerns((prev) => !prev)}
                className="min-h-[44px] desktop-shell:min-h-[36px] max-w-full inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-slate-800 whitespace-normal text-left cursor-pointer"
              >
                {showAllConcerns ? (
                  <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                <span>
                  {showAllConcerns
                    ? 'Show fewer concerns'
                    : `Show all concerns (${report.concerns.length})`}
                </span>
              </DisclosureButton>
            )}
          </div>
        )}
      </div>

      {/* Expandable Excluded Players List */}
      {report.excludedCandidates.length > 0 && (
        <div className="pt-1 border-t border-slate-800 space-y-2">
          <DisclosureButton
            expanded={showExcluded}
            controlsId={excludedPanelId}
            onClick={() => setShowExcluded((prev) => !prev)}
            className="min-h-[44px] desktop-shell:min-h-[36px] max-w-full inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-slate-800 whitespace-normal text-left cursor-pointer"
          >
            {showExcluded ? (
              <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            <span>
              {showExcluded ? 'Hide' : 'Show'} Excluded Players ({report.excludedCandidates.length})
            </span>
          </DisclosureButton>

          {showExcluded && (
            <div id={excludedPanelId} className="space-y-1.5 max-h-56 overflow-y-auto pr-1">
              {report.excludedCandidates.map((ex) => (
                <div
                  key={ex.playerId}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-900 px-3 py-2 text-xs"
                >
                  <div className="min-w-0 flex flex-wrap items-center gap-x-1.5">
                    {onSelectPlayer ? (
                      <button
                        type="button"
                        onClick={() => onSelectPlayer(ex.playerId)}
                        className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center text-left font-semibold text-slate-100 hover:text-emerald-300 hover:underline transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 rounded-md"
                      >
                        {ex.name}
                      </button>
                    ) : (
                      <span className="font-semibold text-slate-100">{ex.name}</span>
                    )}
                    <span className="font-mono type-meta text-slate-400">
                      {ex.position}
                      {ex.leadership !== null ? ` · Lead ${ex.leadership}` : ''}
                    </span>
                  </div>
                  <span className="type-meta text-amber-300">{ex.reasons.join(' · ')}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
