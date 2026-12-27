/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo, useState } from 'react';
import { BookOpen, ChevronDown, ChevronUp, MessageSquare } from 'lucide-react';
import type { MatchLogEntry, PlayerRecord } from '../types/fm27';
import type { LastMatchTacticBlueprint } from '../types/fmSave';
import {
  buildPlayVsInstructionsReport,
  type InstructionCheckStatus,
} from '../utils/tacticalPlayAndDepth';
import { PartialSaveNotice } from './ui/PartialSaveNotice';
import { SectionHeading } from './ui/SectionHeading';

export interface PlayVsInstructionsCardProps {
  matches: MatchLogEntry[];
  tactic: LastMatchTacticBlueprint | null;
  players?: PlayerRecord[];
  isFastSync?: boolean;
  onRequestFullSync?: () => void;
  onAskAnalyst?: (prompt: string) => void;
  onOpenKnowledgeBase?: (topicQuery?: string) => void;
}

function statusPillClass(
  status: InstructionCheckStatus | 'insufficient_sample' | 'fast_sync',
): string {
  if (status === 'aligned') {
    return 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300';
  }
  if (status === 'drifting' || status === 'fast_sync') {
    return 'border-amber-500/40 bg-amber-500/15 text-amber-300';
  }
  if (status === 'mismatch') {
    return 'border-rose-500/40 bg-rose-500/15 text-rose-300';
  }
  return 'border-slate-700 bg-slate-900/70 text-slate-300';
}

function statusLabel(status: InstructionCheckStatus | 'insufficient_sample' | 'fast_sync'): string {
  if (status === 'aligned') return 'Aligned';
  if (status === 'drifting') return 'Drifting';
  if (status === 'mismatch') return 'Mismatch';
  if (status === 'fast_sync') return 'Fast Sync';
  return 'Need 3+ Matches';
}

const PlayVsInstructionsCardInner: React.FC<PlayVsInstructionsCardProps> = ({
  matches,
  tactic,
  players,
  isFastSync = false,
  onRequestFullSync,
  onAskAnalyst,
  onOpenKnowledgeBase,
}) => {
  const report = useMemo(
    () => buildPlayVsInstructionsReport(matches, tactic, players),
    [matches, tactic, players],
  );
  const [expandedOnMobile, setExpandedOnMobile] = useState(false);
  const isFastSyncPending = isFastSync && matches.length === 0;
  const headerStatus = isFastSyncPending ? 'fast_sync' : report.overallStatus;

  return (
    <section
      aria-label="Play vs Instructions tactical check"
      className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-3.5 sm:p-4 space-y-3"
    >
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2.5">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <SectionHeading level={3} scale="card" className="text-slate-900 dark:text-white">
              Play vs Instructions
            </SectionHeading>
            <span
              className={`rounded-md border px-2 py-0.5 type-meta font-semibold ${statusPillClass(
                headerStatus,
              )}`}
            >
              {statusLabel(headerStatus)}
            </span>
            {report.hasEnoughData && (
              <span className="type-meta text-slate-500 dark:text-slate-400">
                {report.sampleSize} competitive matches
              </span>
            )}
          </div>
          {!isFastSyncPending && (
            <p className="text-xs text-slate-600 dark:text-slate-300">{report.headline}</p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5 min-w-0 max-w-full desktop-shell:shrink-0">
          {onOpenKnowledgeBase && (
            <button
              type="button"
              onClick={() => onOpenKnowledgeBase('dual-phase pressing')}
              aria-label="FM27 Why — Open FM27 Knowledge Base for Dual-Phase Tactics & Pressing"
              className="min-h-[44px] desktop-shell:min-h-[36px] px-2.5 py-1.5 rounded-lg border border-slate-700 bg-slate-900/70 text-slate-300 hover:text-white hover:border-slate-600 text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
            >
              <BookOpen className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
              <span>FM27 Why</span>
            </button>
          )}
          {report.hasEnoughData && onAskAnalyst && (
            <button
              type="button"
              onClick={() =>
                onAskAnalyst(
                  `Review our Play vs Instructions check for ${report.tacticName} (${report.sampleSize} competitive matches). Which specific in-possession or out-of-possession instruction should I adjust first, and why?`,
                )
              }
              className="min-h-[44px] desktop-shell:min-h-[36px] px-3 py-1.5 rounded-lg border border-sky-500/40 bg-sky-500/15 text-sky-300 hover:bg-sky-500/25 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <MessageSquare className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Ask Analyst</span>
            </button>
          )}
          {report.checks.length > 0 && (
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

      {isFastSyncPending && (
        <PartialSaveNotice
          variant="inline"
          tone="amber"
          testId="play-vs-instructions-fast-sync-notice"
          title="Match history skipped in Fast Sync"
          description="Fast Sync skips match logs to keep decoding fast. Run Full Sync to compare your recent competitive matches against your active tactical instructions."
          actionLabel="Run Full Sync"
          onAction={onRequestFullSync}
        />
      )}

      {report.checks.length > 0 && (
        <div
          className={`${
            expandedOnMobile ? 'grid' : 'hidden md:grid'
          } grid-cols-1 sm:grid-cols-2 gap-2.5`}
        >
          {report.checks.map((check) => (
            <div
              key={check.id}
              className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-3 space-y-1.5"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="heading-card text-slate-900 dark:text-slate-100">
                  {check.title}
                </span>
                <span
                  className={`rounded-md border px-1.5 py-0.5 type-meta font-semibold shrink-0 ${statusPillClass(
                    check.status,
                  )}`}
                >
                  {statusLabel(check.status)}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 type-meta font-mono text-slate-500 dark:text-slate-400">
                <span>Set: {check.instructionLabel}</span>
                <span>·</span>
                <span className="text-slate-700 dark:text-slate-200">
                  Actual: {check.observedLabel}
                </span>
              </div>
              <p className="type-body text-slate-600 dark:text-slate-300 leading-relaxed">
                {check.verdict}
              </p>
            </div>
          ))}
        </div>
      )}
    </section>
  );
};

export const PlayVsInstructionsCard = React.memo(PlayVsInstructionsCardInner);
