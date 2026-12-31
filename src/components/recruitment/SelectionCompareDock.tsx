import React, { useEffect, useMemo, useRef, useState } from 'react';
import { GitCompare, Sparkles, X } from 'lucide-react';
import type { PlayerRecord } from '../../types/fm27';
import type { RecruitmentTarget } from '../../types/fmSave';
import type { ShortlistTargetAdvice } from '../../utils/shortlistAdviceEngine';
import {
  buildMultiPlayerComparison,
  type ComparisonChartMode,
} from '../../utils/playerComparisonEngine';
import {
  buildTargetVsStarterComparison,
  findTopSeniorStarterForPosition,
} from '../../utils/recruitmentHelpers';
import {
  buildHeadToHeadAnalystPrompt,
  buildHeadToHeadComparison,
  resolveCompareTrayComparable,
} from '../../utils/headToHeadComparison';
import { isPlayerRecord } from '../../utils/comparisonPlayerNormalizer';
import { formatPlayerSurname } from '../../utils/playerSurname';
import { isScoutTargetTracked } from '../../services/fmStorage';
import { useCompareTray } from '../../context/CompareTrayContext';
import { useCurrency } from '../../context/CurrencyContext';
import { MultiPlayerComparisonChart } from '../charts/MultiPlayerComparisonChart';
import { HeadToHeadPanel } from '../HeadToHeadPanel';
import { MobileSheetFrame } from '../MobileSheetFrame';
import { ShortlistComparisonContextCard } from '../mobile/QuickCompareSheet';
import { PrimaryButton } from '../ui/PrimaryButton';
import { SectionHeading } from '../ui/SectionHeading';
import { useRovingTablist } from '../../hooks/useRovingTablist';
import { useBottomOverlayOffset } from '../../hooks/useViewportScrollOffset';
import { captureEvent, type AnalystPromptSourceValue } from '../../utils/telemetry';

type TraySheetMode = 'h2h' | ComparisonChartMode;

export interface SelectionCompareDockProps {
  auditPlayers: PlayerRecord[];
  shortlistAdviceByUid?: ReadonlyMap<number, ShortlistTargetAdvice>;
  trackedTargets?: RecruitmentTarget[];
  onOpenTargetCard?: (target: RecruitmentTarget) => void;
  onToggleTrack?: (target: RecruitmentTarget) => void;
  onAskAnalyst?: (prompt: string, source?: AnalystPromptSourceValue) => void;
  onSingleShortlistTargetChange?: (hasSingle: boolean) => void;
}

const TRAY_MODE_TABS: readonly { id: TraySheetMode; label: string }[] = [
  { id: 'h2h', label: 'Head-to-Head' },
  { id: 'radar', label: 'Radar' },
  { id: 'pizza', label: 'Pizza %' },
  { id: 'bars', label: 'Bars' },
];

export function formatCompactPlayerSurname(fullName: string): string {
  return formatPlayerSurname(fullName);
}

