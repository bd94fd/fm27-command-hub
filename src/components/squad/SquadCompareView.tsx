import React, { useMemo, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import { Plus, X } from 'lucide-react';
import type { PlayerRecord } from '../../types/fm27';
import { MultiPlayerComparisonChart } from '../charts/MultiPlayerComparisonChart';
import { HeadToHeadPanel } from '../HeadToHeadPanel';
import { COMPARE_ROWS, GK_COMPARE_ROWS } from './squadTableConfig';
import { formatWeeklyWage } from '../../utils/squadViewHelpers';
import { buildHeadToHeadComparison } from '../../utils/headToHeadComparison';
import {
  buildMultiPlayerComparison,
  type ComparisonChartMode,
} from '../../utils/playerComparisonEngine';

type UnifiedCompareTab = 'h2h' | ComparisonChartMode | 'attributes';

interface SquadCompareViewProps {
  players: PlayerRecord[];
  comparePlayerA: PlayerRecord | null;
  comparePlayerB: PlayerRecord | null;
  setCompareAId: Dispatch<SetStateAction<string>>;
  setCompareBId: Dispatch<SetStateAction<string>>;
  onAskAnalyst?: (prompt: string) => void;
}

const COMPARE_TABS: readonly { id: UnifiedCompareTab; label: string }[] = [
  { id: 'h2h', label: 'Head-to-Head' },
  { id: 'radar', label: 'Radar' },
  { id: 'pizza', label: 'Pizza %' },
  { id: 'bars', label: 'Bars' },
  { id: 'attributes', label: 'Attributes' },
];

export const SquadCompareView: React.FC<SquadCompareViewProps> = ({
  players,
  comparePlayerA,
  comparePlayerB,
  setCompareAId,
  setCompareBId,
  onAskAnalyst,
}) => {
  const [activeTab, setActiveTab] = useState<UnifiedCompareTab>('h2h');
  const [compareCId, setCompareCId] = useState<string>('');
  const [h2hPairKey, setH2hPairKey] = useState<'ab' | 'ac' | 'bc'>('ab');

  const comparePlayerC = useMemo(
    () => (compareCId ? players.find((p) => p.id === compareCId) ?? null : null),
    [players, compareCId]
  );

  const selectedPlayers = useMemo(() => {
    const list: PlayerRecord[] = [];
    if (comparePlayerA) list.push(comparePlayerA);
    if (comparePlayerB && comparePlayerB.id !== comparePlayerA?.id) {
      list.push(comparePlayerB);
    }
    if (
      comparePlayerC &&
      comparePlayerC.id !== comparePlayerA?.id &&
      comparePlayerC.id !== comparePlayerB?.id
    ) {
      list.push(comparePlayerC);
    }
    return list;
  }, [comparePlayerA, comparePlayerB, comparePlayerC]);

  const multiDataset = useMemo(
    () => buildMultiPlayerComparison(selectedPlayers, players),
    [selectedPlayers, players]
  );

  const h2hPair = useMemo<[PlayerRecord, PlayerRecord] | null>(() => {
    if (!comparePlayerA || !comparePlayerB) return null;
    if (comparePlayerC) {
      if (h2hPairKey === 'ac') return [comparePlayerA, comparePlayerC];
      if (h2hPairKey === 'bc') return [comparePlayerB, comparePlayerC];
    }
    return [comparePlayerA, comparePlayerB];
  }, [comparePlayerA, comparePlayerB, comparePlayerC, h2hPairKey]);

  const h2hModel = useMemo(() => {
    if (!h2hPair) return null;
    return buildHeadToHeadComparison(h2hPair[0], h2hPair[1]);
  }, [h2hPair]);

  const attributeRows = multiDataset.isGk ? GK_COMPARE_ROWS : COMPARE_ROWS;

  const handleAddThirdPlayer = () => {
    const candidate = players.find(
      (p) => p.id !== comparePlayerA?.id && p.id !== comparePlayerB?.id
    );
    if (candidate) {
      setCompareCId(candidate.id);
    }
  };

  return (
    <div className="mt-4 space-y-4">
      {players.length < 2 ? (
        <div className="py-8 text-center text-xs text-slate-400">
          Load at least 2 players to run a side-by-side comparison.
        </div>
      ) : (
        <>
          {/* Player Pickers (2 players default + optional 3rd player) */}
          <div
            className={`grid grid-cols-1 gap-3 ${
              comparePlayerC ? 'sm:grid-cols-3' : 'sm:grid-cols-2'
            }`}
          >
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
              <div className="flex items-center justify-between gap-2">
                <label className="block text-micro font-semibold uppercase tracking-wider text-sky-400">
                  Player B (Sky Blue)
                </label>
                {!comparePlayerC && players.length >= 3 && (
                  <button
                    type="button"
                    onClick={handleAddThirdPlayer}
                    className="min-h-[36px] sm:min-h-[28px] inline-flex items-center gap-1 rounded-lg border border-amber-500/35 bg-amber-500/10 px-2.5 text-2xs font-semibold text-amber-300 hover:bg-amber-500/20 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
                  >
                    <Plus aria-hidden="true" className="h-3 w-3" />
                    3rd Player
                  </button>
                )}
              </div>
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

            {comparePlayerC && (
              <div className="min-w-0 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <label className="block text-micro font-semibold uppercase tracking-wider text-amber-400">
                    Player C (Amber)
                  </label>
                  <button
                    type="button"
                    aria-label="Remove third player"
                    onClick={() => {
                      setCompareCId('');
                      setH2hPairKey('ab');
                    }}
                    className="min-h-[36px] sm:min-h-[28px] inline-flex items-center gap-0.5 rounded-lg border border-slate-700 bg-slate-800 px-2.5 text-2xs font-semibold text-slate-300 hover:text-white cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                  >
                    <X aria-hidden="true" className="h-3 w-3" />
                    Remove
                  </button>
                </div>
                <select
                  aria-label="Select Player C to compare"
                  value={comparePlayerC.id}
                  onChange={(e) => setCompareCId(e.target.value)}
                  className="w-full min-h-[44px] sm:min-h-[38px] px-3 py-2 text-xs bg-slate-950 border border-amber-500/40 rounded-lg text-slate-100"
                >
                  {players.map((p) => (
                    <option key={`c-${p.id}`} value={p.id}>
                      {p.name} ({p.position}, {p.ability.toFixed(1)}★)
                    </option>
                  ))}
                </select>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 px-0.5 text-2xs font-mono tabular-nums text-slate-400">
                  <span className="text-amber-300 font-semibold">{comparePlayerC.position}</span>
                  <span>·</span>
                  <span>{comparePlayerC.ability.toFixed(1)}★</span>
                  <span>·</span>
                  <span className="text-slate-200 whitespace-nowrap">
                    {formatWeeklyWage(comparePlayerC.wagePw)}
                  </span>
                </div>
              </div>
            )}
          </div>

          {comparePlayerA && comparePlayerB && (
            <>
              {/* Unified Compare Mode Switcher (Head-to-Head · Radar · Pizza % · Bars · Attributes) */}
              <div
                role="tablist"
                aria-label="Unified player comparison views"
                className="flex flex-nowrap overflow-x-auto no-scrollbar mobile-strip-fade sm:flex-wrap items-center gap-1 rounded-xl border border-slate-800 bg-slate-950/85 p-1"
              >
                {COMPARE_TABS.map((tab) => {
                  const isActive = activeTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={isActive}
                      onClick={() => setActiveTab(tab.id)}
                      className={`min-h-[40px] sm:min-h-[36px] px-3 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                        isActive
                          ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                          : 'text-slate-400 hover:text-slate-200 border border-transparent'
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>

              {/* HEAD-TO-HEAD TAB (Inline Visual Head-to-Head: Edge, Role Fit, Per-90, Ask Analyst) */}
              {activeTab === 'h2h' && h2hModel && (
                <div className="space-y-3">
                  {comparePlayerC && (
                    <div
                      role="group"
                      aria-label="Choose pair for head-to-head"
                      className="flex flex-wrap items-center gap-1.5 text-2xs"
                    >
                      <span className="text-slate-400 font-semibold uppercase tracking-wider mr-1">
                        Matchup:
                      </span>
                      {(
                        [
                          { id: 'ab', label: `${comparePlayerA.name.split(' ').slice(-1)[0]} vs ${comparePlayerB.name.split(' ').slice(-1)[0]}` },
                          { id: 'ac', label: `${comparePlayerA.name.split(' ').slice(-1)[0]} vs ${comparePlayerC.name.split(' ').slice(-1)[0]}` },
                          { id: 'bc', label: `${comparePlayerB.name.split(' ').slice(-1)[0]} vs ${comparePlayerC.name.split(' ').slice(-1)[0]}` },
                        ] as const
                      ).map((pair) => (
                        <button
                          key={pair.id}
                          type="button"
                          aria-pressed={h2hPairKey === pair.id}
                          onClick={() => setH2hPairKey(pair.id)}
                          className={`min-h-[36px] px-2.5 rounded-lg border font-semibold cursor-pointer transition ${
                            h2hPairKey === pair.id
                              ? 'bg-emerald-500/20 border-emerald-500/40 text-emerald-200'
                              : 'bg-slate-900 border-slate-700 text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          {pair.label}
                        </button>
                      ))}
                    </div>
                  )}
                  <HeadToHeadPanel model={h2hModel} onAskAnalyst={onAskAnalyst} />
                </div>
              )}

              {/* RADAR / PIZZA % / BARS TABS (GK-aware multi-player visuals) */}
              {(activeTab === 'radar' || activeTab === 'pizza' || activeTab === 'bars') && (
                <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3.5 sm:p-4">
                  <MultiPlayerComparisonChart
                    dataset={multiDataset}
                    controlledMode={activeTab}
                    size={280}
                  />
                </div>
              )}

              {/* ATTRIBUTES TABLE TAB (GK-aware side-by-side table) */}
              {activeTab === 'attributes' && (
                <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3 sm:p-4 overflow-x-auto min-w-0">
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
                        {comparePlayerC && (
                          <th className="py-2 px-1.5 text-right text-amber-300 max-w-[92px] sm:max-w-none truncate">
                            {comparePlayerC.name}
                          </th>
                        )}
                        {!comparePlayerC && (
                          <th className="py-2 pl-1.5 text-right whitespace-nowrap">Delta</th>
                        )}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/70 font-mono tabular-nums">
                      {attributeRows.map((row) => {
                        const va = Number(comparePlayerA.attributes?.[row.key] ?? 0);
                        const vb = Number(comparePlayerB.attributes?.[row.key] ?? 0);
                        const vc = comparePlayerC
                          ? Number(comparePlayerC.attributes?.[row.key] ?? 0)
                          : null;
                        const diff = va - vb;
                        return (
                          <tr key={row.key}>
                            <td className="py-1.5 font-sans text-slate-300">
                              {row.label}
                            </td>
                            <td className="py-1.5 text-right text-emerald-300 font-semibold">
                              {va > 0 ? va : '--'}
                            </td>
                            <td className="py-1.5 text-right text-sky-300 font-semibold">
                              {vb > 0 ? vb : '--'}
                            </td>
                            {comparePlayerC && (
                              <td className="py-1.5 text-right text-amber-300 font-semibold">
                                {vc && vc > 0 ? vc : '--'}
                              </td>
                            )}
                            {!comparePlayerC && (
                              <td
                                className={`py-1.5 text-right font-bold ${
                                  diff > 0
                                    ? 'text-emerald-400'
                                    : diff < 0
                                      ? 'text-rose-400'
                                      : 'text-slate-500'
                                }`}
                              >
                                {va > 0 && vb > 0 ? (diff > 0 ? `+${diff}` : diff) : '--'}
                              </td>
                            )}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
};
