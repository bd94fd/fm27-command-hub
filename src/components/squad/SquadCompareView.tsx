import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Plus, Search, X } from 'lucide-react';
import { useRovingTablist } from '../../hooks/useRovingTablist';
import { useInlineFocusHandoff } from '../../hooks/useInlineFocusHandoff';
import { useSubHeaderOffset } from '../../hooks/useViewportScrollOffset';
import type { PlayerRecord } from '../../types/fm27';
import type { RecruitmentTarget } from '../../types/fmSave';
import { MultiPlayerComparisonChart } from '../charts/MultiPlayerComparisonChart';
import { HeadToHeadPanel } from '../HeadToHeadPanel';
import { MobileSheetFrame } from '../MobileSheetFrame';
import { ToggleButton } from '../ToggleButton';
import { FilterResultsStatus } from '../ui/FilterResultsStatus';
import { SectionHeading } from '../ui/SectionHeading';
import { MobileViewLensPicker } from '../mobile/MobileViewLensPicker';
import { DataTable, type DataTableColumn } from '../DataTable';
import { COMPARE_ROWS, GK_COMPARE_ROWS } from './squadTableConfig';
import { MISSING_VALUE, formatWeeklyWage } from '../../utils/formatting';
import { useCurrency } from '../../context/CurrencyContext';
import {
  useOptionalCompareTrayActions,
  useOptionalCompareTrayTargets,
} from '../../context/CompareTrayContext';
import { removeCompareTrayIndex, replaceCompareTraySlot } from '../../utils/compareTray';
import {
  buildHeadToHeadComparison,
  resolveCompareTrayComparable,
} from '../../utils/headToHeadComparison';
import {
  extractComparisonAttributes,
  isPlayerRecord,
  resolveComparisonAge,
  resolveComparisonPosition,
  resolveComparisonWagePw,
} from '../../utils/comparisonPlayerNormalizer';
import {
  buildCompareTargetFromSquadPlayer,
  findTopSeniorStarterForPosition,
  resolveSquadPlayerUid,
} from '../../utils/recruitmentHelpers';
import { buildMultiPlayerComparison } from '../../utils/playerComparisonEngine';
import {
  computeAttributeHighlight,
  computeMultiAttributeLeader,
  groupPlayersForComparePicker,
} from '../../utils/headToHeadViewHelpers';
import { captureEvent, type AnalystPromptSourceValue } from '../../utils/telemetry';

type UnifiedCompareTab = 'h2h' | 'charts' | 'attributes';
type PickerSlot = 'a' | 'b' | 'c' | null;
type ComparablePlayer = PlayerRecord | RecruitmentTarget;

interface SquadCompareViewProps {
  players: PlayerRecord[];
  clubName?: string;
  onAskAnalyst?: (prompt: string, source?: AnalystPromptSourceValue) => void;
}

const COMPARE_TABS: readonly { id: UnifiedCompareTab; label: string }[] = [
  { id: 'h2h', label: 'Head-to-Head' },
  { id: 'charts', label: 'Charts' },
  { id: 'attributes', label: 'Attributes' },
];

function isSameComparable(a: ComparablePlayer | null, b: ComparablePlayer | null): boolean {
  if (!a || !b) return false;
  if (a === b) return true;
  if (isPlayerRecord(a) && isPlayerRecord(b)) return a.id === b.id;
  const uidA = isPlayerRecord(a) ? resolveSquadPlayerUid(a) : a.uid;
  const uidB = isPlayerRecord(b) ? resolveSquadPlayerUid(b) : b.uid;
  return uidA > 0 && uidA === uidB;
}

function toCompareTrayTarget(entry: ComparablePlayer, clubName?: string): RecruitmentTarget {
  return isPlayerRecord(entry) ? buildCompareTargetFromSquadPlayer(entry, clubName) : entry;
}