export const SelectionCompareDock: React.FC<SelectionCompareDockProps> = React.memo(
  ({
    auditPlayers,
    shortlistAdviceByUid,
    trackedTargets = [],
    onOpenTargetCard,
    onToggleTrack,
    onAskAnalyst,
    onSingleShortlistTargetChange,
  }) => {
    const { currencySymbol } = useCurrency();
    const {
      targets: compareTrayTargets,
      toggle: handleToggleCompareTray,
      clear: clearCompareTray,
      isOpen: isMultiCompareOpen,
      setOpen: setIsMultiCompareOpen,
    } = useCompareTray();

    const [sheetMode, setSheetMode] = useState<TraySheetMode>('h2h');
    const [pairKey, setPairKey] = useState<'01' | '02' | '12'>('01');
    const mobileDockRef = useRef<HTMLElement | null>(null);
    const desktopDockRef = useRef<HTMLDivElement | null>(null);

    useBottomOverlayOffset(
      'selection-compare-dock-mobile',
      mobileDockRef,
      compareTrayTargets.length > 0,
      compareTrayTargets.length,
      { layer: 'compare-dock' },
    );
    useBottomOverlayOffset(
      'selection-compare-dock-desktop',
      desktopDockRef,
      compareTrayTargets.length > 0,
      compareTrayTargets.length,
      { layer: 'compare-dock' },
    );

    const singleTargetPairing = useMemo(() => {
      if (compareTrayTargets.length !== 1) return null;
      const only = compareTrayTargets[0];
      const resolvedOnly = resolveCompareTrayComparable(only, auditPlayers);
      const isShortlistTarget = !isPlayerRecord(resolvedOnly);
      const shortlistAdvice = isShortlistTarget
        ? (shortlistAdviceByUid?.get(only.uid) ?? null)
        : null;
      const candidateStarter =
        shortlistAdvice?.targetIncumbent ??
        findTopSeniorStarterForPosition(only.primaryPosition, auditPlayers);
      const isSamePlayer = candidateStarter !== null && (candidateStarter.uid ?? 0) === only.uid;
      const starter = candidateStarter && !isSamePlayer ? candidateStarter : null;
      const comparison =
        isShortlistTarget && starter ? buildTargetVsStarterComparison(only, starter) : null;
      return {
        target: only,
        resolvedOnly,
        isShortlistTarget,
        starter,
        comparison,
        shortlistAdvice,
      };
    }, [compareTrayTargets, auditPlayers, shortlistAdviceByUid]);

    const hasSingleShortlistTarget = Boolean(singleTargetPairing?.isShortlistTarget);
    useEffect(() => {
      onSingleShortlistTargetChange?.(hasSingleShortlistTarget);
    }, [hasSingleShortlistTarget, onSingleShortlistTargetChange]);

    const effectiveEntries = useMemo(() => {
      if (singleTargetPairing) {
        return singleTargetPairing.starter
          ? [singleTargetPairing.resolvedOnly, singleTargetPairing.starter]
          : [singleTargetPairing.resolvedOnly];
      }
      return compareTrayTargets.map((t) => resolveCompareTrayComparable(t, auditPlayers));
    }, [singleTargetPairing, compareTrayTargets, auditPlayers]);

    const multiDataset = useMemo(
      () => buildMultiPlayerComparison(effectiveEntries, auditPlayers),
      [effectiveEntries, auditPlayers],
    );

    const h2hModel = useMemo(() => {
      if (effectiveEntries.length < 2) return null;
      if (effectiveEntries.length === 3) {
        if (pairKey === '02') {
          return buildHeadToHeadComparison(
            effectiveEntries[0],
            effectiveEntries[2],
            currencySymbol,
          );
        }
        if (pairKey === '12') {
          return buildHeadToHeadComparison(
            effectiveEntries[1],
            effectiveEntries[2],
            currencySymbol,
          );
        }
      }
      return buildHeadToHeadComparison(effectiveEntries[0], effectiveEntries[1], currencySymbol);
    }, [effectiveEntries, pairKey, currencySymbol]);

    const activeMode: TraySheetMode = sheetMode === 'h2h' && !h2hModel ? 'radar' : sheetMode;

    const visibleTrayTabs = useMemo(
      () => TRAY_MODE_TABS.filter((tab) => tab.id !== 'h2h' || Boolean(h2hModel)),
      [h2hModel],
    );

    const handleSheetModeChange = (nextMode: TraySheetMode) => {
      if (nextMode === activeMode) return;
      setSheetMode(nextMode);
      captureEvent('compare_view_tab_changed', {
        surface: 'compare_tray',
        tab: nextMode,
      });
    };

    const trayTablist = useRovingTablist<TraySheetMode>({
      items: visibleTrayTabs.map((tab) => tab.id),
      activeId: activeMode,
      onChange: handleSheetModeChange,
      ariaLabel: 'Compare tray view mode',
    });

    const handleAskAnalyst = () => {
      if (!onAskAnalyst || !h2hModel) return;
      const prompt = buildHeadToHeadAnalystPrompt(h2hModel);
      captureEvent('compare_analyst_handoff', {
        surface: 'compare_tray',
        player_count: effectiveEntries.length,
      });
      setIsMultiCompareOpen(false);
      onAskAnalyst(prompt, 'compare_tray');
    };

    const singleShortlistContext =
      singleTargetPairing && singleTargetPairing.isShortlistTarget ? singleTargetPairing : null;

    const hasFooterActions = Boolean(
      (onAskAnalyst && h2hModel) || (singleShortlistContext && (onOpenTargetCard || onToggleTrack)),
    );

    const renderTrayChip = (
      target: (typeof compareTrayTargets)[number],
      keyPrefix: string,
      extraBtnClass: string,
      nameMaxWidthClass: string,
      options?: { radiusClass?: string; labelText?: string },
    ) => {
      const radiusClass = options?.radiusClass ?? 'rounded-full';
      const labelText = options?.labelText ?? target.name;
      return (
        <button
          key={`${keyPrefix}${target.uid}`}
          type="button"
          onClick={() => handleToggleCompareTray(target)}
          aria-label={`Remove ${target.name} from comparison`}
          className={`inline-flex items-center gap-1.5 min-h-[44px] desktop-shell:min-h-[36px] ${radiusClass} bg-slate-800 border border-slate-700 px-3 py-1 type-meta text-slate-200 hover:border-rose-500/50 cursor-pointer ${extraBtnClass}`}
          title={`Remove ${target.name} from tray`}
        >
          <span className={`truncate ${nameMaxWidthClass}`}>{labelText}</span>
          <X aria-hidden="true" className="h-3 w-3 text-slate-400 shrink-0" />
        </button>
      );
    };

    return (
      <>
        {compareTrayTargets.length > 0 && (
          <>
            {/* Compact mobile floating compare dock (< desktop-shell) */}
            <aside
              ref={mobileDockRef}
              aria-label="Player comparison dock"
              style={{
                bottom: 'calc(12px + env(safe-area-inset-bottom, 0px))',
              }}
              className="desktop-shell:hidden fixed left-1/2 -translate-x-1/2 z-40 m-0 w-[calc(100%-24px)] max-w-md rounded-2xl border border-emerald-500/35 bg-slate-900/95 px-4 py-3 shadow-[0_12px_32px_rgba(0,0,0,0.65)] backdrop-blur-md"
            >
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="type-label font-bold uppercase tracking-wider text-emerald-400">
                    Compare ({compareTrayTargets.length}/3)
                  </div>
                  <div className="truncate text-xs font-semibold text-slate-100">
                    {compareTrayTargets.map((t) => formatCompactPlayerSurname(t.name)).join(' · ')}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => clearCompareTray()}
                    className="min-h-[44px] px-3 rounded-xl border border-slate-700 bg-slate-800/70 text-xs font-semibold text-slate-300 hover:bg-slate-800 hover:text-white cursor-pointer"
                  >
                    Clear
                  </button>
                  <PrimaryButton
                    size="sm"
                    onClick={() => setIsMultiCompareOpen(true)}
                    className="shadow-sm whitespace-nowrap"
                  >
                    <GitCompare aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
                    <span>Compare ({compareTrayTargets.length})</span>
                  </PrimaryButton>
                </div>
              </div>
            </aside>

            {/* Desktop floating compare dock (desktop-shell) */}
            <div className="hidden desktop-shell:block">
              <div
                ref={desktopDockRef}
                className="fixed bottom-4 right-6 z-40 max-w-4xl rounded-2xl border border-emerald-500/40 bg-slate-900/95 backdrop-blur-md shadow-2xl px-4 py-3 flex flex-nowrap items-center justify-between gap-3"
              >
                <div className="flex flex-nowrap items-center gap-1.5 min-w-0">
                  <span className="type-label font-bold uppercase tracking-wider text-emerald-300 whitespace-nowrap shrink-0">
                    Compare Tray ({compareTrayTargets.length}/3)
                  </span>
                  {compareTrayTargets.map((t) => renderTrayChip(t, '', 'min-w-0', 'max-w-32'))}
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => clearCompareTray()}
                    className="min-h-[44px] desktop-shell:min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-700 bg-slate-800 text-xs font-semibold text-slate-300 hover:text-white cursor-pointer"
                  >
                    Clear
                  </button>
                  <PrimaryButton
                    size="sm"
                    onClick={() => setIsMultiCompareOpen(true)}
                    className="whitespace-nowrap"
                  >
                    <GitCompare aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
                    Compare ({compareTrayTargets.length})
                  </PrimaryButton>
                </div>
              </div>
            </div>
          </>
        )}

        {/* Unified Head-to-Head + Radar / Pizza % / Bars Comparison Sheet */}
        <MobileSheetFrame
          isOpen={isMultiCompareOpen && compareTrayTargets.length > 0}
          onClose={() => setIsMultiCompareOpen(false)}
          ariaLabel="Multi-player comparison"
          closeAriaLabel="Close multi-player comparison"
          maxWidthClass="sm:max-w-2xl lg:max-w-4xl"
          bodyClassName="p-4 sm:p-4 lg:px-5 lg:py-3 space-y-3"
          footerClassName="py-2 desktop-shell:pt-3"
          header={
            <div className="min-w-0">
              <div className="type-label font-semibold uppercase tracking-wider text-emerald-400 flex items-center gap-1.5">
                <GitCompare aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
                <span className="desktop-shell:hidden">Player Comparison</span>
                <span className="hidden desktop-shell:inline">
                  Player Comparison (Head-to-Head · Radar · Pizza % · Bars)
                </span>
              </div>
              <SectionHeading
                level={3}
                scale="card"
                className="text-white mt-0.5 break-words line-clamp-2 desktop-shell:line-clamp-none"
              >
                {effectiveEntries.map((entry) => entry.name).join(' vs ')}
              </SectionHeading>
            </div>
          }
          footer={
            hasFooterActions ? (
              <div className="flex flex-wrap items-center justify-end gap-2">
                {onAskAnalyst && h2hModel && (
                  <button
                    type="button"
                    onClick={handleAskAnalyst}
                    className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/40 px-4 text-xs font-semibold text-sky-200 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
                  >
                    <Sparkles aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
                    Ask Analyst
                  </button>
                )}
                {singleShortlistContext && onOpenTargetCard && (
                  <button
                    type="button"
                    onClick={() => {
                      const target = singleShortlistContext.target;
                      setIsMultiCompareOpen(false);
                      onOpenTargetCard(target);
                    }}
                    className="min-h-[44px] rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 px-4 text-xs font-semibold text-slate-200 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                  >
                    Open Full Card
                  </button>
                )}
                {singleShortlistContext && onToggleTrack && (
                  <button
                    type="button"
                    onClick={() => onToggleTrack(singleShortlistContext.target)}
                    className="min-h-[44px] rounded-xl bg-sky-500/20 hover:bg-sky-500/30 border border-sky-500/40 px-4 text-xs font-semibold text-sky-200 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
                  >
                    {isScoutTargetTracked(trackedTargets, singleShortlistContext.target)
                      ? '✓ Tracked'
                      : '+ Track'}
                  </button>
                )}
              </div>
            ) : undefined
          }
        >
          {/* Unified mode tabs + queued player removal toolbar */}
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2 rounded-xl border border-slate-800 surface-recessed p-1 lg:px-2 lg:py-1">
            <div
              {...trayTablist.getTablistProps()}
              className="flex flex-nowrap overflow-x-auto no-scrollbar mobile-strip-fade sm:flex-wrap items-center gap-1 min-w-0"
            >
              {visibleTrayTabs.map((tab, index) => {
                const isActive = activeMode === tab.id;
                return (
                  <button
                    key={tab.id}
                    {...trayTablist.getTabProps(tab.id, index)}
                    className={`min-h-[44px] desktop-shell:min-h-[36px] px-3 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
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
            <div
              role="group"
              aria-label="Queued comparison players"
              className="flex flex-wrap items-center justify-between lg:justify-end gap-1.5 px-2 pb-1 lg:p-0 min-w-0"
            >
              <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                {compareTrayTargets.map((t) =>
                  renderTrayChip(t, 'sheet-', 'font-medium', 'max-w-28', {
                    radiusClass: 'rounded-lg',
                    labelText: formatCompactPlayerSurname(t.name),
                  }),
                )}
              </div>
              <button
                type="button"
                onClick={() => clearCompareTray()}
                className="min-h-[44px] desktop-shell:min-h-[36px] px-3 rounded-lg border border-slate-700 bg-slate-800/70 type-meta font-semibold text-slate-300 hover:text-white cursor-pointer shrink-0"
              >
                Clear
              </button>
            </div>
          </div>

          {singleShortlistContext && !singleShortlistContext.starter && (
            <div className="rounded-xl border border-slate-800 surface-recessed p-3 space-y-1.5 text-xs text-slate-300">
              <div>
                No senior starter found in the squad for{' '}
                <strong className="text-white">
                  {singleShortlistContext.target.primaryPosition}
                </strong>{' '}
                to compare against yet.
              </div>
              {singleShortlistContext.shortlistAdvice && (
                <p className="type-meta text-slate-400 leading-snug">
                  {singleShortlistContext.shortlistAdvice.whyUpgradeOrHold}
                </p>
              )}
            </div>
          )}

          {activeMode === 'h2h' && h2hModel ? (
            <div {...trayTablist.getPanelProps('h2h')} className="space-y-3">
              {singleShortlistContext &&
                singleShortlistContext.starter &&
                singleShortlistContext.comparison && (
                  <ShortlistComparisonContextCard
                    target={singleShortlistContext.target}
                    starter={singleShortlistContext.starter}
                    comparison={singleShortlistContext.comparison}
                    shortlistAdvice={singleShortlistContext.shortlistAdvice}
                    currencySymbol={currencySymbol}
                  />
                )}
              {effectiveEntries.length === 3 && (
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
                        id: '01',
                        label: `${effectiveEntries[0].name.split(' ').slice(-1)[0]} vs ${effectiveEntries[1].name.split(' ').slice(-1)[0]}`,
                      },
                      {
                        id: '02',
                        label: `${effectiveEntries[0].name.split(' ').slice(-1)[0]} vs ${effectiveEntries[2].name.split(' ').slice(-1)[0]}`,
                      },
                      {
                        id: '12',
                        label: `${effectiveEntries[1].name.split(' ').slice(-1)[0]} vs ${effectiveEntries[2].name.split(' ').slice(-1)[0]}`,
                      },
                    ] as const
                  ).map((pair) => (
                    <button
                      key={pair.id}
                      type="button"
                      aria-pressed={pairKey === pair.id}
                      onClick={() => setPairKey(pair.id)}
                      className={`min-h-[44px] desktop-shell:min-h-[36px] px-3 rounded-lg border font-semibold cursor-pointer transition ${
                        pairKey === pair.id
                          ? 'bg-emerald-500/20 border-emerald-500/40 text-emerald-200'
                          : 'bg-slate-900 border-slate-700 text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {pair.label}
                    </button>
                  ))}
                </div>
              )}
              <HeadToHeadPanel model={h2hModel} compactDesktop />
            </div>
          ) : (
            <div {...trayTablist.getPanelProps(activeMode)}>
              <MultiPlayerComparisonChart
                dataset={multiDataset}
                controlledMode={activeMode === 'h2h' ? 'radar' : activeMode}
              />
            </div>
          )}
        </MobileSheetFrame>
      </>
    );
  },
);
