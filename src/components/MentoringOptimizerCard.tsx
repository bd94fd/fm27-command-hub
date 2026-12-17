/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo, useState } from 'react';
import { SectionHeading } from './ui/SectionHeading';
import {
  AlertTriangle,
  BookOpen,
  ChevronDown,
  ChevronUp,
  MessageSquare,
  Users,
} from 'lucide-react';
import type { PlayerRecord } from '../types/fm27';
import {
  buildMentoringOptimizationPlan,
  type DecodedMentoringGroup,
} from '../utils/mentoringOptimizer';
import { formatStarRating, MISSING_VALUE } from '../utils/formatting';

export interface MentoringOptimizerCardProps {
  players: PlayerRecord[];
  existingGroups?: DecodedMentoringGroup[];
  onAskAnalyst?: (prompt: string) => void;
  onOpenKnowledgeBase?: (topicQuery?: string) => void;
}

export const MentoringOptimizerCard: React.FC<MentoringOptimizerCardProps> = ({
  players,
  existingGroups = [],
  onAskAnalyst,
  onOpenKnowledgeBase,
}) => {
  const plan = useMemo(
    () => buildMentoringOptimizationPlan(players, existingGroups),
    [players, existingGroups],
  );
  const [expandedOnMobile, setExpandedOnMobile] = useState(false);

  const hasDetails =
    plan.badInfluences.length > 0 ||
    plan.existingGroupAudits.length > 0 ||
    plan.recommendedGroups.length > 0 ||
    plan.worthPromoting.length > 0;

  return (
    <section
      aria-label="FM27 Mentoring Group Optimiser"
      className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-3.5 sm:p-4 space-y-3"
    >
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2.5">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Users className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
            <SectionHeading level={2} scale="card" className="text-slate-900 dark:text-white">
              Mentoring Group Optimiser
            </SectionHeading>
            <span className="rounded-md border border-slate-700 bg-slate-900/70 px-2 py-0.5 type-meta font-semibold text-slate-300">
              Visible Personality &amp; Stars Only
            </span>
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-300">{plan.headline}</p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          {onOpenKnowledgeBase && (
            <button
              type="button"
              onClick={() => onOpenKnowledgeBase('mentoring personality')}
              aria-label="FM27 Why — Open FM27 Knowledge Base for Mentoring & Squad Dynamics"
              className="min-h-[44px] desktop-shell:min-h-[36px] px-2.5 py-1.5 rounded-lg border border-slate-700 bg-slate-900/70 text-slate-300 hover:text-white hover:border-slate-600 text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
            >
              <BookOpen className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
              <span>FM27 Why</span>
            </button>
          )}
          {hasDetails && onAskAnalyst && (
            <button
              type="button"
              onClick={() =>
                onAskAnalyst(
                  'Review our FM27 Mentoring Group Optimiser plan. Which mentoring groups should I set up first, which bad-influence seniors should I keep out, and which U18/U21 prospects are worth promoting to First Team training?',
                )
              }
              className="min-h-[44px] desktop-shell:min-h-[36px] px-3 py-1.5 rounded-lg border border-sky-500/40 bg-sky-500/15 text-sky-300 hover:bg-sky-500/25 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <MessageSquare className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Ask Analyst</span>
            </button>
          )}
          {hasDetails && (
            <button
              type="button"
              onClick={() => setExpandedOnMobile((v) => !v)}
              aria-expanded={expandedOnMobile}
              className="md:hidden min-h-[44px] px-2.5 py-1.5 rounded-lg border border-slate-700 bg-slate-900 text-slate-200 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
            >
              <span>{expandedOnMobile ? 'Hide' : 'Details'}</span>
              {expandedOnMobile ? (
                <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
              )}
            </button>
          )}
        </div>
      </div>

      {hasDetails && (
        <div className={`${expandedOnMobile ? 'space-y-3' : 'hidden md:block space-y-3'}`}>
          {/* 1. Bad Influences to Keep Out */}
          {plan.badInfluences.length > 0 && (
            <div className="rounded-lg border border-rose-500/35 bg-rose-500/10 p-3 space-y-2">
              <div className="flex items-center gap-1.5 type-label font-bold uppercase tracking-wider text-rose-300">
                <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Keep Out of Mentoring ({plan.badInfluences.length})</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {plan.badInfluences.map((b) => (
                  <div
                    key={b.playerId}
                    className="rounded-md border border-rose-500/30 bg-slate-950/60 p-2.5 space-y-1 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-1">
                      <span className="font-semibold text-slate-100">
                        {b.name}{' '}
                        <span className="font-mono type-meta text-slate-400">
                          ({b.position}, {b.age}y)
                        </span>
                      </span>
                      <span className="rounded-md border border-rose-500/40 bg-rose-500/15 px-1.5 py-0.5 type-meta font-semibold text-rose-200">
                        {b.personality} · Det {b.determination ?? MISSING_VALUE}
                      </span>
                    </div>
                    {b.inActiveGroup && (
                      <div className="type-meta font-semibold text-amber-300">
                        Currently in {b.inActiveGroup} — remove from group
                      </div>
                    )}
                    <p className="type-body text-slate-300">{b.reason}</p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 2. Existing Group Audit */}
          {plan.existingGroupAudits.length > 0 && (
            <div className="space-y-1.5">
              <div className="type-label font-bold uppercase tracking-wider text-slate-400">
                Current In-Game Groups ({plan.existingGroupAudits.length})
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {plan.existingGroupAudits.map((g) => (
                  <div
                    key={g.groupNumber}
                    className="rounded-lg border border-slate-800 bg-slate-950/60 p-2.5 space-y-1 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-100">{g.label}</span>
                      <span
                        className={`rounded-md border px-1.5 py-0.5 type-meta font-semibold ${
                          g.status === 'healthy'
                            ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                            : g.status === 'bad_influence'
                              ? 'border-rose-500/40 bg-rose-500/15 text-rose-300'
                              : 'border-amber-500/40 bg-amber-500/15 text-amber-300'
                        }`}
                      >
                        {g.status === 'healthy'
                          ? 'Already Set Up'
                          : g.status === 'bad_influence'
                            ? 'Remove Bad Influence'
                            : 'Needs Stronger Mentor'}
                      </span>
                    </div>
                    <div className="type-meta text-slate-400">{g.members.join(', ')}</div>
                    <p className="type-body text-slate-300">{g.note}</p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 3. Recommended Mentoring Groups */}
          {plan.recommendedGroups.length > 0 && (
            <div className="space-y-1.5">
              <div className="type-label font-bold uppercase tracking-wider text-slate-400">
                Recommended First-Team Groups ({plan.recommendedGroups.length})
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {plan.recommendedGroups.map((g) => (
                  <div
                    key={g.groupIndex}
                    className="rounded-lg border border-slate-800 bg-slate-950/60 p-3 space-y-2 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-100">
                        Group {g.groupIndex} · {g.unitLabel}
                      </span>
                      {g.alreadySetUp && (
                        <span className="rounded-md border border-emerald-500/40 bg-emerald-500/15 px-1.5 py-0.5 type-meta font-semibold text-emerald-300">
                          Already Set Up
                        </span>
                      )}
                    </div>
                    <div className="space-y-1">
                      <div className="type-label uppercase text-emerald-300 font-semibold">
                        Role Models (Mentors)
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {g.mentors.map((m) => (
                          <span
                            key={m.playerId}
                            className="rounded-md border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 type-meta text-emerald-200"
                          >
                            {m.name} · {m.personality} (Det {m.determination ?? MISSING_VALUE})
                          </span>
                        ))}
                      </div>
                    </div>
                    <div className="space-y-1">
                      <div className="type-label uppercase text-sky-300 font-semibold">
                        Prospects (Mentees)
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {g.mentees.map((m) => (
                          <span
                            key={m.playerId}
                            className="rounded-md border border-sky-500/35 bg-sky-500/10 px-2 py-0.5 type-meta text-sky-200"
                          >
                            {m.name} ({m.age}y · {formatStarRating(m.potential)} pot)
                          </span>
                        ))}
                      </div>
                    </div>
                    <p className="type-body text-slate-400">{g.rationale}</p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 4. U18 / U21 Youth Worth Promoting for Mentoring */}
          {plan.worthPromoting.length > 0 && (
            <div className="rounded-lg border border-sky-500/30 bg-sky-500/10 p-3 space-y-2">
              <div className="type-label font-bold uppercase tracking-wider text-sky-300">
                Youth Worth Promoting to First-Team Training ({plan.worthPromoting.length})
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {plan.worthPromoting.map((y) => (
                  <div
                    key={y.playerId}
                    className="rounded-md border border-slate-800 bg-slate-950/60 p-2.5 space-y-1 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-1">
                      <span className="font-semibold text-slate-100">
                        {y.name}{' '}
                        <span className="font-mono type-meta text-slate-400">
                          ({y.position}, {y.squadUnit}, {y.age}y)
                        </span>
                      </span>
                      <span className="rounded-md border border-sky-500/40 bg-sky-500/15 px-1.5 py-0.5 type-meta font-semibold text-sky-200">
                        {y.suggestedGroupLabel}
                      </span>
                    </div>
                    <p className="type-body text-slate-300">{y.reason}</p>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
};
