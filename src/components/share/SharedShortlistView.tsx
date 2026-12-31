/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Read-only target list view for v2 `shortlist` share links.
 * Displays visible-only recruitment metrics with zero raw CA/PA and zero storage access.
 */

import React from 'react';
import { Users } from 'lucide-react';
import type { ShareV2ShortlistPayload } from '../../utils/shareSummary';
import { MISSING_VALUE } from '../../utils/formatting';
import { SectionHeading } from '../ui/SectionHeading';
import { StatusBadge } from '../ui/StatusBadge';
import { ScrollableTableRegion } from '../ScrollableTableRegion';
import type { SemanticTone } from '../../design/statusTokens';
import { SharedModeChrome } from './SharedModeChrome';

interface SharedShortlistViewProps {
  payload: ShareV2ShortlistPayload;
  onOpenOwnHub: () => void;
  onTrySampleClub?: () => void;
}

function getSharedVerdictTone(verdict: string): SemanticTone {
  const lower = verdict.toLowerCase();
  if (lower.includes('priority') || lower.includes('free gem') || lower.includes('sign')) {
    return 'positive';
  }
  if (lower.includes('strong') || lower.includes('loan')) {
    return 'info';
  }
  if (lower.includes('watch') || lower.includes('tracked')) {
    return 'warning';
  }
  return 'neutral';
}

export const SharedShortlistView: React.FC<SharedShortlistViewProps> = ({
  payload,
  onOpenOwnHub,
  onTrySampleClub,
}) => {
  const countLabel =
    payload.total && payload.total > payload.targets.length
      ? `${payload.targets.length} of ${payload.total} targets`
      : `${payload.targets.length} ${payload.targets.length === 1 ? 'target' : 'targets'}`;

  return (
    <SharedModeChrome
      club={payload.club}
      saveDate={payload.saveDate}
      created={payload.created}
      modeLabel="Shortlist link"
      isDemo={Boolean(payload.demo)}
      showFooterNotice
      onOpenOwnHub={onOpenOwnHub}
      onTrySampleClub={onTrySampleClub}
      headerRight={
        <div className="inline-flex items-center gap-2 rounded-xl border border-slate-800 bg-slate-900/70 px-4 py-2 text-xs font-semibold text-slate-100 tabular-nums self-start md:self-auto">
          <Users aria-hidden="true" className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>
            {payload.name} · {countLabel}
          </span>
        </div>
      }
    >
      {payload.desc && (
        <p className="rounded-xl border border-slate-800 bg-slate-900/70 px-4 py-3 text-sm text-slate-300">
          {payload.desc}
        </p>
      )}

      {payload.targets.length === 0 ? (
        <section
          aria-label="Shortlist targets"
          className="rounded-xl border border-slate-800 bg-slate-900/70 p-6 text-center text-sm text-slate-400"
        >
          No recruitment targets were included in this shortlist link.
        </section>
      ) : (
        <section aria-label="Shortlist targets" className="flex flex-col gap-3">
          <ScrollableTableRegion
            label="Shortlist targets"
            className="hidden md:block rounded-xl border border-slate-800 bg-slate-900/70"
          >
            <table className="w-full text-left border-collapse">
              <caption className="sr-only">
                {payload.name} shortlist targets ({countLabel})
              </caption>
              <thead>
                <tr className="border-b border-slate-800 text-xs font-semibold uppercase tracking-wider text-slate-400">
                  <th scope="col" className="px-4 py-3">
                    Player
                  </th>
                  <th scope="col" className="px-3 py-3">
                    Pos
                  </th>
                  <th scope="col" className="px-3 py-3">
                    Age
                  </th>
                  <th scope="col" className="px-3 py-3">
                    Club
                  </th>
                  <th scope="col" className="px-3 py-3">
                    Verdict
                  </th>
                  <th scope="col" className="px-3 py-3">
                    Best IP Role
                  </th>
                  <th scope="col" className="px-3 py-3 text-right">
                    Fit
                  </th>
                  <th scope="col" className="px-3 py-3">
                    Deal / Fee
                  </th>
                  <th scope="col" className="px-4 py-3">
                    Contract
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800 text-sm">
                {payload.targets.map((target, index) => (
                  <tr key={`${target.n}-${target.p}-${index}`} className="hover:bg-slate-800/70">
                    <th scope="row" className="px-4 py-3 text-left font-semibold text-white">
                      {target.n}
                    </th>
                    <td className="px-3 py-3">
                      <span className="inline-flex items-center rounded-md border border-slate-700 bg-slate-800/70 px-2 py-0.5 text-xs font-semibold text-slate-200 uppercase">
                        {target.p}
                      </span>
                    </td>
                    <td className="px-3 py-3 text-slate-300 tabular-nums">
                      {target.a ?? MISSING_VALUE}
                    </td>
                    <td className="px-3 py-3 text-slate-300">{target.cl}</td>
                    <td className="px-3 py-3">
                      <StatusBadge tone={getSharedVerdictTone(target.t)}>{target.t}</StatusBadge>
                    </td>
                    <td className="px-3 py-3 text-slate-200">{target.r}</td>
                    <td className="px-3 py-3 text-right font-semibold text-sky-300 tabular-nums">
                      {target.f !== null ? `${target.f}%` : MISSING_VALUE}
                    </td>
                    <td className="px-3 py-3 text-slate-200 tabular-nums">{target.fe}</td>
                    <td className="px-4 py-3 text-slate-300 tabular-nums">{target.co}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ScrollableTableRegion>

          <ul className="md:hidden flex flex-col gap-3">
            {payload.targets.map((target, index) => {
              const cells: Array<[string, string, boolean]> = [
                ['Best IP Role', target.r, false],
                ['Role Fit', target.f !== null ? `${target.f}%` : MISSING_VALUE, true],
                ['Deal / Fee', target.fe, false],
                ['Contract', target.co, false],
              ];
              return (
                <li
                  key={`${target.n}-${target.p}-${index}`}
                  className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 flex flex-col gap-3"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="inline-flex items-center rounded-md border border-slate-700 bg-slate-800/70 px-2 py-0.5 text-xs font-semibold text-slate-200 uppercase shrink-0">
                          {target.p}
                        </span>
                        <SectionHeading level={2} scale="section" className="text-white truncate">
                          {target.n}
                        </SectionHeading>
                      </div>
                      <p className="mt-1 text-xs text-slate-400 tabular-nums">
                        {target.cl} · Age {target.a ?? MISSING_VALUE}
                      </p>
                    </div>
                    <StatusBadge tone={getSharedVerdictTone(target.t)} className="shrink-0">
                      {target.t}
                    </StatusBadge>
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-xs">
                    {cells.map(([label, val, accent]) => (
                      <div
                        key={label}
                        className="rounded-lg border border-slate-800 bg-slate-900/50 px-3 py-2"
                      >
                        <div className="text-slate-400">{label}</div>
                        <div
                          className={`mt-0.5 font-semibold truncate tabular-nums ${accent ? 'text-sky-300' : 'text-slate-100'}`}
                        >
                          {val}
                        </div>
                      </div>
                    ))}
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </SharedModeChrome>
  );
};
