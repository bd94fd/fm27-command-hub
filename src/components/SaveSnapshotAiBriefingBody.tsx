/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { BookOpen } from 'lucide-react';
import type { AiJourneyBriefingResult } from '../services/saveCache';
import { normalizeAnalystCitations } from '../utils/analystCitations';
import { normalizeImmediateClickText } from '../utils/analystPreflightHelpers';
import { AnalystInlineMarkdown } from './analyst/AnalystInlineMarkdown';

interface SaveSnapshotAiBriefingBodyProps {
  aiBriefing: AiJourneyBriefingResult;
  briefingCitations?: string[];
}

export const SaveSnapshotAiBriefingBody: React.FC<SaveSnapshotAiBriefingBodyProps> = ({
  aiBriefing,
  briefingCitations,
}) => {
  const resolvedCitations =
    briefingCitations ?? normalizeAnalystCitations(aiBriefing.sourceCitations);
  return (
    <>
      <div>
        <div className="text-sm font-bold text-emerald-300">
          <AnalystInlineMarkdown text={aiBriefing.headline} inheritTone />
        </div>
        <p className="mt-1 text-slate-200 leading-relaxed">
          <AnalystInlineMarkdown text={aiBriefing.journeyArc} inheritTone />
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        {(
          [
            ['What Improved', 'text-emerald-400', aiBriefing.whatImproved],
            ['What Worsened', 'text-rose-400', aiBriefing.whatWorsened],
            ['Things To Note', 'text-amber-300', aiBriefing.thingsToNote],
          ] as const
        ).map(([heading, toneCls, items]) => (
          <div key={heading} className="surface-strip p-3 space-y-1">
            <div className={`type-label ${toneCls}`}>{heading}</div>
            <ul className="space-y-1 text-slate-200 list-disc pl-4">
              {items.map((item, idx) => (
                <li key={idx}>
                  <AnalystInlineMarkdown text={item} inheritTone />
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 type-meta">
        <div className="surface-strip p-3">
          <div className="type-label text-sky-400 mb-1">Tactical Evolution</div>
          <p className="text-slate-200 leading-relaxed">
            <AnalystInlineMarkdown text={aiBriefing.tacticalEvolution} inheritTone />
          </p>
        </div>
        <div className="surface-strip p-3">
          <div className="type-label text-amber-300 mb-1">Governance &amp; Promises Audit</div>
          <p className="text-slate-200 leading-relaxed">
            <AnalystInlineMarkdown text={aiBriefing.governanceAndPromisesAudit} inheritTone />
          </p>
        </div>
      </div>

      {aiBriefing.priorityNextActions.length > 0 && (
        <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-3 space-y-1">
          <div className="type-label text-emerald-300">Priority Next Actions</div>
          <ol className="list-decimal pl-4 space-y-1 text-slate-200">
            {aiBriefing.priorityNextActions.map((act, idx) => (
              <li key={idx}>
                <AnalystInlineMarkdown text={normalizeImmediateClickText(act)} inheritTone />
              </li>
            ))}
          </ol>
        </div>
      )}

      {resolvedCitations.length > 0 && (
        <div className="pt-2 border-t border-slate-800 flex flex-wrap items-center gap-1.5">
          <span className="inline-flex items-center gap-1 type-label text-slate-400">
            <BookOpen className="h-3.5 w-3.5 shrink-0 text-emerald-400" aria-hidden="true" />
            Grounded in
          </span>
          {resolvedCitations.map((citation) => (
            <span
              key={citation}
              className="rounded-md border border-slate-700 bg-slate-900 px-2 py-0.5 type-meta text-slate-300"
            >
              {citation}
            </span>
          ))}
        </div>
      )}
    </>
  );
};