export const SquadCompareView: React.FC<SquadCompareViewProps> = ({
  players,
  clubName,
  onAskAnalyst,
}) => {
  const { currencySymbol } = useCurrency();
  const compareTrayTargets = useOptionalCompareTrayTargets();
  const compareTrayActions = useOptionalCompareTrayActions();
  const hasCompareTray = compareTrayTargets !== null && compareTrayActions !== null;
  const [activeTab, setActiveTab] = useState<UnifiedCompareTab>('h2h');
  const handleTabChange = (nextTab: UnifiedCompareTab) => {
    if (nextTab === activeTab) return;
    setActiveTab(nextTab);
    captureEvent('compare_view_tab_changed', {
      surface: 'squad_compare',
      tab: nextTab,
    });
  };
  const compareTablist = useRovingTablist<UnifiedCompareTab>({
    items: COMPARE_TABS.map((tab) => tab.id),
    activeId: activeTab,
    onChange: handleTabChange,
    ariaLabel: 'Unified player comparison views',
  });
  const [compareCId, setCompareCId] = useState<string>('');
  const [h2hPairKey, setH2hPairKey] = useState<'ab' | 'ac' | 'bc'>('ab');
  const [pickerSlot, setPickerSlot] = useState<PickerSlot>(null);
  const [pickerQuery, setPickerQuery] = useState<string>('');

  const trayEntries = useMemo<ComparablePlayer[]>(() => {
    if (!compareTrayTargets || compareTrayTargets.length === 0) return [];
    return compareTrayTargets.map((entry) => resolveCompareTrayComparable(entry, players));
  }, [compareTrayTargets, players]);

  const defaultPlayerA = useMemo(() => players[0] ?? null, [players]);

  const defaultPlayerB = useMemo(
    () => players.find((p) => !isSameComparable(p, defaultPlayerA)) ?? null,
    [players, defaultPlayerA],
  );

  const localComparePlayerC = useMemo(
    () => (compareCId ? (players.find((p) => p.id === compareCId) ?? null) : null),
    [players, compareCId],
  );

  const comparePlayerA: ComparablePlayer | null =
    trayEntries.length > 0 ? trayEntries[0] : defaultPlayerA;

  const comparePlayerB: ComparablePlayer | null = useMemo(() => {
    if (trayEntries.length >= 2) {
      return trayEntries[1];
    }
    if (trayEntries.length === 1) {
      const only = trayEntries[0];
      const primaryPos = resolveComparisonPosition(only, '');
      const topStarter = primaryPos ? findTopSeniorStarterForPosition(primaryPos, players) : null;
      if (topStarter && !isSameComparable(topStarter, only)) {
        return topStarter;
      }
      return players.find((p) => !isSameComparable(p, only)) ?? null;
    }
    return defaultPlayerB;
  }, [trayEntries, players, defaultPlayerB]);

  const comparePlayerC: ComparablePlayer | null =
    trayEntries.length >= 3 ? trayEntries[2] : hasCompareTray ? null : localComparePlayerC;

  const selectedPlayers = useMemo(() => {
    const list: ComparablePlayer[] = [];
    if (comparePlayerA) list.push(comparePlayerA);
    if (comparePlayerB && !isSameComparable(comparePlayerB, comparePlayerA)) {
      list.push(comparePlayerB);
    }
    if (
      comparePlayerC &&
      !isSameComparable(comparePlayerC, comparePlayerA) &&
      !isSameComparable(comparePlayerC, comparePlayerB)
    ) {
      list.push(comparePlayerC);
    }
    return list;
  }, [comparePlayerA, comparePlayerB, comparePlayerC]);

  const multiDataset = useMemo(
    () => buildMultiPlayerComparison(selectedPlayers, players),
    [selectedPlayers, players],
  );

  const h2hPair = useMemo<[ComparablePlayer, ComparablePlayer] | null>(() => {
    if (!comparePlayerA || !comparePlayerB) return null;
    if (comparePlayerC) {
      if (h2hPairKey === 'ac') return [comparePlayerA, comparePlayerC];
      if (h2hPairKey === 'bc') return [comparePlayerB, comparePlayerC];
    }
    return [comparePlayerA, comparePlayerB];
  }, [comparePlayerA, comparePlayerB, comparePlayerC, h2hPairKey]);

  const h2hModel = useMemo(() => {
    if (!h2hPair) return null;
    return buildHeadToHeadComparison(h2hPair[0], h2hPair[1], currencySymbol);
  }, [h2hPair, currencySymbol]);

  const attributesA = useMemo(
    () => (comparePlayerA ? extractComparisonAttributes(comparePlayerA) : {}),
    [comparePlayerA],
  );
  const attributesB = useMemo(
    () => (comparePlayerB ? extractComparisonAttributes(comparePlayerB) : {}),
    [comparePlayerB],
  );
  const attributesC = useMemo(
    () => (comparePlayerC ? extractComparisonAttributes(comparePlayerC) : {}),
    [comparePlayerC],
  );

  const attributeRows = multiDataset.isGk ? GK_COMPARE_ROWS : COMPARE_ROWS;

  const pickerAnchorPosition = useMemo(() => {
    if (!pickerSlot) return undefined;
    const first = pickerSlot === 'a' ? comparePlayerB : comparePlayerA;
    const second =
      pickerSlot === 'a' ? comparePlayerA : pickerSlot === 'b' ? comparePlayerB : comparePlayerC;
    return (
      (first ? resolveComparisonPosition(first, '') : '') ||
      (second ? resolveComparisonPosition(second, '') : '') ||
      undefined
    );
  }, [pickerSlot, comparePlayerA, comparePlayerB, comparePlayerC]);

  const pickerGrouped = useMemo(
    () => groupPlayersForComparePicker(players, pickerAnchorPosition, undefined, pickerQuery),
    [players, pickerAnchorPosition, pickerQuery],
  );
  const totalPickerMatches = pickerGrouped.samePosition.length + pickerGrouped.others.length;
  const pickerStatusMessage =
    totalPickerMatches === 0
      ? 'No matching players found.'
      : `${totalPickerMatches} matching ${totalPickerMatches === 1 ? 'player' : 'players'} found.`;
  const pickerStatusKey = `${pickerQuery.trim()}|${totalPickerMatches}`;

  const buildDisplayedTrayTargets = (): RecruitmentTarget[] =>
    selectedPlayers.map((entry) => toCompareTrayTarget(entry, clubName));

  const handleOpenPicker = (slot: Exclude<PickerSlot, null>) => {
    setPickerQuery('');
    setPickerSlot(slot);
  };

  const handleSelectPickerPlayer = (playerId: string) => {
    const picked = players.find((p) => p.id === playerId);
    if (compareTrayActions && picked && pickerSlot) {
      const slotIndex = pickerSlot === 'a' ? 0 : pickerSlot === 'b' ? 1 : 2;
      const baseTargets = buildDisplayedTrayTargets();
      const nextTargets = replaceCompareTraySlot(
        baseTargets,
        slotIndex,
        buildCompareTargetFromSquadPlayer(picked, clubName),
      );
      compareTrayActions.setTargets(nextTargets);
    }
    if (pickerSlot === 'c' && !hasCompareTray) setCompareCId(playerId);
    setPickerSlot(null);
    setPickerQuery('');
  };

  const handleAddThirdPlayer = () => {
    const candidate = players.find(
      (p) => !isSameComparable(p, comparePlayerA) && !isSameComparable(p, comparePlayerB),
    );
    if (!candidate) return;
    focusHandoff.requestFocus(['slot-c', 'slot-a', 'slot-b']);
    if (compareTrayActions) {
      const baseTargets = buildDisplayedTrayTargets();
      const nextTargets = replaceCompareTraySlot(
        baseTargets,
        2,
        buildCompareTargetFromSquadPlayer(candidate, clubName),
      );
      compareTrayActions.setTargets(nextTargets);
    } else {
      setCompareCId(candidate.id);
    }
    captureEvent('compare_third_slot_changed', {
      action: 'added',
      has_compare_tray: hasCompareTray,
    });
  };

  const handleRemoveThirdPlayer = () => {
    focusHandoff.requestFocus(['add-third', 'slot-a', 'slot-b']);
    if (compareTrayActions && compareTrayTargets) {
      const baseTargets =
        compareTrayTargets.length >= 3 ? compareTrayTargets : buildDisplayedTrayTargets();
      compareTrayActions.setTargets(removeCompareTrayIndex(baseTargets, 2));
    } else {
      setCompareCId('');
    }
    setH2hPairKey('ab');
    if (comparePlayerC) {
      captureEvent('compare_third_slot_changed', {
        action: 'removed',
        has_compare_tray: hasCompareTray,
      });
    }
  };

  const activePickerEntry =
    pickerSlot === 'a' ? comparePlayerA : pickerSlot === 'b' ? comparePlayerB : comparePlayerC;
  const activePickerId =
    activePickerEntry && isPlayerRecord(activePickerEntry) ? activePickerEntry.id : undefined;

  const vsHeaderRef = useRef<HTMLDivElement | null>(null);
  const focusHandoff = useInlineFocusHandoff();
  const canCompare = selectedPlayers.length >= 2;

  const [viewportMetrics, setViewportMetrics] = useState<{
    isDesktopShell: boolean;
    isShortViewport: boolean;
  }>(() => {
    if (typeof window === 'undefined') {
      return { isDesktopShell: true, isShortViewport: false };
    }
    const width = window.innerWidth;
    const height = window.innerHeight;
    return {
      isDesktopShell: width >= 1024 && height > 500,
      isShortViewport: height <= 500,
    };
  });
  const [isHeaderTooTall, setIsHeaderTooTall] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined' || !canCompare) return;

    const evaluateStickyGuard = () => {
      const width = window.innerWidth;
      const height = window.innerHeight;
      const isShortViewport = height <= 500;
      const isDesktopShell = width >= 1024 && !isShortViewport;
      setViewportMetrics((prev) =>
        prev.isDesktopShell === isDesktopShell && prev.isShortViewport === isShortViewport
          ? prev
          : { isDesktopShell, isShortViewport },
      );

      if (isDesktopShell || isShortViewport) {
        setIsHeaderTooTall(false);
        return;
      }

      const el = vsHeaderRef.current;
      if (!el || height <= 0) {
        setIsHeaderTooTall(false);
        return;
      }
      const headerHeight = el.getBoundingClientRect().height;
      setIsHeaderTooTall(headerHeight > height * 0.35);
    };

    evaluateStickyGuard();
    window.addEventListener('resize', evaluateStickyGuard);

    let observer: ResizeObserver | null = null;
    const el = vsHeaderRef.current;
    if (el && typeof ResizeObserver === 'function') {
      observer = new ResizeObserver(evaluateStickyGuard);
      observer.observe(el);
    }

    return () => {
      window.removeEventListener('resize', evaluateStickyGuard);
      observer?.disconnect();
    };
  }, [canCompare, Boolean(comparePlayerC)]);

  const shouldUnstickOnCompact = Boolean(comparePlayerC) || isHeaderTooTall;
  const isStickyHeaderActive =
    !viewportMetrics.isShortViewport && (viewportMetrics.isDesktopShell || !shouldUnstickOnCompact);

  useSubHeaderOffset(
    'squad-compare-vs-header',
    vsHeaderRef,
    canCompare && isStickyHeaderActive,
    Boolean(comparePlayerC),
  );

  const renderSlotMeta = (entry: ComparablePlayer, positionToneClass: string) => {
    const position = resolveComparisonPosition(entry, MISSING_VALUE);
    const age = resolveComparisonAge(entry.age);
    const wagePw = resolveComparisonWagePw(entry) ?? 0;
    const isSquad = isPlayerRecord(entry);
    return (
      <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 type-meta font-mono tabular-nums text-slate-300">
        {' '}
        <span className={`${positionToneClass} font-semibold`}>{position}</span>{' '}
        <span aria-hidden="true" className="text-slate-500">
          ·
        </span>{' '}
        <span>{age !== null ? `${age}y` : MISSING_VALUE}</span>{' '}
        <span aria-hidden="true" className="text-slate-500">
          ·
        </span>{' '}
        <span>{isSquad ? `${entry.ability.toFixed(1)}★` : 'Shortlist'}</span>{' '}
        <span aria-hidden="true" className="text-slate-500">
          ·
        </span>{' '}
        <span className="text-slate-200 break-words">
          {formatWeeklyWage(wagePw, currencySymbol)}
        </span>
      </div>
    );
  };

  const renderSlotChip = (slot: 'a' | 'b', entry: ComparablePlayer | null) => {
    const isA = slot === 'a';
    const label = isA ? 'Player A' : 'Player B';
    return (
      <button
        ref={focusHandoff.registerTarget(isA ? 'slot-a' : 'slot-b')}
        type="button"
        onClick={() => handleOpenPicker(slot)}
        className={`min-h-[44px] min-w-0 rounded-xl border surface-recessed hover:bg-slate-800 px-3 py-2 desktop-shell:py-1 text-left transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 ${
          isA
            ? 'border-emerald-500/40 focus-visible:ring-emerald-400'
            : 'border-sky-500/40 focus-visible:ring-sky-400'
        }`}
      >
        <div className="flex items-center justify-between gap-1">
          <span
            className={`text-xs font-bold truncate ${isA ? 'text-emerald-300' : 'text-sky-300'}`}
          >
            {entry?.name || `Select ${label}`}
          </span>
          <ChevronDown
            aria-hidden="true"
            className={`h-3.5 w-3.5 shrink-0 ${isA ? 'text-emerald-400' : 'text-sky-400'}`}
          />
        </div>
        {entry && renderSlotMeta(entry, isA ? 'text-emerald-200' : 'text-sky-200')}
        {isA ? (
          <span className="sr-only">, change Player A</span>
        ) : (
          <span className="sr-only">, change Player B</span>
        )}
      </button>
    );
  };

  return (
    <div className="mt-3 space-y-4">
      {!canCompare ? (
        <div className="py-8 text-center text-xs text-slate-400">
          Load at least 2 players to run a side-by-side comparison.
        </div>
      ) : (
        <>
          {/* Single Sticky VS Header (replaces stacked selects & duplicate snapshot cards) */}
          <div
            ref={vsHeaderRef}
            data-testid="squad-compare-vs-header"
            className={`@container ${
              shouldUnstickOnCompact ? 'static desktop-shell:sticky' : 'sticky'
            } short-viewport:static top-[var(--app-header-offset,0px)] desktop-shell:top-16 z-20 transition-[top] duration-200 rounded-xl border border-slate-800 bg-slate-900 p-3 desktop-shell:py-2 space-y-2 desktop-shell:space-y-1 shadow-sm`}
          >
            {compareTrayTargets && compareTrayActions && compareTrayTargets.length > 0 && (
              <div className="flex items-center justify-between gap-2 pb-1 border-b border-slate-800/80">
                <span className="type-label font-semibold uppercase tracking-wider text-emerald-400">
                  Compare Tray Synced ({compareTrayTargets.length}/3)
                </span>
                <button
                  type="button"
                  onClick={() => {
                    focusHandoff.requestFocus(['slot-a', 'slot-b']);
                    compareTrayActions.clear();
                    setH2hPairKey('ab');
                  }}
                  className="min-h-[44px] desktop-shell:min-h-[36px] px-3 rounded-lg border border-slate-700 bg-slate-800 type-meta font-semibold text-slate-300 hover:text-white cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                >
                  Clear Tray
                </button>
              </div>
            )}

            <div
              data-testid="compare-slots-grid"
              className={
                comparePlayerC
                  ? 'grid grid-cols-1 sm:grid-cols-3 desktop-shell:grid-cols-3 items-stretch gap-2'
                  : 'grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] @max-[14rem]:grid-cols-1 items-stretch gap-2'
              }
            >
              {renderSlotChip('a', comparePlayerA)}

              {/* Centre VS Badge + optional +3rd (2-player mode) */}
              {!comparePlayerC && (
                <div className="flex flex-col items-center justify-center gap-1 shrink-0">
                  <span className="inline-flex items-center justify-center rounded-lg border border-slate-700 bg-slate-800 px-2 py-1 type-meta font-bold tracking-wider text-slate-200">
                    VS
                  </span>
                  {players.length >= 3 && (
                    <button
                      ref={focusHandoff.registerTarget('add-third')}
                      type="button"
                      onClick={handleAddThirdPlayer}
                      aria-label="Add 3rd player to comparison"
                      className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center gap-1 rounded-lg border border-amber-500/35 bg-amber-500/10 px-2 type-meta font-semibold text-amber-300 hover:bg-amber-500/20 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
                    >
                      <Plus aria-hidden="true" className="h-3 w-3" />
                      3rd
                    </button>
                  )}
                </div>
              )}

              {renderSlotChip('b', comparePlayerB)}

              {/* 3rd Player Card (inline 3rd column on desktop, stacked on mobile) */}
              {comparePlayerC && (
                <div
                  data-testid="compare-slot-c-card"
                  className="min-h-[44px] min-w-0 flex items-center gap-1 rounded-xl border border-amber-500/40 surface-recessed pr-1 transition"
                >
                  <button
                    ref={focusHandoff.registerTarget('slot-c')}
                    type="button"
                    onClick={() => handleOpenPicker('c')}
                    className="flex-1 min-h-[44px] min-w-0 rounded-l-xl hover:bg-slate-800 px-3 py-2 desktop-shell:py-1 text-left transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="min-w-0 flex items-center gap-1.5">
                        <span className="type-label font-bold uppercase tracking-wider text-amber-400 shrink-0">
                          3rd
                        </span>{' '}
                        <span className="text-xs font-bold truncate text-amber-300">
                          {comparePlayerC.name}
                        </span>
                      </span>
                      <ChevronDown
                        aria-hidden="true"
                        className="h-3.5 w-3.5 shrink-0 text-amber-400"
                      />
                    </div>
                    {renderSlotMeta(comparePlayerC, 'text-amber-200')}
                    <span className="sr-only">, change Player C</span>
                  </button>
                  <button
                    type="button"
                    aria-label="Remove third player"
                    onClick={handleRemoveThirdPlayer}
                    className="min-h-[44px] desktop-shell:min-h-[36px] min-w-[44px] desktop-shell:min-w-[36px] shrink-0 inline-flex items-center justify-center rounded-lg border border-slate-700 bg-slate-800 text-slate-300 hover:text-white hover:bg-slate-700 transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
                  >
                    <X aria-hidden="true" className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
            </div>
          </div>

          {comparePlayerA && comparePlayerB && (
            <>
              <MobileViewLensPicker
                options={COMPARE_TABS}
                activeId={activeTab}
                onChange={handleTabChange}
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
                          className={`min-h-[44px] desktop-shell:min-h-[36px] px-3 rounded-lg border font-semibold cursor-pointer transition ${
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
                    analystSource="squad_compare"
                    handoffPlayerCount={selectedPlayers.length}
                  />
                </div>
              )}

              {/* CHARTS TAB (unified Radar / Pizza % / Bars toggle inside the card) */}
              {activeTab === 'charts' && (
                <div
                  {...compareTablist.getPanelProps('charts')}
                  className="rounded-xl border border-slate-800 surface-recessed p-4"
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
                    containerClassName="rounded-xl border border-slate-800 surface-recessed overflow-x-auto overflow-y-auto max-h-[70vh] min-w-0"
                    tableClassName="w-full text-xs border-collapse"
                    tbodyClassName="divide-y divide-slate-800"
                    columns={
                      [
                        {
                          id: 'attribute',
                          header: 'Attribute',
                          align: 'left',
                          rowHeader: true,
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
                            const va = Number(attributesA[row.key] ?? 0);
                            const vb = Number(attributesB[row.key] ?? 0);
                            const values = comparePlayerC
                              ? [va, vb, Number(attributesC[row.key] ?? 0)]
                              : [va, vb];
                            const leaderIndex = computeMultiAttributeLeader(values);
                            return `font-semibold ${
                              leaderIndex === 0
                                ? 'text-emerald-300 bg-emerald-500/10 rounded-l'
                                : 'text-slate-200'
                            }`;
                          },
                          render: (row) => {
                            const va = Number(attributesA[row.key] ?? 0);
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
                            const va = Number(attributesA[row.key] ?? 0);
                            const vb = Number(attributesB[row.key] ?? 0);
                            const values = comparePlayerC
                              ? [va, vb, Number(attributesC[row.key] ?? 0)]
                              : [va, vb];
                            const leaderIndex = computeMultiAttributeLeader(values);
                            return `font-semibold ${
                              leaderIndex === 1
                                ? `text-sky-300 bg-sky-500/10${comparePlayerC ? '' : ' rounded-r'}`
                                : 'text-slate-200'
                            }`;
                          },
                          render: (row) => {
                            const vb = Number(attributesB[row.key] ?? 0);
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
                                cellClassName: (row: (typeof attributeRows)[number]) => {
                                  const va = Number(attributesA[row.key] ?? 0);
                                  const vb = Number(attributesB[row.key] ?? 0);
                                  const vc = Number(attributesC[row.key] ?? 0);
                                  const leaderIndex = computeMultiAttributeLeader([va, vb, vc]);
                                  return `font-semibold ${
                                    leaderIndex === 2
                                      ? 'text-amber-300 bg-amber-500/10 rounded-r'
                                      : 'text-slate-200'
                                  }`;
                                },
                                render: (row: (typeof attributeRows)[number]) => {
                                  const vc = Number(attributesC[row.key] ?? 0);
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
                                  const va = Number(attributesA[row.key] ?? 0);
                                  const vb = Number(attributesB[row.key] ?? 0);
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
                                  const va = Number(attributesA[row.key] ?? 0);
                                  const vb = Number(attributesB[row.key] ?? 0);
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
            bodyClassName="p-4 space-y-3"
            header={
              <div className="min-w-0">
                <div className="type-label font-semibold uppercase tracking-wider text-emerald-400">
                  Switch Comparison Player
                </div>
                <SectionHeading level={3} scale="card" className="text-white">
                  Choose Player {pickerSlot ? pickerSlot.toUpperCase() : ''}
                </SectionHeading>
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
                className="w-full min-h-[44px] rounded-xl border border-slate-700 surface-recessed pl-9 pr-3 text-xs text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>

            <FilterResultsStatus
              message={pickerStatusMessage}
              changeKey={pickerStatusKey}
              testId="squad-compare-picker-filter-status"
            />

            {[
              {
                key: 'same',
                title: `Same Position (${pickerGrouped.samePosition.length})`,
                tone: 'text-emerald-300',
                items: pickerGrouped.samePosition,
              },
              {
                key: 'other',
                title: `Rest of Squad (${pickerGrouped.others.length})`,
                tone: 'text-slate-400',
                items: pickerGrouped.others,
              },
            ].map(
              (group) =>
                group.items.length > 0 && (
                  <div key={group.key} className="space-y-1.5">
                    <div
                      className={`type-label font-bold uppercase tracking-wider px-1 ${group.tone}`}
                    >
                      {group.title}
                    </div>
                    <div className="space-y-1">
                      {group.items.map((p) => {
                        const isSelected = p.id === activePickerId;
                        return (
                          <ToggleButton
                            key={`${group.key}-${p.id}`}
                            pressed={isSelected}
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
                          </ToggleButton>
                        );
                      })}
                    </div>
                  </div>
                ),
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
