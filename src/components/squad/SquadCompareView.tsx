import React, { useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import { GitCompare } from 'lucide-react';
import type { PlayerRecord } from '../../types/fm27';
import { AttributeRadarChart } from '../charts/PlayerRadarAndPizzaCharts';
import { HeadToHeadCompareModal } from '../HeadToHeadCompareModal';
import { COMPARE_ROWS } from './squadTableConfig';
import { formatWeeklyWage } from '../../utils/squadViewHelpers';

interface SquadCompareViewProps {
  players: PlayerRecord[];
  comparePlayerA: PlayerRecord | null;
  comparePlayerB: PlayerRecord | null;
  setCompareAId: Dispatch<SetStateAction<string>>;
  setCompareBId: Dispatch<SetStateAction<string>>;
  onAskAnalyst?: (prompt: string) => void;
}

export const SquadCompareView: React.FC<SquadCompareViewProps> = ({
  players,
  comparePlayerA,
  comparePlayerB,
  setCompareAId,
  setCompareBId,
  onAskAnalyst,
}) => {
  const [h2hOpen, setH2hOpen] = useState(false);

  return (
    <div className="mt-4 space-y-5">
      {players.length < 2 ? (
        <div className="py-8 text-center text-xs text-slate-400">
          Load at least 2 players to run a side-by-side radar comparison.
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="min-w-0 space-y-1">
              <label className="block text-micro font-semibold uppercase tracking-wider text-emerald-400">
                Player A (Emerald)
              </label>
              <select
                aria-label="Select Player A to compare"
                value={comparePlayerA?.id || ''}
                onChange={(e) => setCompareAId(e.target.value)}
                className="w-full min-h-[44px] sm:min-h-[38px] px-3 py-2 text-xs bg-slate-950 border border-emerald-500/40 rounded-lg text-slate-100"
              >
                {players.map((p) => (
                  <option key={`a-${p.id}`} value={p.id}>
                    {p.name} ({p.position}, {p.ability.toFixed(1)}★)
                  </option>
                ))}
              </select>
              {comparePlayerA && (
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 px-0.5 text-2xs font-mono tabular-nums text-slate-400">
                  <span className="text-emerald-300 font-semibold">{comparePlayerA.position}</span>
                  <span>·</span>
                  <span>{comparePlayerA.ability.toFixed(1)}★</span>
                  <span>·</span>
                  <span className="text-slate-200 whitespace-nowrap">
                    {formatWeeklyWage(comparePlayerA.wagePw)}
                  </span>
                </div>
              )}
            </div>
            <div className="min-w-0 space-y-1">
              <label className="block text-micro font-semibold uppercase tracking-wider text-sky-400">
                Player B (Sky Blue)
              </label>
              <select
                aria-label="Select Player B to compare"
                value={comparePlayerB?.id || ''}
                onChange={(e) => setCompareBId(e.target.value)}
                className="w-full min-h-[44px] sm:min-h-[38px] px-3 py-2 text-xs bg-slate-950 border border-sky-500/40 rounded-lg text-slate-100"
              >
                {players.map((p) => (
                  <option key={`b-${p.id}`} value={p.id}>
                    {p.name} ({p.position}, {p.ability.toFixed(1)}★)
                  </option>
                ))}
              </select>
              {comparePlayerB && (
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 px-0.5 text-2xs font-mono tabular-nums text-slate-400">
                  <span className="text-sky-300 font-semibold">{comparePlayerB.position}</span>
                  <span>·</span>
                  <span>{comparePlayerB.ability.toFixed(1)}★</span>
                  <span>·</span>
                  <span className="text-slate-200 whitespace-nowrap">
                    {formatWeeklyWage(comparePlayerB.wagePw)}
                  </span>
                </div>
              )}
            </div>
          </div>

          {comparePlayerA && comparePlayerB && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950/60 px-3.5 py-2.5">
                <div className="text-2xs text-slate-300">
                  See visible role fit, real per-90 output, and automatic{' '}
                  <strong className="text-white">Who Has the Edge</strong> callouts on one mobile card.
                </div>
                <button
                  type="button"
                  onClick={() => setH2hOpen(true)}
                  className="min-h-[44px] sm:min-h-[36px] inline-flex items-center gap-1.5 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 px-3.5 text-xs font-semibold text-emerald-200 transition cursor-pointer shrink-0"
                >
                  <GitCompare className="h-3.5 w-3.5 shrink-0" />
                  Visual Head-to-Head
                </button>
              </div>

              <HeadToHeadCompareModal
                isOpen={h2hOpen}
                leftPlayer={comparePlayerA}
                rightPlayer={comparePlayerB}
                onClose={() => setH2hOpen(false)}
                onAskAnalyst={onAskAnalyst}
              />

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-6 items-start">
              <div className="lg:col-span-5 rounded-xl border border-slate-800 bg-slate-950/60 p-3 sm:p-4 flex justify-center min-w-0">
                <AttributeRadarChart
                  player={comparePlayerA}
                  comparePlayer={comparePlayerB}
                  size={280}
                />
              </div>
              <div className="lg:col-span-7 rounded-xl border border-slate-800 bg-slate-950/60 p-3 sm:p-4 overflow-x-auto min-w-0">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-slate-800 text-slate-400">
                      <th className="py-2 pr-2 text-left">Attribute</th>
                      <th className="py-2 px-1.5 text-right text-emerald-300 max-w-[92px] sm:max-w-none truncate">
                        {comparePlayerA.name}
                      </th>
                      <th className="py-2 px-1.5 text-right text-sky-300 max-w-[92px] sm:max-w-none truncate">
                        {comparePlayerB.name}
                      </th>
                      <th className="py-2 pl-1.5 text-right whitespace-nowrap">Delta</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70 font-mono">
                    {COMPARE_ROWS.map((row) => {
                      const va = Number(comparePlayerA.attributes?.[row.key] ?? 10);
                      const vb = Number(comparePlayerB.attributes?.[row.key] ?? 10);
                      const diff = va - vb;
                      return (
                        <tr key={row.key}>
                          <td className="py-1.5 font-sans text-slate-300">
                            {row.label}
                          </td>
                          <td className="py-1.5 text-right text-emerald-300 font-semibold">
                            {va}
                          </td>
                          <td className="py-1.5 text-right text-sky-300 font-semibold">
                            {vb}
                          </td>
                          <td
                            className={`py-1.5 text-right font-bold ${
                              diff > 0
                                ? 'text-emerald-400'
                                : diff < 0
                                  ? 'text-rose-400'
                                  : 'text-slate-500'
                            }`}
                          >
                            {diff > 0 ? `+${diff}` : diff}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
};
