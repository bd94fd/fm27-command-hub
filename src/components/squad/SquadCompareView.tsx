import React, { useMemo, useRef, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import { ChevronDown, Plus, Search, X } from 'lucide-react';
import { useRovingTablist } from '../../hooks/useRovingTablist';
import { useSubHeaderOffset } from '../../hooks/useViewportScrollOffset';
import type { PlayerRecord } from '../../types/fm27';
import { MultiPlayerComparisonChart } from '../charts/MultiPlayerComparisonChart';
import { HeadToHeadPanel } from '../HeadToHeadPanel';
import { MobileSheetFrame } from '../MobileSheetFrame';
import { MobileViewLensPicker } from '../mobile/MobileViewLensPicker';
import { DataTable, type DataTableColumn } from '../DataTable';
import { COMPARE_ROWS, GK_COMPARE_ROWS } from './squadTableConfig';
import { formatWeeklyWage } from '../../utils/squadViewHelpers';
import { MISSING_VALUE } from '../../utils/formatting';
import { useCurrency } from '../../context/CurrencyContext';
import { buildHeadToHeadComparison } from '../../utils/headToHeadComparison';
import { buildMultiPlayerComparison } from '../../utils/playerComparisonEngine';
import {
  computeAttributeHighlight,
  groupPlayersForComparePicker,
} from '../../utils/headToHeadViewHelpers';

type UnifiedCompareTab = 'h2h' | 'charts' | 'attributes';
type PickerSlot = 'a' | 'b' | 'c' | null;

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
  { id: 'charts', label: 'Charts' },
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
  const { currencySymbol } = useCurrency();
  const [activeTab, setActiveTab] = useState<UnifiedCompareTab>('h2h');
  const compareTablist = useRovingTablist<UnifiedCompareTab>({
    items: COMPARE_TABS.map((tab) => tab.id),
    activeId: activeTab,
    onChange: setActiveTab,
    ariaLabel: 'Unified player comparison views',
  });
  const [compareCId, setCompareCId] = useState<string>('');
  const [h2hPairKey, setH2hPairKey] = useState<'ab' | 'ac' | 'bc'>('ab');
  const [pickerSlot, setPickerSlot] = useState<PickerSlot>(null);
  const [pickerQuery, setPickerQuery] = useState<string>('');

  const comparePlayerC = useMemo(
    () => (compareCId ? (players.find((p) => p.id === compareCId) ?? null) : null),
    [players, compareCId],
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
    [selectedPlayers, players],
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

  const pickerAnchorPosition = useMemo(() => {
    if (pickerSlot === 'a') return comparePlayerB?.position || comparePlayerA?.position;
    if (pickerSlot === 'b') return comparePlayerA?.position || comparePlayerB?.position;
    if (pickerSlot === 'c') return comparePlayerA?.position || comparePlayerC?.position;
    return undefined;
  }, [pickerSlot, comparePlayerA, comparePlayerB, comparePlayerC]);

  const pickerGrouped = useMemo(
    () => groupPlayersForComparePicker(players, pickerAnchorPosition, undefined, pickerQuery),
    [players, pickerAnchorPosition, pickerQuery],
  );

  const handleOpenPicker = (slot: Exclude<PickerSlot, null>) => {
    setPickerQuery('');
    setPickerSlot(slot);
  };

  const handleSelectPickerPlayer = (playerId: string) => {
    if (pickerSlot === 'a') setCompareAId(playerId);
    else if (pickerSlot === 'b') setCompareBId(playerId);
    else if (pickerSlot === 'c') setCompareCId(playerId);
    setPickerSlot(null);
    setPickerQuery('');
  };

  const handleAddThirdPlayer = () => {
    const candidate = players.find(
      (p) => p.id !== comparePlayerA?.id && p.id !== comparePlayerB?.id,
    );
    if (candidate) {
      setCompareCId(candidate.id);
    }
  };

  const activePickerId =
    pickerSlot === 'a'
      ? comparePlayerA?.id
      : pickerSlot === 'b'
        ? comparePlayerB?.id
        : comparePlayerC?.id;

  const vsHeaderRef = useRef<HTMLDivElement | null>(null);
  useSubHeaderOffset(
    'squad-compare-vs-header',
    vsHeaderRef,
    players.length >= 2,
    Boolean(comparePlayerC),
  );

  return (
    <div className="mt-3 space-y-3.5">
      {players.length < 2 ? (
        <div className="py-8 text-center text-xs text-slate-400">
          Load at least 2 players to run a side-by-side comparison.
        </div>
      ) : (
        <>
          {/* Single Sticky VS Header (replaces stacked selects & duplicate snapshot cards) */}
          <div
            ref={vsHeaderRef}
            className="sticky top-[var(--app-header-offset,0px)] desktop-shell:top-16 z-20 transition-[top] duration-200 rounded-xl border border-slate-800 bg-slate-900 p-2.5 sm:p-3 space-y-2 shadow-sm"
          >
            <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-stretch gap-2">
              {/* Player A Chip */}
              <button
                type="button"
                onClick={() => handleOpenPicker('a')}
                className="min-h-[44px] min-w-0 rounded-xl border border-emerald-500/40 bg-slate-950/60 hover:bg-slate-800 px-2.5 py-2 text-left transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-xs font-bold text-emerald-300 truncate">
                    {comparePlayerA?.name || 'Select Player A'}
                  </span>
                  <ChevronDown
                    aria-hidden="true"
                    className="h-3.5 w-3.5 text-emerald-400 shrink-0"
                  />
                </div>
                {comparePlayerA && (
                  <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 type-meta font-mono tabular-nums text-slate-300">
                    {' '}
                    <span className="text-emerald-200 font-semibold">
                      {comparePlayerA.position}
                    </span>{' '}
                    <span aria-hidden="true" className="text-slate-500">
                      ·
                    </span>{' '}
                    <span>{comparePlayerA.age > 0 ? `${comparePlayerA.age}y` : MISSING_VALUE}</span>{' '}
                    <span aria-hidden="true" className="text-slate-500">
                      ·
                    </span>{' '}
                    <span>{comparePlayerA.ability.toFixed(1)}★</span>{' '}
                    <span aria-hidden="true" className="text-slate-500">
                      ·
                    </span>{' '}
                    <span className="text-slate-200 whitespace-nowrap">
                      {formatWeeklyWage(comparePlayerA.wagePw, currencySymbol)}
                    </span>
                  </div>
                )}
                <span className="sr-only">, change Player A</span>
              </button>

              {/* Centre VS Badge + optional +3rd */}
              <div className="flex flex-col items-center justify-center gap-1 shrink-0">
                <span className="inline-flex items-center justify-center rounded-lg border border-slate-700 bg-slate-800 px-2 py-1 type-meta font-bold tracking-wider text-slate-200">
                  VS
                </span>
                {!comparePlayerC && players.length >= 3 && (
                  <button
                    type="button"
                    onClick={handleAddThirdPlayer}
                    aria-label="Add 3rd player to comparison"
                    className="min-h-[44px] desktop-shell:min-h-[26px] inline-flex items-center gap-0.5 rounded-lg border border-amber-500/35 bg-amber-500/10 px-2 type-meta font-semibold text-amber-300 hover:bg-amber-500/20 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
                  >
                    <Plus aria-hidden="true" className="h-3 w-3" />
                    3rd
                  </button>
                )}
              </div>

              {/* Player B Chip */}
              <button
                type="button"
                onClick={() => handleOpenPicker('b')}
                className="min-h-[44px] min-w-0 rounded-xl border border-sky-500/40 bg-slate-950/60 hover:bg-slate-800 px-2.5 py-2 text-left transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-xs font-bold text-sky-300 truncate">
                    {comparePlayerB?.name || 'Select Player B'}
                  </span>
                  <ChevronDown aria-hidden="true" className="h-3.5 w-3.5 text-sky-400 shrink-0" />
                </div>
                {comparePlayerB && (
                  <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 type-meta font-mono tabular-nums text-slate-300">
                    {' '}
                    <span className="text-sky-200 font-semibold">
                      {comparePlayerB.position}
                    </span>{' '}
                    <span aria-hidden="true" className="text-slate-500">
                      ·
                    </span>{' '}
                    <span>{comparePlayerB.age > 0 ? `${comparePlayerB.age}y` : MISSING_VALUE}</span>{' '}
                    <span aria-hidden="true" className="text-slate-500">
                      ·
                    </span>{' '}
                    <span>{comparePlayerB.ability.toFixed(1)}★</span>{' '}
                    <span aria-hidden="true" className="text-slate-500">
                      ·
                    </span>{' '}
                    <span className="text-slate-200 whitespace-nowrap">
                      {formatWeeklyWage(comparePlayerB.wagePw, currencySymbol)}
                    </span>
                  </div>
                )}
                <span className="sr-only">, change Player B</span>
              </button>
            </div>

            {/* Optional 3rd Player Bar */}
            {comparePlayerC && (
              <div className="flex items-center gap-2 pt-1 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => handleOpenPicker('c')}
                  className="flex-1 min-h-[44px] desktop-shell:min-h-[40px] min-w-0 flex items-center justify-between gap-2 rounded-lg border border-amber-500/40 bg-slate-950/60 hover:bg-slate-800 px-2.5 py-1.5 text-left cursor-pointer"
                >
                  <div className="min-w-0 flex items-center gap-2">
                    <span className="type-label font-bold uppercase tracking-wider text-amber-300 shrink-0">
                      3rd
                    </span>{' '}
                    <span className="text-xs font-bold text-amber-200 truncate">
                      {comparePlayerC.name}
                    </span>{' '}
                    <span className="type-meta font-mono text-slate-400 shrink-0">
                      {comparePlayerC.position} <span aria-hidden="true">·</span>{' '}
                      {comparePlayerC.ability.toFixed(1)}★ <span aria-hidden="true">·</span>{' '}
                      {formatWeeklyWage(comparePlayerC.wagePw, currencySymbol)}
                    </span>
                  </div>
                  <ChevronDown aria-hidden="true" className="h-3.5 w-3.5 text-amber-400 shrink-0" />
                  <span className="sr-only">, change Player C</span>
                </button>
                <button
                  type="button"
                  aria-label="Remove third player"
                  onClick={() => {
                    setCompareCId('');
                    setH2hPairKey('ab');
                  }}
                  className="min-h-[44px] desktop-shell:min-h-[40px] inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 type-meta font-semibold text-slate-300 hover:text-white cursor-pointer"
                >
                  <X aria-hidden="true" className="h-3.5 w-3.5" />
                  Remove
                </button>
              </div>
            )}
          </div>

          {comparePlayerA && comparePlayerB && (
            <>
              <MobileViewLensPicker
                options={COMPARE_TABS}
                activeId={activeTab}
                onChange={setActiveTab}
                prefix="View"
                dialogTitle="Player Comparison View"
                className="desktop-shell:hidden w-full"
              />
              {/* Streamlined 3-Tab Switcher (Head-to-Head · Charts · Attributes) */}
              <div
                {...compareTablist.getTablistProps()}
                className="hidden desktop-shell:grid grid-cols-3 gap-1 rounded-xl border border-slate-800 bg-slate-900 p-1"
              >
                {COMPARE_TABS.map((tab, index) => {
                  const isActive = activeTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      {...compareTablist.getTabProps(tab.id, index)}
                      className={`min-h-[44px] desktop-shell:min-h-[36px] px-3 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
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

              {/* HEAD-TO-HEAD TAB */}
              {activeTab === 'h2h' && h2hModel && (
                <div {...compareTablist.getPanelProps('h2h')} className="space-y-3">
                  {comparePlayerC && (
                    <div
                      role="group"
                      aria-label="Choose pair for head-to-head"
                      className="flex flex-wrap items-center gap-1.5 type-meta"
                    >
                      <span className="text-slate-400 font-semibold uppercase tracking-wider mr-1">
                        Matchup:
                      </span>
                      {(
                        [
                          {
                            id: 'ab',
                            label: `${comparePlayerA.name.split(' ').slice(-1)[0]} vs ${comparePlayerB.name.split(' ').slice(-1)[0]}`,
                          },
                          {
                            id: 'ac',
                            label: `${comparePlayerA.name.split(' ').slice(-1)[0]} vs ${comparePlayerC.name.split(' ').slice(-1)[0]}`,
                          },
                          {
                            id: 'bc',
                            label: `${comparePlayerB.name.split(' ').slice(-1)[0]} vs ${comparePlayerC.name.split(' ').slice(-1)[0]}`,
                          },
                        ] as const
                      ).map((pair) => (
                        <button
                          key={pair.id}
                          type="button"
                          aria-pressed={h2hPairKey === pair.id}
                          onClick={() => setH2hPairKey(pair.id)}
                          className={`min-h-[44px] desktop-shell:min-h-[36px] px-2.5 rounded-lg border font-semibold cursor-pointer transition ${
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
                  <HeadToHeadPanel
                    model={h2hModel}
                    hideSnapshotCards
                    headingLevel={2}
                    onAskAnalyst={onAskAnalyst}
                  />
                </div>
              )}

              {/* CHARTS TAB (unified Radar / Pizza % / Bars toggle inside the card) */}
              {activeTab === 'charts' && (
                <div
                  {...compareTablist.getPanelProps('charts')}
                  className="rounded-xl border border-slate-800 bg-slate-950/60 p-3.5 sm:p-4"
                >
                  <MultiPlayerComparisonChart
                    dataset={multiDataset}
                    initialMode="radar"
                    size={280}
                  />
                </div>
              )}

              {/* ATTRIBUTES TABLE TAB (GK-aware, highlights meaningful >= 2 gaps) */}
              {activeTab === 'attributes' && (
                <div {...compareTablist.getPanelProps('attributes')}>
                  <DataTable
                    label="Player attributes comparison"
                    rows={attributeRows}
                    getRowKey={(row) => row.key}
                    dense
                    containerClassName="rounded-xl border border-slate-800 bg-slate-950/60 overflow-x-auto overflow-y-auto max-h-[70vh] min-w-0"
                    tableClassName="w-full text-xs border-collapse"
                    tbodyClassName="divide-y divide-slate-800"
                    columns={
                      [
                        {
                          id: 'attribute',
                          header: 'Attribute',
                          align: 'left',
                          cellClassName: 'font-sans text-slate-300',
                          render: (row) => row.label,
                        },
                        {
                          id: 'player-a',
                          header: (
                            <span className="inline-block text-emerald-300 max-w-[92px] sm:max-w-none truncate align-bottom">
                              {comparePlayerA.name}
                            </span>
                          ),
                          align: 'right',
                          cellClassName: (row) => {
                            const va = Number(comparePlayerA.attributes?.[row.key] ?? 0);
                            const vb = Number(comparePlayerB.attributes?.[row.key] ?? 0);
                            const highlight = computeAttributeHighlight(va, vb);
                            return `font-semibold ${
                              highlight === 'left'
                                ? 'text-emerald-300 bg-emerald-500/10 rounded-l'
                                : 'text-slate-200'
                            }`;
                          },
                          render: (row) => {
                            const va = Number(comparePlayerA.attributes?.[row.key] ?? 0);
                            return va > 0 ? va : '--';
                          },
                        },
                        {
                          id: 'player-b',
                          header: (
                            <span className="inline-block text-sky-300 max-w-[92px] sm:max-w-none truncate align-bottom">
                              {comparePlayerB.name}
                            </span>
                          ),
                          align: 'right',
                          cellClassName: (row) => {
                            const va = Number(comparePlayerA.attributes?.[row.key] ?? 0);
                            const vb = Number(comparePlayerB.attributes?.[row.key] ?? 0);
                            const highlight = computeAttributeHighlight(va, vb);
                            return `font-semibold ${
                              highlight === 'right'
                                ? 'text-sky-300 bg-sky-500/10 rounded-r'
                                : 'text-slate-200'
                            }`;
                          },
                          render: (row) => {
                            const vb = Number(comparePlayerB.attributes?.[row.key] ?? 0);
                            return vb > 0 ? vb : '--';
                          },
                        },
                        ...(comparePlayerC
                          ? [
                              {
                                id: 'player-c',
                                header: (
                                  <span className="inline-block text-amber-300 max-w-[92px] sm:max-w-none truncate align-bottom">
                                    {comparePlayerC.name}
                                  </span>
                                ),
                                align: 'right' as const,
                                cellClassName: 'text-amber-300 font-semibold',
                                render: (row: (typeof attributeRows)[number]) => {
                                  const vc = Number(comparePlayerC.attributes?.[row.key] ?? 0);
                                  return vc > 0 ? vc : '--';
                                },
                              },
                            ]
                          : [
                              {
                                id: 'delta',
                                header: 'Delta',
                                align: 'right' as const,
                                cellClassName: (row: (typeof attributeRows)[number]) => {
                                  const va = Number(comparePlayerA.attributes?.[row.key] ?? 0);
                                  const vb = Number(comparePlayerB.attributes?.[row.key] ?? 0);
                                  const highlight = computeAttributeHighlight(va, vb);
                                  return `font-bold ${
                                    highlight === 'left'
                                      ? 'text-emerald-400'
                                      : highlight === 'right'
                                        ? 'text-sky-400'
                                        : 'text-slate-500'
                                  }`;
                                },
                                render: (row: (typeof attributeRows)[number]) => {
                                  const va = Number(comparePlayerA.attributes?.[row.key] ?? 0);
                                  const vb = Number(comparePlayerB.attributes?.[row.key] ?? 0);
                                  const diff = va - vb;
                                  return va > 0 && vb > 0 ? (diff > 0 ? `+${diff}` : diff) : '--';
                                },
                              },
                            ]),
                      ] satisfies DataTableColumn<(typeof attributeRows)[number]>[]
                    }
                  />
                </div>
              )}
            </>
          )}

          {/* Searchable Same-Position-First Player Picker Sheet */}
          <MobileSheetFrame
            isOpen={pickerSlot !== null}
            onClose={() => setPickerSlot(null)}
            ariaLabel={`Select Player ${pickerSlot ? pickerSlot.toUpperCase() : ''}`}
            closeAriaLabel="Close player picker"
            maxWidthClass="sm:max-w-md"
            bodyClassName="p-3.5 space-y-3"
            header={
              <div className="min-w-0">
                <div className="type-label font-semibold uppercase tracking-wider text-emerald-400">
                  Switch Comparison Player
                </div>
                <h3 className="text-sm font-bold text-white">
                  Choose Player {pickerSlot ? pickerSlot.toUpperCase() : ''}
                </h3>
              </div>
            }
          >
            <div className="relative">
              <Search
                aria-hidden="true"
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400"
              />
              <input
                type="search"
                value={pickerQuery}
                onChange={(e) => setPickerQuery(e.target.value)}
                placeholder="Search by name or position..."
                aria-label="Search squad players"
                className="w-full min-h-[44px] rounded-xl border border-slate-700 bg-slate-950 pl-9 pr-3 text-xs text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>

            {pickerGrouped.samePosition.length > 0 && (
              <div className="space-y-1.5">
                <div className="type-label font-bold uppercase tracking-wider text-emerald-300 px-1">
                  Same Position ({pickerGrouped.samePosition.length})
                </div>
                <div className="space-y-1">
                  {pickerGrouped.samePosition.map((p) => {
                    const isSelected = p.id === activePickerId;
                    return (
                      <button
                        key={`same-${p.id}`}
                        type="button"
                        onClick={() => handleSelectPickerPlayer(p.id)}
                        className={`w-full min-h-[44px] flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left transition cursor-pointer ${
                          isSelected
                            ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-100'
                            : 'border-slate-800 bg-slate-900 hover:bg-slate-800 text-slate-100'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-bold truncate">{p.name}</div>
                          <div className="type-meta font-mono text-slate-400">
                            {p.position} · {p.age > 0 ? `${p.age}y` : MISSING_VALUE} ·{' '}
                            {formatWeeklyWage(p.wagePw, currencySymbol)}
                          </div>
                        </div>
                        <span className="text-xs font-mono font-bold text-amber-300 shrink-0">
                          {p.ability.toFixed(1)}★
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {pickerGrouped.others.length > 0 && (
              <div className="space-y-1.5">
                <div className="type-label font-bold uppercase tracking-wider text-slate-400 px-1">
                  Rest of Squad ({pickerGrouped.others.length})
                </div>
                <div className="space-y-1">
                  {pickerGrouped.others.map((p) => {
                    const isSelected = p.id === activePickerId;
                    return (
                      <button
                        key={`other-${p.id}`}
                        type="button"
                        onClick={() => handleSelectPickerPlayer(p.id)}
                        className={`w-full min-h-[44px] flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left transition cursor-pointer ${
                          isSelected
                            ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-100'
                            : 'border-slate-800 bg-slate-900 hover:bg-slate-800 text-slate-100'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-bold truncate">{p.name}</div>
                          <div className="type-meta font-mono text-slate-400">
                            {p.position} · {p.age > 0 ? `${p.age}y` : MISSING_VALUE} ·{' '}
                            {formatWeeklyWage(p.wagePw, currencySymbol)}
                          </div>
                        </div>
                        <span className="text-xs font-mono font-bold text-amber-300 shrink-0">
                          {p.ability.toFixed(1)}★
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {pickerGrouped.samePosition.length === 0 && pickerGrouped.others.length === 0 && (
              <div className="py-6 text-center text-xs text-slate-400">
                No matching players found.
              </div>
            )}
          </MobileSheetFrame>
        </>
      )}
    </div>
  );
};
