/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { BookOpen, ShieldCheck } from 'lucide-react';
import type { PostMatchDebriefData } from './MatchLogArchive';
import { ActionButton } from './ui/PrimaryButton';
import { InlineAiErrorBanner } from './InlineAiErrorBanner';
import { normalizeAnalystCitations } from '../utils/analystCitations';
import { PRIVACY_COPY } from '../utils/privacyCopy';
import { AnalystInlineMarkdown } from './analyst/AnalystInlineMarkdown';

export interface MatchLogDebriefPanelProps {
  debriefPanelId: string;
  debrief: PostMatchDebriefData;
  hasAiDebrief: boolean;
  isLoadingAi: boolean;
  aiError?: string;
  onRequestAiDebriefClick: () => void;
  onDismissAiErrorClick: () => void;
}

export const MatchLogDebriefPanel: React.FC<MatchLogDebriefPanelProps> = React.memo(
  ({
    debriefPanelId,
    debrief,
    hasAiDebrief,
    isLoadingAi,
    aiError,
    onRequestAiDebriefClick,
    onDismissAiErrorClick,
  }) => {
    const debriefCitations = normalizeAnalystCitations(debrief.sourceCitations);

    return (
      <div
        id={debriefPanelId}
        className="rounded-xl border border-emerald-500/30 surface-recessed p-4 space-y-3 text-xs min-w-0"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0 break-words">
            <div className="font-bold text-emerald-300">
              <AnalystInlineMarkdown text={debrief.headlineVerdict} inheritTone />
            </div>
            <div className="type-meta font-mono text-slate-400 mt-0.5">
              <AnalystInlineMarkdown text={debrief.xgAndExecutionAudit} inheritTone />
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 min-w-0 max-w-full">
            <span className="type-meta font-mono text-slate-400 min-w-0 break-words">
              {debrief.source}
            </span>
            {!hasAiDebrief && (
              <ActionButton
                variant="info"
                size="sm"
                disabled={isLoadingAi}
                onClick={onRequestAiDebriefClick}
                className="whitespace-normal text-center max-w-full"
              >
                {isLoadingAi ? 'Analysing…' : 'Deep AI Debrief'}
              </ActionButton>
            )}
          </div>
        </div>

        {!hasAiDebrief && (
          <p className="type-meta text-slate-400 leading-snug min-w-0 break-words">
            {PRIVACY_COPY.matchDebriefCloudNotice}
          </p>
        )}

        {aiError && (
          <InlineAiErrorBanner
            message={aiError}
            onRetry={onRequestAiDebriefClick}
            retryDisabled={isLoadingAi}
            onDismiss={onDismissAiErrorClick}
            telemetrySurface="match_debrief"
          />
        )}

        {Array.isArray(debrief.accuracyWarnings) && debrief.accuracyWarnings.length > 0 && (
          <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 type-meta text-amber-300 flex items-center gap-2">
            <ShieldCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span className="min-w-0 break-words">
              Notice: {debrief.accuracyWarnings.join(' · ')}
            </span>
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-1">
          <div className="rounded-lg border surface-elevated p-3 space-y-1 min-w-0 break-words">
            <div className="type-label text-rose-300">Primary Tactical Flaws</div>
            <ul className="list-disc pl-4 space-y-1 type-meta text-slate-300">
              {(Array.isArray(debrief.primaryTacticalFlaws)
                ? debrief.primaryTacticalFlaws
                : []
              ).map((f, idx) => (
                <li key={idx}>
                  <AnalystInlineMarkdown text={f} />
                </li>
              ))}
            </ul>
          </div>

          <div className="rounded-lg border surface-elevated p-3 space-y-1 min-w-0 break-words">
            <div className="type-label text-sky-300">Dual-Phase Role Audit</div>
            <ul className="list-disc pl-4 space-y-1 type-meta text-slate-300">
              {(Array.isArray(debrief.subOptimalRoleCombinations)
                ? debrief.subOptimalRoleCombinations
                : []
              ).map((r, idx) => (
                <li key={idx}>
                  <AnalystInlineMarkdown text={r} />
                </li>
              ))}
            </ul>
          </div>

          <div className="rounded-lg border surface-elevated p-3 space-y-1 min-w-0 break-words">
            <div className="type-label text-emerald-300">In-Game Adjustments</div>
            <ul className="list-disc pl-4 space-y-1 type-meta text-slate-300">
              {(Array.isArray(debrief.inGameAdjustmentRecommendations)
                ? debrief.inGameAdjustmentRecommendations
                : []
              ).map((adj, idx) => (
                <li key={idx}>
                  <AnalystInlineMarkdown text={adj} />
                </li>
              ))}
            </ul>
          </div>
        </div>

        {debriefCitations.length > 0 && (
          <div className="pt-2 border-t border-slate-800 flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1 type-label text-slate-400">
              <BookOpen className="h-3.5 w-3.5 shrink-0 text-emerald-400" aria-hidden="true" />
              Grounded in
            </span>
            {debriefCitations.map((citation) => (
              <span
                key={citation}
                className="rounded-md border border-slate-700 bg-slate-900 px-2 py-0.5 type-meta text-slate-300 max-w-full break-words"
              >
                {citation}
              </span>
            ))}
          </div>
        )}
      </div>
    );
  },
);
