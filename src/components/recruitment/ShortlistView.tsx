import React, {
  memo,
  useCallback,
  useDeferredValue,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { createRetryableLazy } from '../../utils/lazyModuleCache';
import { LazyBoundary } from '../LazyBoundary';
import { WindowVirtualizer } from 'virtua';
import { useCurrency } from '../../context/CurrencyContext';
import { formatDisplayDate } from '../../utils/dateFormat';
import {
  MISSING_VALUE,
  formatExactWeeklyWage,
  formatPlayedMinutes,
  formatSignedWeeklyWageDelta,
  formatWeeklyWage,
  type CurrencySymbol,
} from '../../utils/formatting';
import {
  AlertTriangle,
  Bookmark,
  BookmarkCheck,
  Download,
  Eye,
  EyeOff,
  GitCompare,
  MessageSquare,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Upload,
  Wallet,
  X,
} from 'lucide-react';
import type { PlayerRecord, RecruitmentCase, ShortlistRecord } from '../../types/fm27';
import { PrimaryButton } from '../ui/PrimaryButton';
import { ListWindowFooter } from '../ui/ListWindowFooter';
import type { RecruitmentTarget } from '../../types/fmSave';
import type {
  ShortlistAuditSummary,
  ShortlistTargetAdvice,
} from '../../utils/shortlistAdviceEngine';
import {
  buildCompareTargetFromSquadPlayer,
  getPositionRelevantAttributes,
} from '../../utils/recruitmentHelpers';
import { formatAge, formatNation } from '../../utils/displayValue';
import { ToggleButton } from '../ToggleButton';
import { MOBILE_LIST_PAGE_SIZE, nextWindowLimit, takeLeadingWindow } from '../../utils/listWindow';
import {
  getDefaultSortDir,
  SHORTLIST_SORT_OPTIONS,
  ShortlistSortKey,
  SortDirection,
  sortShortlistItems,
} from '../../utils/listSortHelpers';
import { CompactListToolbar } from '../CompactListToolbar';
import { DisclosureButton } from '../DisclosureButton';
import { SlideOverDrawerShell } from '../ui/SlideOverDrawerShell';
import {
  captureEvent,
  runTrackedReportExport,
  type ShortlistMarketLensSourceValue,
  type ShortlistMarketLensValue,
} from '../../utils/telemetry';
import { useOptionalCompareTrayTargets } from '../../context/CompareTrayContext';

const RATIONALE_FALLBACK_CLAMP_CHARS = 115;
const SHORTLIST_VIRTUALIZE_THRESHOLD = 30;
const SHORTLIST_MD_QUERY = '(min-width: 768px)';
const SHORTLIST_2XL_QUERY = '(min-width: 1536px)';
const EMPTY_TRACKED_TARGETS: RecruitmentTarget[] = [];
const EMPTY_TRACKED_TARGET_KEYS: ReadonlySet<string> = new Set();

let sharedRationaleObserver: ResizeObserver | null = null;
const sharedRationaleCallbacks = new WeakMap<Element, () => void>();
const sharedRationaleObservedElements = new Set<Element>();
const pendingRationaleElements = new Set<Element>();
let pendingRationaleFlushId: number | ReturnType<typeof setTimeout> | null = null;
let pendingRationaleFlushUsesRaf = false;

function flushPendingRationaleMeasures(): void {
  pendingRationaleFlushId = null;
  if (pendingRationaleElements.size === 0) return;
  const targets = Array.from(pendingRationaleElements);
  pendingRationaleElements.clear();
  for (const target of targets) {
    if (!sharedRationaleObservedElements.has(target)) continue;
    sharedRationaleCallbacks.get(target)?.();
  }
}

function schedulePendingRationaleFlush(): void {
  if (pendingRationaleFlushId !== null) return;
  if (typeof requestAnimationFrame === 'function') {
    pendingRationaleFlushUsesRaf = true;
    pendingRationaleFlushId = requestAnimationFrame(flushPendingRationaleMeasures);
    return;
  }
  pendingRationaleFlushUsesRaf = false;
  pendingRationaleFlushId = setTimeout(flushPendingRationaleMeasures, 0);
}

function observeSharedRationaleElement(el: Element, callback: () => void): void {
  if (typeof ResizeObserver === 'undefined') return;
  sharedRationaleCallbacks.set(el, callback);
  sharedRationaleObservedElements.add(el);
  if (!sharedRationaleObserver) {
    sharedRationaleObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (sharedRationaleObservedElements.has(entry.target)) {
          pendingRationaleElements.add(entry.target);
        }
      }
      if (pendingRationaleElements.size > 0) {
        schedulePendingRationaleFlush();
      }
    });
  }
  sharedRationaleObserver.observe(el);
}

function unobserveSharedRationaleElement(el: Element): void {
  sharedRationaleObservedElements.delete(el);
  pendingRationaleElements.delete(el);
  sharedRationaleCallbacks.delete(el);
  if (sharedRationaleObserver) {
    sharedRationaleObserver.unobserve(el);
    if (sharedRationaleObservedElements.size === 0) {
      sharedRationaleObserver.disconnect();
      sharedRationaleObserver = null;
      if (pendingRationaleFlushId !== null) {
        if (pendingRationaleFlushUsesRaf && typeof cancelAnimationFrame === 'function') {
          cancelAnimationFrame(pendingRationaleFlushId as number);
        } else {
          clearTimeout(pendingRationaleFlushId as ReturnType<typeof setTimeout>);
        }
        pendingRationaleFlushId = null;
      }
    }
  }
}

function subscribeShortlistGridColumns(onStoreChange: () => void): () => void {
  const unsubMd = subscribeToMediaQuery(SHORTLIST_MD_QUERY, onStoreChange);
  const unsub2xl = subscribeToMediaQuery(SHORTLIST_2XL_QUERY, onStoreChange);
  return () => {
    unsubMd();
    unsub2xl();
  };
}

function getShortlistGridColumnsSnapshot(): 1 | 2 | 3 {
  if (getMediaQuerySnapshot(SHORTLIST_2XL_QUERY)) return 3;
  if (getMediaQuerySnapshot(SHORTLIST_MD_QUERY)) return 2;
  return 1;
}

function useShortlistGridColumns(): 1 | 2 | 3 {
  return useSyncExternalStore(
    subscribeShortlistGridColumns,
    getShortlistGridColumnsSnapshot,
    () => 1,
  );
}

function chunkIntoRows<T>(items: readonly T[], columns: number): T[][] {
  const size = Math.max(1, columns);
  const rows: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    rows.push(items.slice(i, i + size));
  }
  return rows;
}

const SHORTLIST_GRID_CLASS = 'grid grid-cols-1 md:grid-cols-2 2xl:grid-cols-3 gap-3';

function renderShortlistCardGrid<T>(
  items: readonly T[],
  columns: number,
  getRowKey: (firstItem: T) => string | number,
  renderCard: (item: T) => React.ReactNode,
): React.ReactNode {
  if (items.length > SHORTLIST_VIRTUALIZE_THRESHOLD) {
    return (
      <div className="min-w-0">
        <WindowVirtualizer>
          {chunkIntoRows(items, columns).map((row) => (
            <div key={getRowKey(row[0])} className="pb-3">
              <div className={SHORTLIST_GRID_CLASS}>{row.map(renderCard)}</div>
            </div>
          ))}
        </WindowVirtualizer>
      </div>
    );
  }
  return <div className={SHORTLIST_GRID_CLASS}>{items.map(renderCard)}</div>;
}

interface ShortlistDesktopRationaleProps {
  text: string;
  playerName: string;
}

const ShortlistDesktopRationale: React.FC<ShortlistDesktopRationaleProps> = memo(
  ({ text, playerName }) => {
    const rationaleId = useId();
    const [expanded, setExpanded] = useState(false);
    const [isClamped, setIsClamped] = useState(false);
    const textRef = useRef<HTMLParagraphElement | null>(null);

    useEffect(() => {
      if (expanded) return;
      const el = textRef.current;
      if (!el) return;

      const measure = () => {
        if (el.clientHeight > 0) {
          setIsClamped(el.scrollHeight > el.clientHeight + 1);
        } else {
          setIsClamped(text.length > RATIONALE_FALLBACK_CLAMP_CHARS);
        }
      };

      measure();
      if (typeof ResizeObserver === 'undefined') return;
      observeSharedRationaleElement(el, measure);
      return () => unobserveSharedRationaleElement(el);
    }, [text, expanded]);

    const showToggle = expanded || isClamped;

    return (
      <div className="hidden desktop-shell:block">
        <p
          id={rationaleId}
          ref={textRef}
          title={text}
          className={`${expanded ? '' : 'desktop-shell:line-clamp-2 '}text-slate-300 leading-snug`}
        >
          {text}
        </p>
        {showToggle && (
          <DisclosureButton
            expanded={expanded}
            controlsId={rationaleId}
            alwaysMounted
            aria-label={
              expanded
                ? `Less scouting rationale for ${playerName}`
                : `More scouting rationale for ${playerName}`
            }
            onClick={(event) => {
              event.stopPropagation();
              setExpanded((prev) => !prev);
            }}
            className="target-min py-1 relative z-10 mt-0.5 inline-flex items-center rounded-md type-meta font-semibold text-emerald-400 hover:text-emerald-300 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
          >
            {expanded ? 'Less' : 'More'}
          </DisclosureButton>
        )}
      </div>
    );
  },
);
import {
  evaluateTargetEligibility,
  type FifaEligibilityContext,
  type ShortlistPassportFilter,
} from '../../utils/fifaEligibility';
import { MetricInfoPopover } from '../MetricInfoPopover';
import { FilterResultsStatus } from '../ui/FilterResultsStatus';
import { SectionHeading } from '../ui/SectionHeading';
import { StatusBadge } from '../ui/StatusBadge';
import { StatusPillOverflow } from '../StatusPillOverflow';
import {
  getShortlistTierTone,
  STATUS_PILL_CAPS,
  STATUS_PRIORITY,
  type PrioritizedStatusPill,
} from '../../design/statusTokens';
import {
  buildShortlistActiveFilterBadges,
  buildTrackedTargetKeySet,
  computeShortlistRoleFitMaps,
  countActiveShortlistAdvancedFilters,
  countHiddenSearchMatches,
  countShortlistBosman6m,
  countShortlistProvenPerformers,
  countShortlistQuickFilters,
  EMPTY_SHORTLIST_NUMERIC_RANGES,
  findShortlistNearMisses,
  getShortlistUnavailableReason,
  isScoutTargetTrackedInSet,
  isShortlistTargetUnavailableOrDismissed,
  matchesCustomPlayerFilters,
  matchesShortlistAdvancedFilters,
  matchesShortlistSearch,
  matchesShortlistTierFilter,
  normalizeShortlistSearchQuery,
  type ShortlistAdvancedFilters,
  type ShortlistFilterKey,
  type ShortlistLoanRealismFilter,
  type ShortlistNumericRangeFilters,
  type ShortlistPreferredFootFilter,
  type ShortlistRelaxAction,
  type ShortlistSigningRealismFilter,
} from '../../utils/shortlistFilterEngine';
import { type AttributeFilterRule, type RoleMatchMode } from '../../utils/playerFilterPredicates';
import {
  SHORTLIST_FILTER_PRESETS_STORAGE_KEY,
  createShortlistFilterPreset,
  deleteShortlistFilterPreset,
  loadShortlistFilterPresets,
  renameShortlistFilterPreset,
  saveShortlistFilterPresets,
  type ShortlistFilterPreset,
} from '../../utils/shortlistFilterPresets';
import { ShortlistFilterDrawer } from './ShortlistFilterDrawer';
import { buildVisiblePrefixAriaLabel } from '../../utils/accessibleName';
import {
  AGENT_QUOTE_DISMISS_REASON_LABELS,
  computeAdaptiveWageCeiling,
  findDismissedTargetsInSquad,
  formatAgentQuoteBadge,
  keepDismissedAgentQuoteHidden,
  restoreDismissedAgentQuote,
  type AgentQuoteDismissReason,
  type ShortlistAgentQuote,
  type ShortlistAgentQuoteMap,
} from '../../utils/shortlistAgentQuotes';
import {
  evaluateDismissedTargetRecheck,
  selectLatestShortlistWatchlistDiff,
  type DismissedTargetRecheckItem,
  type ShortlistWatchlistChangeBadge,
} from '../../utils/progressionDiff';
import { useDeferredProgressionArchive } from '../../hooks/useDeferredProgressionArchive';
import type { ShortlistCsvRowInput } from '../../utils/reportExport';
import { emitStorageQuotaWarning, feedback } from '../../utils/feedbackBus';
import { subscribeCrossTabStore } from '../../services/crossTabSync';
import { useWorkspaceSession } from '../../context/WorkspaceSessionContext';
import { useRoleWeightProfiles } from '../../hooks/useRoleWeightProfiles';
import { resolveNeighborFocusKeys, useInlineFocusHandoff } from '../../hooks/useInlineFocusHandoff';
import type { StorageWriteResult } from '../../utils/browserStorage';
import { useRowSelection } from '../../hooks/useRowSelection';
import {
  getMediaQuerySnapshot,
  subscribeToMediaQuery,
  useIsMobileViewport,
} from '../../hooks/useIsMobileViewport';
const BulkSelectionBar = createRetryableLazy(
  () =>
    import('../BulkSelectionBar').then((m) => ({
      default: m.BulkSelectionBar,
    })),
  'ShortlistView:BulkSelectionBar',
);
import {
  EXPIRING_MARKET_LIST_ID,
  IN_GAME_SHORTLIST_ID,
  RELEASE_CLAUSES_MARKET_LIST_ID,
  SURPLUS_POOL_MARKET_LIST_ID,
  ShortlistSwitcherStrip,
} from './ShortlistSwitcherStrip';
import { FilteredEmptyState, type FilteredEmptyStateBadge } from './FilteredEmptyState';
import type { ShortlistDrilldownState } from './recruitmentTypes';

const SHORTLIST_PAGE_SIZE = MOBILE_LIST_PAGE_SIZE;
const EMPTY_DIFF_BADGES: ReadonlyArray<ShortlistWatchlistChangeBadge> = [];

interface ShortlistCardHeaderProps {
  selectionId: string;
  isCardSelected: boolean;
  onToggleSelect: (id: string) => void;
  name: string;
  onOpen: () => void;
  position: string;
  age?: number | null;
  club: string;
  nationality?: string | null;
  secondNationality?: string | null;
  trailingAction?: React.ReactNode;
  nameButtonRef?: React.Ref<HTMLButtonElement>;
}

const ShortlistCardHeader: React.FC<ShortlistCardHeaderProps> = ({
  selectionId,
  isCardSelected,
  onToggleSelect,
  name,
  onOpen,
  position,
  age,
  club,
  nationality,
  secondNationality,
  trailingAction,
  nameButtonRef,
}) => {
  const cardMeta = formatShortlistCardMetadata({
    position,
    age,
    club,
    nationality,
    secondNationality,
  });
  return (
    <div className="flex flex-wrap items-start gap-2 min-w-0">
      <label className="relative z-10 inline-flex items-center justify-center min-h-[44px] min-w-[44px] desktop-shell:min-h-[36px] desktop-shell:min-w-[36px] -ml-1.5 -mt-1.5 shrink-0 cursor-pointer">
        <input
          type="checkbox"
          checked={isCardSelected}
          onChange={() => onToggleSelect(selectionId)}
          aria-label={`Select ${name}`}
          className="h-4 w-4 rounded-md border-slate-600 bg-slate-900/95 text-emerald-500 focus:ring-2 focus:ring-emerald-500 cursor-pointer"
        />
      </label>
      <div className="min-w-[8rem] flex-1">
        <SectionHeading level={3} scale="card" className="text-white">
          <button
            ref={nameButtonRef}
            type="button"
            onClick={onOpen}
            className="inline-flex items-center min-h-[36px] desktop-shell:min-h-6 max-w-full leading-snug break-words text-left rounded-md cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-900 after:content-[''] after:absolute after:inset-0"
          >
            {name}
          </button>
        </SectionHeading>
        <p className="type-body text-slate-400 break-words" title={cardMeta.fullText}>
          <span className="font-mono font-semibold text-emerald-300">{cardMeta.position}</span> ·{' '}
          {cardMeta.ageLabel} · {cardMeta.clubLabel} · {cardMeta.nationalityLabel}
        </p>
      </div>
      {trailingAction}
    </div>
  );
};

interface ShortlistTargetBadgeRowProps {
  tierTone: ShortlistTargetAdvice['badgeTone'];
  tierLabel: string;
  target: RecruitmentTarget;
  diffBadges: ReadonlyArray<ShortlistWatchlistChangeBadge>;
  unavailablePill?: PrioritizedStatusPill;
  extraPills?: ReadonlyArray<PrioritizedStatusPill>;
}

const ShortlistTargetBadgeRow: React.FC<ShortlistTargetBadgeRowProps> = ({
  tierTone,
  tierLabel,
  target,
  diffBadges,
  unavailablePill,
  extraPills,
}) => {
  const dest = target.agreedTransferClub?.trim();
  const dt = target.agreedTransferDate?.trim();
  const futureTransferLabel =
    dest && dt
      ? `Future Contract Entry · ${dest} (${dt})`
      : dest
        ? `Future Contract Entry · ${dest}`
        : dt
          ? `Future Contract Entry (${dt})`
          : 'Future Contract Entry';
  const futureTransferTitle = `${
    dest
      ? `Unconfirmed future ${target.agreedTransferType === 'loan' ? 'loan' : 'contract'} entry for ${dest}${dt ? ` (${dt})` : ''}`
      : `Unconfirmed future ${target.agreedTransferType === 'loan' ? 'loan' : 'contract'} entry${dt ? ` (${dt})` : ''}`
  }. FM27 save contract chains can include unaccepted offers, so this does not prove an agreed move.`;

  const pills: PrioritizedStatusPill[] = [
    {
      id: 'tier',
      label: tierLabel,
      ariaLabel: tierLabel,
      tone: getShortlistTierTone(tierTone),
      priority: STATUS_PRIORITY.verdictOrFit,
    },
  ];

  if (target.transferValueState === 'capped') {
    pills.push({
      id: 'not-for-sale',
      label: 'Not For Sale',
      ariaLabel: 'Not For Sale',
      tone: 'warning',
      priority: STATUS_PRIORITY.availabilityWarning,
    });
  }

  if (unavailablePill) {
    pills.push(unavailablePill);
  }

  if (target.hasAgreedFutureTransfer === true) {
    pills.push({
      id: 'future-transfer',
      label: futureTransferLabel,
      ariaLabel: futureTransferLabel,
      title: futureTransferTitle,
      tone: 'warning',
      priority: STATUS_PRIORITY.contractWarning,
    });
  }

  if (extraPills && extraPills.length > 0) {
    pills.push(...extraPills);
  }

  diffBadges.forEach((badge, idx) => {
    pills.push({
      id: `diff-${badge.kind}-${idx}`,
      label: badge.label,
      ariaLabel: badge.label,
      tone: badge.tone,
      priority: STATUS_PRIORITY.secondaryMeta,
    });
  });

  return (
    <StatusPillOverflow
      pills={pills}
      maxVisible={STATUS_PILL_CAPS.card}
      popoverAriaLabel={`${target.name} status tags`}
      size="xs"
    />
  );
};

interface CompareTrayToggleButtonProps {
  inCompareTray: boolean;
  playerName: string;
  onToggle: () => void;
  layoutClassName: string;
}

const CompareTrayToggleButton: React.FC<CompareTrayToggleButtonProps> = ({
  inCompareTray,
  playerName,
  onToggle,
  layoutClassName,
}) => (
  <ToggleButton
    pressed={inCompareTray}
    aria-label={buildVisiblePrefixAriaLabel(
      inCompareTray ? 'In Tray' : 'Tray',
      `for ${playerName}`,
      ' ',
    )}
    onClick={onToggle}
    className={`min-h-[44px] ${layoutClassName} max-w-full inline-flex items-center justify-center rounded-lg border px-2 py-1 font-semibold whitespace-normal text-center leading-tight transition cursor-pointer ${
      inCompareTray
        ? 'bg-amber-500/25 border-amber-400/60 text-amber-200'
        : 'bg-slate-800/70 hover:bg-slate-700/80 border-slate-700 text-slate-300'
    }`}
  >
    {inCompareTray ? 'In Tray' : '+ Tray'}
  </ToggleButton>
);

interface ShortlistTargetCardProps {
  item: ShortlistTargetAdvice;
  cardSelectionId: string;
  isCardSelected: boolean;
  isPinned: boolean;
  inCompareTray: boolean;
  isDismissMenuOpen: boolean;
  isMobileViewport: boolean;
  currencySymbol: CurrencySymbol;
  quote: ShortlistAgentQuote | null;
  diffBadges: ReadonlyArray<ShortlistWatchlistChangeBadge>;
  eligibilityContext: FifaEligibilityContext;
  passportFilter: ShortlistPassportFilter;
  showLoanRealismBadge: boolean;
  hasSaveAgentQuote: boolean;
  hasClearAgentQuote: boolean;
  onToggleSelect: (id: string) => void;
  onOpenTargetCard: (target: RecruitmentTarget) => void;
  onRestoreDismissedTarget: (target: RecruitmentTarget) => void;
  onToggleDismissMenu: (uid: number) => void;
  onQuickDismissTarget: (target: RecruitmentTarget, reason: AgentQuoteDismissReason) => void;
  onToggleCompareTray: (target: RecruitmentTarget) => void;
  onCompareTarget: (target: RecruitmentTarget) => void;
  onLogAgentQuote?: (target: RecruitmentTarget) => void;
  onToggleTrack: (target: RecruitmentTarget) => void;
  nameButtonRef?: React.Ref<HTMLButtonElement>;
}

const ShortlistTargetCard: React.FC<ShortlistTargetCardProps> = memo(
  ({
    item,
    cardSelectionId,
    isCardSelected,
    isPinned,
    inCompareTray,
    isDismissMenuOpen,
    isMobileViewport,
    currencySymbol,
    quote,
    diffBadges,
    eligibilityContext,
    passportFilter,
    showLoanRealismBadge,
    hasSaveAgentQuote,
    hasClearAgentQuote,
    onToggleSelect,
    onOpenTargetCard,
    onRestoreDismissedTarget,
    onToggleDismissMenu,
    onQuickDismissTarget,
    onToggleCompareTray,
    onCompareTarget,
    onLogAgentQuote,
    onToggleTrack,
    nameButtonRef,
  }) => {
    const { target } = item;
    const relevantAttributes = isMobileViewport ? [] : getPositionRelevantAttributes(target);
    const wageLabel =
      item.budget.expectedWagePw > 0
        ? `${formatWeeklyWage(item.budget.expectedWagePw, currencySymbol)}${
            item.budget.netWeeklyWageDelta !== null
              ? ` (${formatSignedWeeklyWageDelta(item.budget.netWeeklyWageDelta, currencySymbol, 'compact').replace(/\/wk$/, '')})`
              : ''
          }`
        : MISSING_VALUE;
    const wageExactTitle =
      item.budget.expectedWagePw > 0
        ? `Exact: ${formatExactWeeklyWage(item.budget.expectedWagePw, currencySymbol)}${
            item.budget.netWeeklyWageDelta !== null
              ? ` (${formatSignedWeeklyWageDelta(item.budget.netWeeklyWageDelta, currencySymbol, 'exact')})`
              : ''
          }`
        : undefined;
    const { primary: feePrimary, qualifier: feeQualifier } = splitFeeLabel(item.budget.feeLabel);
    const roleFitSummary = `${item.ipRoleFitPct}% · ${item.bestIpRole}`;
    const quoteBadge = quote ? formatAgentQuoteBadge(quote, currencySymbol) : null;
    const unavailableReason = getShortlistUnavailableReason(target, quote);
    const isDismissedOrUnwilling =
      Boolean(quote?.dismissReason) || quote?.interest === 'not_interested';
    const eligibility = evaluateTargetEligibility(target, eligibilityContext);

    return (
      <article
        className={`relative rounded-xl border p-3 sm:p-4 desktop-shell:p-3 space-y-2 sm:space-y-3 desktop-shell:space-y-2 text-left transition hover:border-emerald-400/60 ${
          isCardSelected
            ? unavailableReason
              ? 'border-emerald-500/70 surface-recessed'
              : 'border-emerald-500/70 bg-emerald-950/20'
            : unavailableReason
              ? 'surface-recessed border-slate-700/80 border-dashed'
              : item.tier === 'direct_xi_upgrade'
                ? 'border-emerald-500/45 bg-emerald-950/15'
                : item.tier === 'fills_gap_now'
                  ? 'border-sky-500/40 bg-sky-950/15'
                  : item.tier === 'monitor_budget_blocked'
                    ? 'border-amber-500/35 bg-amber-950/10'
                    : 'border-slate-800 bg-slate-900/70'
        }`}
      >
        {/* Line 1: Full-width Header + Multi-Select Checkbox, followed by dedicated Verdict Badge row */}
        <div className="space-y-1.5">
          <ShortlistCardHeader
            selectionId={cardSelectionId}
            isCardSelected={isCardSelected}
            onToggleSelect={onToggleSelect}
            name={target.name}
            onOpen={() => onOpenTargetCard(target)}
            position={target.primaryPosition}
            age={target.age}
            club={target.currentClub || 'Free Agent'}
            nationality={target.nationality}
            secondNationality={target.secondNationality}
            nameButtonRef={nameButtonRef}
            trailingAction={
              hasSaveAgentQuote || hasClearAgentQuote ? (
                <div className="relative z-10 shrink-0 ml-auto">
                  {isDismissedOrUnwilling ? (
                    <button
                      type="button"
                      onClick={() => onRestoreDismissedTarget(target)}
                      aria-label={`Restore ${target.name} to active shortlist`}
                      className="min-h-[44px] desktop-shell:min-h-[32px] inline-flex items-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/15 hover:bg-emerald-500/25 px-2 py-1 type-meta font-semibold text-emerald-200 transition cursor-pointer"
                    >
                      <RotateCcw className="h-3 w-3 shrink-0" aria-hidden="true" />
                      <span>Restore</span>
                    </button>
                  ) : hasSaveAgentQuote ? (
                    <DisclosureButton
                      expanded={isDismissMenuOpen}
                      controlsId={`shortlist-dismiss-menu-${target.uid}`}
                      aria-label={`Dismiss ${target.name} from active shortlist`}
                      onClick={() => onToggleDismissMenu(target.uid)}
                      className={`min-h-[44px] desktop-shell:min-h-[32px] inline-flex items-center gap-1 rounded-lg border px-2 py-1 type-meta font-semibold transition cursor-pointer ${
                        isDismissMenuOpen
                          ? 'border-rose-500/50 bg-rose-500/20 text-rose-200'
                          : 'border-slate-700 bg-slate-800/70 hover:bg-slate-800 text-slate-300 hover:text-rose-200'
                      }`}
                    >
                      <X className="h-3 w-3 shrink-0" aria-hidden="true" />
                      <span>Dismiss</span>
                    </DisclosureButton>
                  ) : null}
                </div>
              ) : undefined
            }
          />
          <ShortlistTargetBadgeRow
            tierTone={item.badgeTone}
            tierLabel={item.tierLabel}
            target={target}
            diffBadges={diffBadges}
            extraPills={[
              ...(eligibility.shortBadgeLabel
                ? [
                    {
                      id: 'eligibility-warning',
                      label: eligibility.shortBadgeLabel,
                      ariaLabel: eligibility.shortBadgeLabel,
                      tone: 'warning' as const,
                      priority: STATUS_PRIORITY.availabilityWarning,
                    },
                  ]
                : []),
              ...(eligibility.hasEuEeaPassport &&
              (passportFilter === 'EU_EEA' || eligibility.hasDualNationality)
                ? [
                    {
                      id: 'eu-eea-passport',
                      label: 'EU / EEA Passport',
                      ariaLabel: 'EU / EEA Passport',
                      tone: 'positive' as const,
                      priority: STATUS_PRIORITY.secondaryMeta,
                    },
                  ]
                : []),
              ...(eligibility.needsNoWorkPermit &&
              (passportFilter === 'NO_WORK_PERMIT' || eligibility.hasDualNationality)
                ? [
                    {
                      id: 'no-work-permit',
                      label: 'No Work Permit',
                      ariaLabel: 'No Work Permit',
                      tone: 'positive' as const,
                      priority: STATUS_PRIORITY.secondaryMeta,
                    },
                  ]
                : []),
              ...(item.willingness && item.willingness.verdict !== 'Unknown'
                ? [
                    {
                      id: 'willingness',
                      label: `Rep: ${item.willingness.verdict}`,
                      ariaLabel: `Reputation willingness: ${item.willingness.verdict}`,
                      tone:
                        item.willingness.verdict === 'Likely'
                          ? ('positive' as const)
                          : item.willingness.verdict === 'Possible'
                            ? ('warning' as const)
                            : ('critical' as const),
                      priority:
                        item.willingness.verdict === 'Likely'
                          ? STATUS_PRIORITY.secondaryMeta
                          : item.willingness.verdict === 'Possible'
                            ? STATUS_PRIORITY.contractWarning
                            : STATUS_PRIORITY.availabilityCritical,
                    },
                  ]
                : []),
              ...((showLoanRealismBadge ||
                item.budget.dealRoute === 'loan_option' ||
                item.target.isLoanCandidate) &&
              item.loanRealism
                ? [
                    {
                      id: 'loan-realism',
                      label: item.loanRealism.badgeLabel,
                      ariaLabel: item.loanRealism.badgeLabel,
                      tone:
                        item.loanRealism.verdict === 'Realistic'
                          ? ('positive' as const)
                          : item.loanRealism.verdict === 'Stretch'
                            ? ('warning' as const)
                            : ('critical' as const),
                      priority:
                        item.loanRealism.verdict === 'Realistic'
                          ? STATUS_PRIORITY.secondaryMeta
                          : item.loanRealism.verdict === 'Stretch'
                            ? STATUS_PRIORITY.contractWarning
                            : STATUS_PRIORITY.availabilityCritical,
                    },
                  ]
                : []),
            ]}
          />
          {eligibility.fifaMinorWarning && (
            <div className="rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2 type-meta text-amber-200 flex items-start gap-1.5">
              <AlertTriangle
                className="h-3.5 w-3.5 text-amber-400 shrink-0 mt-0.5"
                aria-hidden="true"
              />
              <span>{eligibility.fifaMinorWarning}</span>
            </div>
          )}
          {!eligibility.fifaMinorWarning && eligibility.dualPassportNote && (
            <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 type-meta text-emerald-200">
              {eligibility.dualPassportNote}
            </div>
          )}
        </div>

        {isDismissMenuOpen && hasSaveAgentQuote && (
          <div
            id={`shortlist-dismiss-menu-${target.uid}`}
            role="group"
            aria-label={`Dismiss reason for ${target.name}`}
            className="relative z-10 surface-recessed rounded-lg p-2 space-y-1.5"
          >
            <div className="type-meta font-semibold text-slate-300">Dismiss reason:</div>
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  'unwilling',
                  'too_expensive',
                  'wrong_profile',
                  'signed_elsewhere',
                  'other',
                ] as const
              ).map((reason) => (
                <button
                  key={reason}
                  type="button"
                  onClick={() => onQuickDismissTarget(target, reason)}
                  className="min-h-[44px] desktop-shell:min-h-[32px] rounded-lg border border-rose-500/40 bg-rose-500/15 hover:bg-rose-500/25 px-2 py-1 type-meta font-semibold text-rose-200 transition cursor-pointer"
                >
                  {AGENT_QUOTE_DISMISS_REASON_LABELS[reason]}
                </button>
              ))}
            </div>
          </div>
        )}

        {quoteBadge && (
          <div className="flex flex-wrap items-center gap-1.5">
            <StatusBadge
              tone={
                quoteBadge.tone === 'emerald'
                  ? 'positive'
                  : quoteBadge.tone === 'amber'
                    ? 'warning'
                    : 'critical'
              }
            >
              {quoteBadge.label}
            </StatusBadge>
            {quote?.notes && (
              <span className="type-meta text-slate-400 truncate">{quote.notes}</span>
            )}
          </div>
        )}

        {/* Line 2 (Compact shell): Balanced unboxed inline stat strip */}
        {isMobileViewport && (
          <div className="desktop-shell:hidden flex flex-wrap items-center gap-x-2 gap-y-0.5 type-meta font-mono tabular-nums text-slate-300">
            <span className="font-semibold text-emerald-300">
              {item.ipRoleFitPct}% {item.bestIpRole}
            </span>
            <span className="text-slate-400">·</span>
            <span className="text-slate-200">{item.budget.feeLabel}</span>
            <span className="text-slate-400">·</span>
            <span className="text-amber-300">{wageLabel}</span>
            <span className="text-slate-400">·</span>
            <span className="font-sans text-sky-200">{item.character.personalityLabel}</span>
          </div>
        )}

        {/* Desktop 4-KPI Grid & 4 Position-Relevant Attributes (desktop-shell) */}
        {!isMobileViewport && (
          <>
            <div className="hidden desktop-shell:grid desktop-shell:grid-cols-2 gap-x-3 gap-y-2 desktop-shell:gap-y-1.5 surface-recessed rounded-lg p-3 desktop-shell:p-2">
              <div className="min-w-0">
                <div className="type-label text-slate-400 truncate">FM27 Role Fit</div>
                <div
                  className="mt-0.5 text-sm sm:text-base font-semibold leading-tight text-emerald-300 truncate"
                  title={roleFitSummary}
                >
                  {roleFitSummary}
                </div>
              </div>
              <div className="min-w-0">
                <div className="type-label text-slate-400 truncate">Personality</div>
                <div
                  className="mt-0.5 text-sm sm:text-base font-semibold leading-tight text-sky-200 truncate"
                  title={item.character.personalityLabel}
                >
                  {item.character.personalityLabel}
                </div>
              </div>
              <div className="min-w-0" title={item.budget.feeLabel}>
                <div className="type-label text-slate-400 truncate">Deal / Fee</div>
                <div className="mt-0.5 font-mono text-sm sm:text-base font-bold leading-tight tabular-nums text-slate-200 truncate">
                  {feePrimary}
                </div>
                {feeQualifier && (
                  <div className="type-meta text-slate-400 leading-tight">{feeQualifier}</div>
                )}
              </div>
              <div className="min-w-0">
                <div className="type-label text-slate-400 truncate">Wage vs Squad</div>
                <div
                  className="mt-0.5 font-mono text-sm sm:text-base font-bold leading-tight tabular-nums text-amber-300 truncate"
                  title={wageExactTitle}
                >
                  {wageLabel}
                </div>
              </div>
            </div>

            <div className="hidden desktop-shell:flex desktop-shell:flex-wrap desktop-shell:items-center desktop-shell:justify-between gap-2 surface-recessed rounded-lg px-3 py-2 desktop-shell:py-1.5 type-meta font-mono tabular-nums">
              {target.seasonStats ? (
                <>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-slate-200">
                    <span className="text-slate-400 font-sans">Season:</span>
                    <span>{formatPlayedMinutes(target.seasonStats.minutes)}</span>
                    <span className="text-slate-400">·</span>
                    <span className="font-semibold text-white">
                      {target.seasonStats.averageRating !== null
                        ? `${target.seasonStats.averageRating.toFixed(2)} rtg`
                        : MISSING_VALUE}
                    </span>
                    {target.seasonStats.minutes >= 450 &&
                      target.seasonStats.ratingVsLeaguePeer !== null && (
                        <span
                          className={
                            target.seasonStats.ratingVsLeaguePeer >= 0
                              ? 'text-emerald-300'
                              : 'text-amber-300'
                          }
                        >
                          ({target.seasonStats.ratingVsLeaguePeer > 0 ? '+' : ''}
                          {target.seasonStats.ratingVsLeaguePeer.toFixed(2)})
                        </span>
                      )}
                    <span className="text-slate-400">·</span>
                    <span className="text-slate-300">
                      {target.seasonStats.goalsPer90 !== null
                        ? `${target.seasonStats.goalsPer90.toFixed(2)} G/90`
                        : MISSING_VALUE}{' '}
                      ·{' '}
                      {target.seasonStats.assistsPer90 !== null
                        ? `${target.seasonStats.assistsPer90.toFixed(2)} A/90`
                        : MISSING_VALUE}
                    </span>
                  </div>
                  {target.seasonStats.minutes >= 450 &&
                    target.seasonStats.goalsMinusXg !== null &&
                    Math.abs(target.seasonStats.goalsMinusXg) >= 0.5 && (
                      <StatusBadge
                        tone={target.seasonStats.goalsMinusXg > 0 ? 'positive' : 'warning'}
                        className="font-semibold"
                      >
                        {target.seasonStats.goalsMinusXg > 0 ? '+' : ''}
                        {target.seasonStats.goalsMinusXg.toFixed(2)} vs xG
                      </StatusBadge>
                    )}
                </>
              ) : (
                <span className="text-slate-400 font-sans">
                  Season: {MISSING_VALUE} · {MISSING_VALUE} rtg
                </span>
              )}
            </div>

            <div className="hidden sm:grid sm:grid-cols-4 divide-x divide-slate-800/80 surface-strip text-center font-mono">
              {relevantAttributes.map((attrChip) => (
                <div key={attrChip.label} className="px-2 py-1.5 desktop-shell:py-1 min-w-0">
                  <div className="type-label text-slate-400 truncate">{attrChip.label}</div>
                  <div
                    className={`mt-0.5 text-sm sm:text-base leading-tight tabular-nums ${
                      attrChip.value >= 14
                        ? 'text-emerald-300 font-bold'
                        : attrChip.value >= 11
                          ? 'text-slate-100 font-semibold'
                          : 'text-slate-400'
                    }`}
                  >
                    {attrChip.value}
                  </div>
                </div>
              ))}
            </div>
          </>
        )}

        {/* Line 3: Concise Headline (compact 1-line on mobile, full Now/Why on sm+) */}
        <div className="type-meta space-y-1 sm:border-t sm:border-slate-800/70 sm:pt-2 desktop-shell:pt-1.5">
          <div className="font-semibold text-slate-100 flex items-center gap-1">
            <Sparkles className="h-3 w-3 text-emerald-400 shrink-0" />
            <span className="truncate" title={item.headline}>
              {item.headline}
            </span>
          </div>
          {!isMobileViewport && (
            <ShortlistDesktopRationale text={item.howFitsNow} playerName={target.name} />
          )}
        </div>

        {/* Actions */}
        <div
          className={`relative z-10 grid grid-cols-2 ${
            onLogAgentQuote ? 'sm:grid-cols-4' : 'sm:grid-cols-3'
          } gap-1.5 pt-1 border-t border-slate-800/80`}
        >
          <CompareTrayToggleButton
            inCompareTray={inCompareTray}
            playerName={target.name}
            onToggle={() => onToggleCompareTray(target)}
            layoutClassName="desktop-shell:min-h-[32px] min-w-0 type-meta"
          />
          <button
            type="button"
            onClick={() => onCompareTarget(target)}
            className="min-h-[44px] desktop-shell:min-h-[32px] min-w-0 max-w-full inline-flex items-center justify-center gap-1 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/35 px-2 py-1 type-meta font-semibold text-sky-300 whitespace-normal text-center leading-tight transition cursor-pointer"
          >
            <GitCompare className="h-3 w-3 shrink-0" />
            <span>Compare</span>
          </button>
          {onLogAgentQuote && (
            <button
              type="button"
              aria-label={
                quote ? `Edit Quote for ${target.name}` : `Log agent quote for ${target.name}`
              }
              onClick={() => onLogAgentQuote(target)}
              className={`min-h-[44px] desktop-shell:min-h-[32px] min-w-0 max-w-full inline-flex items-center justify-center gap-1 rounded-lg border px-2 py-1 type-meta font-semibold whitespace-normal text-center leading-tight transition cursor-pointer ${
                quote
                  ? 'bg-emerald-500/20 border-emerald-500/45 text-emerald-200'
                  : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-200'
              }`}
            >
              <span>{quote ? 'Edit Quote' : 'Quote'}</span>
            </button>
          )}
          <ToggleButton
            pressed={isPinned}
            aria-label={buildVisiblePrefixAriaLabel(isPinned ? 'Pinned' : 'Pin', target.name, ' ')}
            onClick={() => onToggleTrack(target)}
            className={`min-h-[44px] desktop-shell:min-h-[32px] min-w-0 max-w-full inline-flex items-center justify-center gap-1 rounded-lg border px-2 py-1 type-meta font-semibold whitespace-normal text-center leading-tight transition cursor-pointer ${
              isPinned
                ? 'bg-amber-500/20 border-amber-400/50 text-amber-200'
                : 'bg-emerald-500/15 hover:bg-emerald-500/25 border-emerald-500/35 text-emerald-300'
            }`}
          >
            {isPinned ? (
              <>
                <BookmarkCheck className="h-3 w-3 shrink-0" aria-hidden="true" /> ★ Pinned
              </>
            ) : (
              <>★ Pin</>
            )}
          </ToggleButton>
        </div>
      </article>
    );
  },
);

interface CustomShortlistEntryCardProps {
  entryId: string;
  advice: ShortlistTargetAdvice | null;
  player: PlayerRecord | null;
  shortlistId: string;
  isCardSelected: boolean;
  inCompareTray: boolean;
  quote: ShortlistAgentQuote | null;
  diffBadges: ReadonlyArray<ShortlistWatchlistChangeBadge>;
  linkedCase: RecruitmentCase | null;
  clubName?: string;
  currencySymbol: CurrencySymbol;
  onToggleSelect: (id: string) => void;
  onOpenTargetCard: (target: RecruitmentTarget) => void;
  onSelectPlayer?: (player: PlayerRecord) => void;
  onToggleCompareTray: (target: RecruitmentTarget) => void;
  onCompareTarget: (target: RecruitmentTarget) => void;
  onRemoveFromShortlist?: (shortlistId: string, entryId: string) => void;
  onUpdateCase?: (caseId: string, patch: Partial<RecruitmentCase>) => void;
  onDeleteCase?: (caseId: string) => void;
  nameButtonRef?: React.Ref<HTMLButtonElement>;
}

const CustomShortlistEntryCard: React.FC<CustomShortlistEntryCardProps> = memo(
  ({
    entryId,
    advice,
    player,
    shortlistId,
    isCardSelected,
    inCompareTray,
    quote,
    diffBadges,
    linkedCase,
    clubName,
    currencySymbol,
    onToggleSelect,
    onOpenTargetCard,
    onSelectPlayer,
    onToggleCompareTray,
    onCompareTarget,
    onRemoveFromShortlist,
    onUpdateCase,
    onDeleteCase,
    nameButtonRef,
  }) => {
    if (advice) {
      const { target } = advice;
      const customUnavailableReason = getShortlistUnavailableReason(target, quote);
      const customQuoteBadge = quote ? formatAgentQuoteBadge(quote, currencySymbol) : null;
      return (
        <article
          className={`relative rounded-xl border p-3 sm:p-4 space-y-3 text-left transition ${
            isCardSelected
              ? customUnavailableReason
                ? 'border-emerald-500/70 surface-recessed'
                : 'border-emerald-500/70 bg-slate-900/70'
              : customUnavailableReason
                ? 'surface-recessed border-slate-700/80 border-dashed hover:border-emerald-400/60'
                : 'border-slate-800 bg-slate-900/70 hover:border-emerald-400/60'
          }`}
        >
          <div className="space-y-1.5">
            <ShortlistCardHeader
              selectionId={entryId}
              isCardSelected={isCardSelected}
              onToggleSelect={onToggleSelect}
              name={target.name}
              onOpen={() => onOpenTargetCard(target)}
              position={target.primaryPosition}
              age={target.age}
              club={target.currentClub || 'Free Agent'}
              nationality={target.nationality}
              secondNationality={target.secondNationality}
              nameButtonRef={nameButtonRef}
            />
            <ShortlistTargetBadgeRow
              tierTone={advice.badgeTone}
              tierLabel={advice.tierLabel}
              target={target}
              diffBadges={diffBadges}
              unavailablePill={
                customUnavailableReason && target.transferValueState !== 'capped'
                  ? {
                      id: 'unavailable',
                      label:
                        customQuoteBadge?.label ??
                        (customUnavailableReason === 'not_interested'
                          ? 'Not Interested'
                          : 'Dismissed'),
                      ariaLabel:
                        customQuoteBadge?.label ??
                        (customUnavailableReason === 'not_interested'
                          ? 'Not Interested'
                          : 'Dismissed'),
                      tone: customUnavailableReason === 'dismissed' ? 'neutral' : 'critical',
                      priority:
                        customUnavailableReason === 'dismissed'
                          ? STATUS_PRIORITY.availabilityWarning
                          : STATUS_PRIORITY.availabilityCritical,
                    }
                  : undefined
              }
            />
          </div>

          <div className="surface-strip grid grid-cols-2 divide-x divide-slate-800/80">
            <div className="px-3 py-2 min-w-0">
              <div className="type-label text-slate-400 truncate">FM27 Role Fit</div>
              <div className="mt-0.5 text-sm sm:text-base font-semibold leading-tight text-emerald-300 truncate">
                {advice.ipRoleFitPct}% · {advice.bestIpRole}
              </div>
            </div>
            <div className="px-3 py-2 min-w-0">
              <div className="type-label text-slate-400 truncate">Deal / Fee</div>
              <div className="mt-0.5 font-mono text-sm sm:text-base font-bold leading-tight tabular-nums text-slate-200 truncate">
                {advice.budget.feeLabel}
              </div>
            </div>
          </div>

          {linkedCase && (onUpdateCase || onDeleteCase) && (
            <div className="relative z-10 flex items-center justify-between gap-2 surface-strip px-3 py-1.5">
              <span className="text-xs text-slate-300 truncate">
                Case: <strong className="text-emerald-300">{linkedCase.stage}</strong>
              </span>
              <div className="flex items-center gap-1 shrink-0">
                {onUpdateCase &&
                  linkedCase.stage !== 'Bid Submitted' &&
                  linkedCase.stage !== 'Contract Talks' &&
                  linkedCase.stage !== 'Agreed' && (
                    <button
                      type="button"
                      onClick={() => onUpdateCase(linkedCase.id, { stage: 'Bid Submitted' })}
                      className="min-h-[44px] desktop-shell:min-h-[36px] px-2 rounded-md border border-slate-700 bg-slate-800/70 text-xs font-medium text-slate-200 hover:text-white cursor-pointer"
                    >
                      Advance
                    </button>
                  )}
                {onDeleteCase && (
                  <button
                    type="button"
                    aria-label={`Delete recruitment case for ${target.name}`}
                    onClick={() => onDeleteCase(linkedCase.id)}
                    className="min-h-[44px] min-w-[44px] desktop-shell:min-h-[36px] desktop-shell:min-w-[36px] inline-flex items-center justify-center rounded-md text-slate-400 hover:text-rose-300 hover:bg-slate-800 cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>
            </div>
          )}

          <div className="relative z-10 flex flex-wrap gap-1.5 pt-1 border-t border-slate-800/80">
            <CompareTrayToggleButton
              inCompareTray={inCompareTray}
              playerName={target.name}
              onToggle={() => onToggleCompareTray(target)}
              layoutClassName="desktop-shell:min-h-[36px] flex-1 min-w-fit text-xs"
            />
            <button
              type="button"
              onClick={() => onCompareTarget(target)}
              className="min-h-[44px] desktop-shell:min-h-[36px] flex-1 min-w-fit max-w-full inline-flex items-center justify-center gap-1 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/35 px-2 py-1 text-xs font-semibold text-sky-300 whitespace-normal text-center leading-tight transition cursor-pointer"
            >
              <GitCompare className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span>Compare</span>
            </button>
            {onRemoveFromShortlist && (
              <button
                type="button"
                onClick={() => onRemoveFromShortlist(shortlistId, entryId)}
                className="min-h-[44px] desktop-shell:min-h-[36px] flex-1 min-w-fit max-w-full inline-flex items-center justify-center gap-1 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/35 px-2 py-1 text-xs font-semibold text-rose-200 whitespace-normal text-center leading-tight transition cursor-pointer"
              >
                <Trash2 className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span>Remove</span>
              </button>
            )}
          </div>
        </article>
      );
    }

    if (player) {
      const compareTarget = buildCompareTargetFromSquadPlayer(player, clubName);
      return (
        <article
          className={`relative rounded-xl border p-3 sm:p-4 space-y-3 text-left transition ${
            isCardSelected
              ? 'border-emerald-500/70 bg-slate-900/70'
              : 'border-slate-800 bg-slate-900/70 hover:border-emerald-400/60'
          }`}
        >
          <div className="space-y-1.5">
            <ShortlistCardHeader
              selectionId={entryId}
              isCardSelected={isCardSelected}
              onToggleSelect={onToggleSelect}
              name={player.name}
              onOpen={() => onSelectPlayer?.(player)}
              position={player.position}
              age={player.age}
              club={clubName || 'Managed Squad'}
              nationality={player.nation}
              nameButtonRef={nameButtonRef}
            />
            <div className="flex flex-wrap items-center gap-1.5">
              <StatusBadge tone="neutral" wrap className="font-bold max-w-full">
                {player.status || 'Squad'}
              </StatusBadge>
            </div>
          </div>

          <div className="surface-strip grid grid-cols-2 divide-x divide-slate-800/80">
            <div className="px-3 py-2 min-w-0">
              <div className="type-label text-slate-400 truncate">FM27 Role</div>
              <div className="mt-0.5 text-sm sm:text-base font-semibold leading-tight text-emerald-300 truncate">
                {player.ipRole || MISSING_VALUE}
              </div>
            </div>
            <div className="px-3 py-2 min-w-0">
              <div className="type-label text-slate-400 truncate">Wage / Contract</div>
              <div
                title={
                  player.wagePw > 0
                    ? `Exact: ${formatExactWeeklyWage(player.wagePw, currencySymbol)}`
                    : undefined
                }
                className="mt-0.5 font-mono text-sm sm:text-base font-bold leading-tight tabular-nums text-amber-300 truncate"
              >
                {player.wagePw > 0
                  ? formatWeeklyWage(player.wagePw, currencySymbol)
                  : MISSING_VALUE}{' '}
                · {formatDisplayDate(player.expires)}
              </div>
            </div>
          </div>

          <div className="relative z-10 grid grid-cols-2 gap-1.5 pt-1 border-t border-slate-800/80">
            <CompareTrayToggleButton
              inCompareTray={inCompareTray}
              playerName={player.name}
              onToggle={() => onToggleCompareTray(compareTarget)}
              layoutClassName="desktop-shell:min-h-[36px] min-w-0 text-xs"
            />
            {onRemoveFromShortlist && (
              <button
                type="button"
                onClick={() => onRemoveFromShortlist(shortlistId, entryId)}
                className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center justify-center gap-1 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/35 px-2 py-1 text-xs font-semibold text-rose-200 transition cursor-pointer"
              >
                <Trash2 className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span>Remove</span>
              </button>
            )}
          </div>
        </article>
      );
    }

    return (
      <article className="relative surface-elevated rounded-xl p-4 flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="heading-card text-slate-200 truncate">Saved Player ({entryId})</div>
          <p className="type-body text-slate-400">Not present in the current save.</p>
        </div>
        {onRemoveFromShortlist && (
          <button
            type="button"
            onClick={() => onRemoveFromShortlist(shortlistId, entryId)}
            className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center gap-1 rounded-lg border border-rose-500/35 bg-rose-500/15 px-3 py-1 text-xs font-semibold text-rose-200 cursor-pointer shrink-0"
          >
            Remove
          </button>
        )}
      </article>
    );
  },
);

const SHORTLIST_TIER_LABELS: Record<ShortlistFilterKey, string> = {
  ALL: 'All',
  direct_xi_upgrade: 'Upgrades for XI',
  PROVEN_PERFORMERS: 'Proven Performers',
  FREE_AGENT: 'Free Agents',
  BOSMAN_6M: 'Bosman ≤6m',
  EXPIRING_12M: 'Expiring ≤12m',
  ACTIONABLE: 'Budget-Ready',
  LOAN: 'Loans',
  fills_gap_now: 'Fills Gap',
  cheaper_squad_upgrade: 'Cheaper',
  future_succession: 'Future U23',
  monitor_budget_blocked: 'Blocked',
  below_squad_level: 'Below Squad Level',
  PINNED: '★ Pinned',
};

interface ShortlistViewProps {
  shortlistAudit: ShortlistAuditSummary;
  trackedTargets: RecruitmentTarget[];
  shortlists?: ShortlistRecord[];
  players?: PlayerRecord[];
  cases?: RecruitmentCase[];
  clubName?: string;
  saveDate?: string;
  wageBudgetWeekly?: number | null;
  managedClubCountry?: string | null;
  gameDateIso?: string | null;
  fastSync?: boolean;
  onRequestImport?: () => void;
  onRequestFullSync?: () => void;
  onUpdateCase?: (id: string, patch: Partial<RecruitmentCase>) => void;
  onDeleteCase?: (id: string) => void;
  onCreateShortlist?: (
    name: string,
    description: string,
    initialPlayerIds?: readonly string[],
  ) => void;
  onDeleteShortlist?: (id: string) => void;
  onAddToShortlist?: (shortlistId: string, playerId: string) => void;
  onAddPlayersToShortlist?: (shortlistId: string, playerIds: readonly string[]) => void;
  onRemoveFromShortlist?: (shortlistId: string, playerId: string) => void;
  onRemovePlayersFromShortlist?: (shortlistId: string, playerIds: readonly string[]) => void;
  onSetTargetsTrackedBulk?: (targets: readonly RecruitmentTarget[], track: boolean) => void;
  onImportScoutingTargets?: (
    targets: RecruitmentTarget[],
    meta: { fileName: string; parsedCount: number },
  ) => StorageWriteResult | boolean | void;
  onSelectPlayer?: (player: PlayerRecord) => void;
  snapshotResetNonce?: number;
  initialFiltersOpen?: boolean;
  drilldown?: ShortlistDrilldownState;
  agentQuotes?: ShortlistAgentQuoteMap;
  onLogAgentQuote?: (target: RecruitmentTarget) => void;
  onSaveAgentQuote?: (quote: ShortlistAgentQuote) => void;
  onClearAgentQuote?: (targetUid: number) => void;
  onAskAnalyst?: (prompt: string) => void;
  handleAskAnalystCompareShortlist: () => void;
  handleOpenTargetCard: (target: RecruitmentTarget) => void;
  setCompareTarget: (target: RecruitmentTarget | null) => void;
  handleToggleTrack: (target: RecruitmentTarget) => void;
  handleToggleCompareTray: (target: RecruitmentTarget) => void;
  compareTrayTargets?: RecruitmentTarget[];
  clubFinancesContent?: React.ReactNode;
}

const EMPTY_SHORTLISTS: ShortlistRecord[] = [];
const EMPTY_PLAYERS: PlayerRecord[] = [];
const EMPTY_CASES: RecruitmentCase[] = [];

export interface BulkComparePlan {
  toAdd: RecruitmentTarget[];
  skipped: number;
}

export function planBulkAddToCompare(
  targets: readonly RecruitmentTarget[],
  compareTrayTargets: readonly RecruitmentTarget[],
  maxSlots = 3,
): BulkComparePlan {
  const seenUids = new Set(compareTrayTargets.map((existing) => existing.uid));
  let remainingSlots = Math.max(0, maxSlots - compareTrayTargets.length);
  const toAdd: RecruitmentTarget[] = [];
  let skipped = 0;

  for (const target of targets) {
    if (seenUids.has(target.uid)) continue;
    if (remainingSlots <= 0) {
      skipped += 1;
      continue;
    }
    seenUids.add(target.uid);
    toAdd.push(target);
    remainingSlots -= 1;
  }

  return { toAdd, skipped };
}

function adviceSelectionKey(item: ShortlistTargetAdvice): string {
  return item.target.uid > 0 ? String(item.target.uid) : item.target.name;
}

function adviceToCsvRow(item: ShortlistTargetAdvice): ShortlistCsvRowInput {
  const { target } = item;
  const formattedExpires = formatDisplayDate(target.expires);
  const contractLabel = target.isFreeAgent
    ? 'Free Agent'
    : formattedExpires !== MISSING_VALUE
      ? formattedExpires
      : typeof target.contractExpiryMonths === 'number'
        ? `${target.contractExpiryMonths}m`
        : MISSING_VALUE;
  return {
    name: target.name,
    position: target.primaryPosition,
    age: target.age,
    nationality: formatNation(target.nationality),
    currentClub: target.currentClub || (target.isFreeAgent ? 'Free Agent' : MISSING_VALUE),
    tierLabel: item.tierLabel,
    bestIpRole: item.bestIpRole,
    ipRoleFitPct: item.ipRoleFitPct,
    personality: item.character.personalityLabel,
    feeLabel: item.budget.feeLabel,
    expectedWagePw: item.budget.expectedWagePw > 0 ? item.budget.expectedWagePw : null,
    contractLabel,
    headline: item.headline,
  };
}

function squadPlayerToCsvRow(player: PlayerRecord, clubName?: string): ShortlistCsvRowInput {
  return {
    name: player.name,
    position: player.position,
    age: player.age,
    nationality: formatNation(player.nation),
    currentClub: clubName || 'Managed Squad',
    tierLabel: player.status || 'Squad',
    bestIpRole: player.ipRole || MISSING_VALUE,
    ipRoleFitPct: null,
    personality: player.personality || MISSING_VALUE,
    feeLabel: 'In-Squad',
    expectedWagePw: player.wagePw > 0 ? player.wagePw : null,
    contractLabel: formatDisplayDate(player.expires),
    headline: player.notes || `${player.position} · ${player.ipRole || 'First-Team Option'}`,
  };
}

const EMPTY_AGENT_QUOTES: ShortlistAgentQuoteMap = {};

export function formatShortlistCardMetadata(input: {
  position: string;
  age: number | null | undefined;
  club: string;
  nationality: string | null | undefined;
  secondNationality?: string | null | undefined;
}): {
  position: string;
  ageLabel: string;
  clubLabel: string;
  nationalityLabel: string;
  fullText: string;
} {
  const position = input.position;
  const ageLabel = `${formatAge(input.age)}y`;
  const clubLabel = input.club;
  const nationalityLabel = input.secondNationality
    ? `${formatNation(input.nationality)} / ${formatNation(input.secondNationality)} (Dual)`
    : formatNation(input.nationality);
  const fullText = `${position} · ${ageLabel} · ${clubLabel} · ${nationalityLabel}`;
  return { position, ageLabel, clubLabel, nationalityLabel, fullText };
}

export function splitFeeLabel(feeLabel: string): {
  primary: string;
  qualifier: string | null;
} {
  const trimmed = feeLabel.trim();
  const parenStart = trimmed.indexOf(' (');
  if (parenStart > 0 && trimmed.endsWith(')')) {
    const primary = trimmed.slice(0, parenStart).trim();
    const rawQualifier = trimmed.slice(parenStart + 2, -1).trim();
    if (primary && rawQualifier) {
      const qualifier = rawQualifier.charAt(0).toUpperCase() + rawQualifier.slice(1);
      return { primary, qualifier };
    }
  }
  return { primary: trimmed, qualifier: null };
}

const EMPTY_COMPARE_TRAY_TARGETS: RecruitmentTarget[] = [];

const ShortlistViewInner: React.FC<ShortlistViewProps> = ({
  shortlistAudit,
  trackedTargets,
  shortlists = EMPTY_SHORTLISTS,
  players = EMPTY_PLAYERS,
  cases = EMPTY_CASES,
  clubName,
  saveDate,
  wageBudgetWeekly = null,
  managedClubCountry = null,
  gameDateIso = null,
  fastSync = false,
  onRequestImport,
  onRequestFullSync,
  onUpdateCase,
  onDeleteCase,
  onCreateShortlist,
  onDeleteShortlist,
  onAddToShortlist,
  onAddPlayersToShortlist,
  onRemoveFromShortlist,
  onRemovePlayersFromShortlist,
  onSetTargetsTrackedBulk,
  onImportScoutingTargets,
  onSelectPlayer,
  snapshotResetNonce = 0,
  initialFiltersOpen = false,
  drilldown,
  agentQuotes = EMPTY_AGENT_QUOTES,
  onLogAgentQuote,
  onSaveAgentQuote,
  onClearAgentQuote,
  onAskAnalyst,
  handleAskAnalystCompareShortlist,
  handleOpenTargetCard,
  setCompareTarget,
  handleToggleTrack,
  handleToggleCompareTray,
  compareTrayTargets: compareTrayTargetsProp,
  clubFinancesContent,
}) => {
  const contextCompareTrayTargets = useOptionalCompareTrayTargets();
  const compareTrayTargets =
    compareTrayTargetsProp ?? contextCompareTrayTargets ?? EMPTY_COMPARE_TRAY_TARGETS;
  const { currencySymbol } = useCurrency();
  const isMobileViewport = useIsMobileViewport('compact');
  const gridColumns = useShortlistGridColumns();
  const [clubFinancesOpen, setClubFinancesOpen] = useState(false);
  const clubFinancesDrawerId = useId();
  const clubFinancesTitleId = useId();
  const { registerTarget: registerShortlistFocusTarget, requestFocus: requestShortlistFocus } =
    useInlineFocusHandoff();
  const [activeListId, setActiveListId] = useState<string>(IN_GAME_SHORTLIST_ID);
  const [tierFilter, setTierFilter] = useState<ShortlistFilterKey>(drilldown?.tier ?? 'ALL');
  const [posFilter, setPosFilter] = useState<string>(drilldown?.position ?? 'ALL');
  const [search, setSearch] = useState<string>('');
  const deferredSearch = useDeferredValue(search);
  const normalizedDeferredSearch = useMemo(
    () => normalizeShortlistSearchQuery(deferredSearch),
    [deferredSearch],
  );
  const [sortBy, setSortBy] = useState<ShortlistSortKey>('upgrade');
  const [sortDir, setSortDir] = useState<SortDirection>('desc');
  const [filtersOpen, setFiltersOpen] = useState<boolean>(initialFiltersOpen);
  const [numericRanges, setNumericRanges] = useState<ShortlistNumericRangeFilters>(
    EMPTY_SHORTLIST_NUMERIC_RANGES,
  );
  const [preferredFootFilter, setPreferredFootFilter] =
    useState<ShortlistPreferredFootFilter>('ALL');
  const [nationalityFilter, setNationalityFilter] = useState<string>('');
  const [passportFilter, setPassportFilter] = useState<ShortlistPassportFilter>('ALL');
  const [hideForeignU18, setHideForeignU18] = useState<boolean>(false);
  const [hideAgreedFutureTransfers, setHideAgreedFutureTransfers] = useState<boolean>(false);
  const [hasReleaseClauseOnly, setHasReleaseClauseOnly] = useState<boolean>(false);
  const [signingRealismFilter, setSigningRealismFilter] =
    useState<ShortlistSigningRealismFilter>('ALL');
  const [loanRealismFilter, setLoanRealismFilter] = useState<ShortlistLoanRealismFilter>(
    drilldown?.loanRealism ?? 'ALL',
  );
  const [ipRoleFilter, setIpRoleFilter] = useState<string>(drilldown?.ipRole || 'ALL');
  const [oopRoleFilter, setOopRoleFilter] = useState<string>(drilldown?.oopRole || 'ALL');
  const [roleMatchMode, setRoleMatchMode] = useState<RoleMatchMode>('fit');
  const [roleFitMinPct, setRoleFitMinPct] = useState<number>(75);
  const [attributeRules, setAttributeRules] = useState<AttributeFilterRule[]>([]);
  const [activeDrilldownSlotLabel, setActiveDrilldownSlotLabel] = useState<string | null>(
    drilldown?.slotLabel ?? null,
  );
  const { isDemoMode, sessionResetNonce, storage: sessionStorage } = useWorkspaceSession();
  const { activeRoleWeights, hasAnyCustomWeights: hasCustomRoleWeights } = useRoleWeightProfiles();
  const [presets, setPresets] = useState<ShortlistFilterPreset[]>(() =>
    loadShortlistFilterPresets(sessionStorage),
  );
  const [activePresetId, setActivePresetId] = useState<string | null>(null);
  const [isImportingScouting, setIsImportingScouting] = useState<boolean>(false);
  const [showUnavailableTargets, setShowUnavailableTargets] = useState<boolean>(false);
  const [dismissMenuTargetUid, setDismissMenuTargetUid] = useState<number | null>(null);
  const [recheckBannerExpanded, setRecheckBannerExpanded] = useState<boolean>(false);
  const [autoClearedNames, setAutoClearedNames] = useState<string[]>([]);
  const autoClearedUidsRef = useRef<Set<number>>(new Set());
  const scoutingImportInputRef = useRef<HTMLInputElement | null>(null);
  const selection = useRowSelection();

  useEffect(() => {
    setPresets(loadShortlistFilterPresets(sessionStorage));
    setActivePresetId(null);
  }, [sessionStorage, snapshotResetNonce, sessionResetNonce]);

  useEffect(() => {
    if (isDemoMode) return;
    const unsubPresets = subscribeCrossTabStore('shortlistFilterPresets', () => {
      setPresets(loadShortlistFilterPresets(sessionStorage));
      setActivePresetId(null);
    });
    return () => {
      unsubPresets();
    };
  }, [isDemoMode, sessionStorage]);

  const activeSaveDate = useMemo(() => {
    const candidate = (gameDateIso ?? saveDate ?? '').trim();
    return candidate && candidate !== '--' ? candidate : undefined;
  }, [gameDateIso, saveDate]);

  const progressionArchive = useDeferredProgressionArchive({
    storage: sessionStorage,
    enabled: true,
    isDemoMode,
    subscribeCrossTab: true,
    sessionResetNonce,
    snapshotResetNonce,
  });

  const watchlistDiff = useMemo(
    () => selectLatestShortlistWatchlistDiff(progressionArchive, clubName, currencySymbol),
    [progressionArchive, clubName, currencySymbol],
  );

  const targetNameByUid = useMemo(() => {
    const map: Record<number, string> = {};
    for (const item of shortlistAudit.items) {
      if (item.target.uid > 0) {
        map[item.target.uid] = item.target.name;
      }
    }
    return map;
  }, [shortlistAudit.items]);

  const recheckReport = useMemo(
    () =>
      evaluateDismissedTargetRecheck({
        archive: progressionArchive,
        agentQuotes,
        clubName,
        currencySymbol,
        currentSquadPlayers: players,
        currentWageBudgetWeekly: wageBudgetWeekly,
        targetNameByUid,
      }),
    [
      progressionArchive,
      agentQuotes,
      clubName,
      currencySymbol,
      players,
      wageBudgetWeekly,
      targetNameByUid,
    ],
  );

  const adaptiveWageCeiling = useMemo(
    () => computeAdaptiveWageCeiling(agentQuotes, wageBudgetWeekly),
    [agentQuotes, wageBudgetWeekly],
  );

  useEffect(() => {
    if (!onClearAgentQuote || players.length === 0) return;
    const signedMatches = findDismissedTargetsInSquad(agentQuotes, players).filter(
      (match) => !autoClearedUidsRef.current.has(match.uid),
    );
    if (signedMatches.length === 0) return;
    for (const match of signedMatches) {
      autoClearedUidsRef.current.add(match.uid);
      onClearAgentQuote(match.uid);
    }
    setAutoClearedNames((prev) => {
      const next = [...prev];
      for (const match of signedMatches) {
        if (!next.includes(match.name)) next.push(match.name);
      }
      return next;
    });
  }, [agentQuotes, players, onClearAgentQuote]);

  const agentQuotesRef = useRef(agentQuotes);
  agentQuotesRef.current = agentQuotes;
  const visibleItemKeysRef = useRef<string[]>([]);

  const handleToggleDismissMenu = useCallback((uid: number) => {
    setDismissMenuTargetUid((prev) => (prev === uid ? null : uid));
  }, []);

  const handleQuickDismissTarget = useCallback(
    (target: RecruitmentTarget, reason: AgentQuoteDismissReason) => {
      if (!onSaveAgentQuote) return;
      const itemKey = String(target.uid || target.name);
      const neighborKeys = resolveNeighborFocusKeys(
        visibleItemKeysRef.current,
        itemKey,
        'shortlist-card:',
      );
      requestShortlistFocus([...neighborKeys, `shortlist-card:${itemKey}`, 'shortlist-search']);
      const existing = agentQuotesRef.current[String(target.uid)] ?? null;
      const today = new Date().toISOString().slice(0, 10);
      onSaveAgentQuote({
        targetUid: target.uid,
        interest: reason === 'unwilling' ? 'not_interested' : (existing?.interest ?? 'unsure'),
        dealType:
          existing?.dealType ??
          (target.isFreeAgent ? 'free' : target.isLoanCandidate ? 'loan_1yr' : 'permanent'),
        quotedWagePw: existing?.quotedWagePw ?? null,
        quotedFee: existing?.quotedFee ?? null,
        notes: existing?.notes,
        updatedAt: today,
        dismissReason: reason,
        dismissedAt: today,
        dismissedSaveDate: activeSaveDate,
        dismissedClubName: clubName?.trim() || undefined,
        dismissedWageBudgetWeekly: wageBudgetWeekly ?? null,
      });
      setDismissMenuTargetUid(null);
      feedback.info(
        `Dismissed ${target.name} (${AGENT_QUOTE_DISMISS_REASON_LABELS[reason]}) — use Hidden toggle to view`,
      );
    },
    [onSaveAgentQuote, activeSaveDate, clubName, wageBudgetWeekly, requestShortlistFocus],
  );

  const handleRestoreDismissedTargetByUid = useCallback(
    (uid: number, name: string) => {
      const result = restoreDismissedAgentQuote(agentQuotesRef.current, uid);
      if (result.action === 'noop') return;
      if (result.action === 'removed' && onClearAgentQuote) {
        onClearAgentQuote(uid);
      } else if (result.action === 'updated' && result.updatedQuote && onSaveAgentQuote) {
        onSaveAgentQuote(result.updatedQuote);
      }
      setDismissMenuTargetUid(null);
      feedback.success(`Restored ${name} to active shortlist`);
    },
    [onClearAgentQuote, onSaveAgentQuote],
  );

  const handleRestoreDismissedTarget = useCallback(
    (target: RecruitmentTarget) => {
      const itemKey = String(target.uid || target.name);
      const neighborKeys = resolveNeighborFocusKeys(
        visibleItemKeysRef.current,
        itemKey,
        'shortlist-card:',
      );
      requestShortlistFocus([`shortlist-card:${itemKey}`, ...neighborKeys, 'shortlist-search']);
      handleRestoreDismissedTargetByUid(target.uid, target.name);
    },
    [handleRestoreDismissedTargetByUid, requestShortlistFocus],
  );

  const handleKeepDismissedHidden = (item: DismissedTargetRecheckItem) => {
    if (!onSaveAgentQuote) return;
    const { updatedQuote } = keepDismissedAgentQuoteHidden(agentQuotes, {
      uid: item.uid,
      dismissReason: item.dismissReason,
      latestSaveDate: item.latestSaveDate,
      activeSaveDate,
      clubName,
      wageBudgetWeekly,
    });
    if (!updatedQuote) return;
    onSaveAgentQuote(updatedQuote);
    feedback.info(`Kept ${item.name} hidden until a newer save changes`);
  };

  const eligibilityContext = useMemo<FifaEligibilityContext>(
    () => ({
      managedClubCountry,
      gameDateIso,
    }),
    [managedClubCountry, gameDateIso],
  );

  const advancedFilters = useMemo<ShortlistAdvancedFilters>(
    () => ({
      ranges: numericRanges,
      preferredFoot: preferredFootFilter,
      nationality: nationalityFilter,
      passportFilter,
      hideForeignU18,
      hideAgreedFutureTransfers: showUnavailableTargets ? false : hideAgreedFutureTransfers,
      hasReleaseClause: hasReleaseClauseOnly,
      signingRealism: signingRealismFilter,
      loanRealism: loanRealismFilter,
      ipRole: ipRoleFilter,
      oopRole: oopRoleFilter,
      roleMatchMode,
      roleFitMinPct,
      attributeRules,
    }),
    [
      numericRanges,
      preferredFootFilter,
      nationalityFilter,
      passportFilter,
      hideForeignU18,
      hideAgreedFutureTransfers,
      showUnavailableTargets,
      hasReleaseClauseOnly,
      signingRealismFilter,
      loanRealismFilter,
      ipRoleFilter,
      oopRoleFilter,
      roleMatchMode,
      roleFitMinPct,
      attributeRules,
    ],
  );

  const activeAdvancedFilterCount = useMemo(
    () => countActiveShortlistAdvancedFilters(advancedFilters),
    [advancedFilters],
  );

  const hasAnyActiveFilter =
    activeAdvancedFilterCount > 0 ||
    tierFilter !== 'ALL' ||
    posFilter !== 'ALL' ||
    search.trim().length > 0;

  const handleResetAllFilters = useCallback(() => {
    requestShortlistFocus('shortlist-search');
    setTierFilter('ALL');
    setPosFilter('ALL');
    setSearch('');
    setNumericRanges(EMPTY_SHORTLIST_NUMERIC_RANGES);
    setPreferredFootFilter('ALL');
    setNationalityFilter('');
    setPassportFilter('ALL');
    setHideForeignU18(false);
    setHideAgreedFutureTransfers(false);
    setHasReleaseClauseOnly(false);
    setSigningRealismFilter('ALL');
    setLoanRealismFilter('ALL');
    setIpRoleFilter('ALL');
    setOopRoleFilter('ALL');
    setRoleMatchMode('fit');
    setRoleFitMinPct(75);
    setAttributeRules([]);
    setActiveDrilldownSlotLabel(null);
    setActivePresetId(null);
  }, [requestShortlistFocus]);

  const handleApplyPreset = (preset: ShortlistFilterPreset) => {
    if (preset.tierFilter) setTierFilter(preset.tierFilter);
    if (preset.posFilter) setPosFilter(preset.posFilter);
    setNumericRanges({
      age: { min: preset.ranges.age?.min ?? null, max: preset.ranges.age?.max ?? null },
      wage: { min: preset.ranges.wage?.min ?? null, max: preset.ranges.wage?.max ?? null },
      fee: { min: preset.ranges.fee?.min ?? null, max: preset.ranges.fee?.max ?? null },
      expiryMonths: {
        min: preset.ranges.expiryMonths?.min ?? null,
        max: preset.ranges.expiryMonths?.max ?? null,
      },
      heightCm: {
        min: preset.ranges.heightCm?.min ?? null,
        max: preset.ranges.heightCm?.max ?? null,
      },
      releaseClause: {
        min: preset.ranges.releaseClause?.min ?? null,
        max: preset.ranges.releaseClause?.max ?? null,
      },
      minutes: {
        min: preset.ranges.minutes?.min ?? null,
        max: preset.ranges.minutes?.max ?? null,
      },
      averageRating: {
        min: preset.ranges.averageRating?.min ?? null,
        max: preset.ranges.averageRating?.max ?? null,
      },
    });
    setPreferredFootFilter(preset.preferredFoot ?? 'ALL');
    setNationalityFilter(preset.nationality ?? '');
    setPassportFilter(preset.passportFilter ?? 'ALL');
    setHideForeignU18(preset.hideForeignU18 === true);
    setHideAgreedFutureTransfers(preset.hideAgreedFutureTransfers === true);
    setHasReleaseClauseOnly(preset.hasReleaseClause === true);
    setSigningRealismFilter(preset.signingRealism ?? 'ALL');
    setLoanRealismFilter(preset.loanRealism ?? 'ALL');
    setIpRoleFilter(preset.ipRole);
    setOopRoleFilter(preset.oopRole);
    setRoleMatchMode(preset.roleMatchMode);
    setRoleFitMinPct(preset.roleFitMinPct);
    setAttributeRules(preset.attributeRules.map((rule) => ({ ...rule })));
    setActiveDrilldownSlotLabel(null);
    setActivePresetId(preset.id);
    feedback.info(`Applied filter preset "${preset.name}"`);
  };

  const handleSavePreset = (name: string) => {
    const { preset, next } = createShortlistFilterPreset(presets, {
      name,
      tierFilter,
      posFilter,
      ranges: numericRanges,
      preferredFoot: preferredFootFilter,
      nationality: nationalityFilter,
      passportFilter,
      hideForeignU18,
      hideAgreedFutureTransfers,
      hasReleaseClause: hasReleaseClauseOnly,
      signingRealism: signingRealismFilter,
      loanRealism: loanRealismFilter,
      ipRole: ipRoleFilter,
      oopRole: oopRoleFilter,
      roleMatchMode,
      roleFitMinPct,
      attributeRules,
    });
    const writeResult = saveShortlistFilterPresets(next, sessionStorage);
    setPresets(next);
    setActivePresetId(preset.id);
    if (!writeResult.ok) {
      emitStorageQuotaWarning({
        storeKey: SHORTLIST_FILTER_PRESETS_STORAGE_KEY,
        featureLabel: 'Shortlist filter presets',
        quotaExceeded: writeResult.quotaExceeded,
      });
      return;
    }
    feedback.success(`Saved filter preset "${preset.name}"`);
  };

  const handleRenamePreset = (id: string, nextName: string) => {
    const next = renameShortlistFilterPreset(presets, id, nextName);
    const writeResult = saveShortlistFilterPresets(next, sessionStorage);
    setPresets(next);
    if (!writeResult.ok) {
      emitStorageQuotaWarning({
        storeKey: SHORTLIST_FILTER_PRESETS_STORAGE_KEY,
        featureLabel: 'Shortlist filter presets',
        quotaExceeded: writeResult.quotaExceeded,
      });
    }
  };

  const handleDeletePreset = (id: string) => {
    const deleted = presets.find((entry) => entry.id === id);
    if (!deleted) return;
    const previousPresets = presets.map((entry) => ({
      ...entry,
      ranges: {
        age: { ...entry.ranges.age },
        wage: { ...entry.ranges.wage },
        fee: { ...entry.ranges.fee },
        expiryMonths: { ...entry.ranges.expiryMonths },
        heightCm: { ...entry.ranges.heightCm },
        releaseClause: { ...entry.ranges.releaseClause },
        minutes: { ...entry.ranges.minutes },
        averageRating: { ...entry.ranges.averageRating },
      },
      attributeRules: entry.attributeRules.map((rule) => ({ ...rule })),
    }));
    const previousActivePresetId = activePresetId;

    const next = deleteShortlistFilterPreset(presets, id);
    const writeResult = saveShortlistFilterPresets(next, sessionStorage);
    setPresets(next);
    if (activePresetId === id) setActivePresetId(null);
    if (!writeResult.ok) {
      emitStorageQuotaWarning({
        storeKey: SHORTLIST_FILTER_PRESETS_STORAGE_KEY,
        featureLabel: 'Shortlist filter presets',
        quotaExceeded: writeResult.quotaExceeded,
      });
      return;
    }

    let undone = false;
    feedback.undo(`Deleted filter preset "${deleted.name}"`, () => {
      if (undone) return;
      undone = true;
      const restoreResult = saveShortlistFilterPresets(previousPresets, sessionStorage);
      setPresets(previousPresets);
      setActivePresetId(previousActivePresetId);
      if (!restoreResult.ok) {
        emitStorageQuotaWarning({
          storeKey: SHORTLIST_FILTER_PRESETS_STORAGE_KEY,
          featureLabel: 'Shortlist filter presets',
          quotaExceeded: restoreResult.quotaExceeded,
        });
      }
    });
  };

  const handleScoutingFilesSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0 || !onImportScoutingTargets || isImportingScouting) return;
    setIsImportingScouting(true);
    let outerFileFormat: 'csv' | 'html' | 'htm' | 'rtf' | 'txt' = 'txt';
    try {
      const [
        {
          parseFmStructuredExport,
          mapParsedPlayersToRecruitmentTargets,
          mergeRecruitmentTargetsByName,
        },
        { classifyImportFileKind, trackImportFileRejected, trackImportStarted },
        { trackFeatureOpen },
        { captureEvent, reportWorkflowFailure },
        { resolveSquadViewFileFormat, trackSquadViewImported },
      ] = await Promise.all([
        import('../../utils/fmFileImporter'),
        import('../../utils/activationFunnel'),
        import('../../utils/usageSignals'),
        import('../../utils/telemetry'),
        import('../../utils/returnSignals'),
      ]);
      outerFileFormat = files[0] ? resolveSquadViewFileFormat(files[0].name) : 'txt';
      let mergedTargets: RecruitmentTarget[] = [];
      const failedFiles: Array<{ name: string; reason: string }> = [];
      const parsedFileSummaries: Array<{
        fileFormat: ReturnType<typeof resolveSquadViewFileFormat>;
        playerCount: number;
        attributeCoverageCount: number;
        hasWages: boolean;
      }> = [];
      for (const file of files) {
        const fileKind = classifyImportFileKind(file);
        if (fileKind !== 'squad_view') {
          const rejectedKind = fileKind === 'fm_save' ? 'unsupported' : fileKind;
          trackImportFileRejected({
            fileKind: rejectedKind,
            entryPoint: 'shortlist_view',
          });
          const reason =
            fileKind === 'fmf_archive'
              ? 'FM archive (.fmf) — export a CSV/HTML/RTF/TXT view instead'
              : fileKind === 'fm_save'
                ? 'FM save (.fm) — use Full Sync instead'
                : fileKind === 'backup_json'
                  ? 'backup JSON — use Restore Backup instead'
                  : fileKind === 'image'
                    ? 'image file — export a CSV/HTML/RTF/TXT view instead'
                    : 'unsupported file type — export a CSV/HTML/RTF/TXT view instead';
          failedFiles.push({ name: file.name, reason });
          continue;
        }
        const fileFormat = resolveSquadViewFileFormat(file.name);
        outerFileFormat = fileFormat;
        trackImportStarted({
          fileKind: 'squad_view',
          entryPoint: 'shortlist_view',
          isRetry: false,
        });
        try {
          const text = await file.text();
          const parsed = parseFmStructuredExport(text, file.name);
          if (parsed.parsedPlayers.length === 0) {
            const failureReason =
              parsed.validation.status === 'missing_columns' ? 'missing_columns' : 'no_player_rows';
            captureEvent('squad_view_import_failed', {
              file_format: fileFormat,
              failure_reason: failureReason,
            });
            const reason =
              failureReason === 'missing_columns'
                ? 'missing required columns'
                : 'no player rows found';
            failedFiles.push({ name: file.name, reason });
            continue;
          }
          const mapped = mapParsedPlayersToRecruitmentTargets(parsed.parsedPlayers, {
            referenceDate: parsed.detectedDate,
          });
          parsedFileSummaries.push({
            fileFormat,
            playerCount: mapped.length,
            attributeCoverageCount: parsed.attributeCoverageCount,
            hasWages: parsed.hasWagesSynced,
          });
          mergedTargets = mergeRecruitmentTargetsByName(mergedTargets, mapped);
        } catch (err) {
          reportWorkflowFailure({
            scope: 'recruitment.shortlist_import',
            stage: 'parse_file',
            error: err,
            context: { fileType: fileFormat },
            event: {
              name: 'squad_view_import_failed',
              properties: {
                file_format: fileFormat,
                failure_reason: 'parse_error',
              },
            },
          });
          failedFiles.push({ name: file.name, reason: 'could not be read' });
        }
      }
      const formatFailures = () =>
        failedFiles.map((entry) => `${entry.name} (${entry.reason})`).join(', ');
      if (mergedTargets.length === 0) {
        const detail = failedFiles.length > 0 ? ` Failed files: ${formatFailures()}.` : '';
        feedback.error(
          `Could not read scouting players from the selected file(s).${detail} Include Player Name and attributes, stats, wages, or value columns.`,
        );
        return;
      }
      const importResult = onImportScoutingTargets(mergedTargets, {
        fileName: files.length === 1 ? files[0].name : `${files.length} scouting files`,
        parsedCount: mergedTargets.length,
      });
      const persistFailed =
        importResult === false ||
        (typeof importResult === 'object' && importResult !== null && !importResult.ok);
      if (persistFailed) {
        for (const summary of parsedFileSummaries) {
          captureEvent('squad_view_import_failed', {
            file_format: summary.fileFormat,
            failure_reason: 'storage_quota',
          });
        }
        return;
      }
      trackFeatureOpen('squad_view_import');
      for (const summary of parsedFileSummaries) {
        trackSquadViewImported({
          fileFormat: summary.fileFormat,
          playerCount: summary.playerCount,
          attributeCoverageCount: summary.attributeCoverageCount,
          hasWages: summary.hasWages,
          fromDemo: isDemoMode,
          destination: 'recruitment_shortlist',
        });
      }
      const label = mergedTargets.length === 1 ? '1 target' : `${mergedTargets.length} targets`;
      const suffix = failedFiles.length > 0 ? ` Skipped: ${formatFailures()}.` : '';
      feedback.success(`Imported ${label} into Recruitment Shortlist.${suffix}`);
    } catch (err) {
      void import('../../utils/telemetry')
        .then(({ reportWorkflowFailure }) => {
          reportWorkflowFailure({
            scope: 'recruitment.shortlist_import',
            stage: 'unexpected_error',
            error: err,
            context: { fileType: outerFileFormat },
            event: {
              name: 'squad_view_import_failed',
              properties: {
                file_format: outerFileFormat,
                failure_reason: 'unexpected_error',
              },
            },
          });
        })
        .catch(() => {
          // Telemetry fallback must never interrupt UI error feedback.
        });
      feedback.error('Could not import the selected scouting view files. Please try again.');
    } finally {
      setIsImportingScouting(false);
    }
  };

  const trackedTargetKeys = useMemo(
    () => buildTrackedTargetKeySet(trackedTargets),
    [trackedTargets],
  );
  const compareTrayUidSet = useMemo(
    () => new Set<string>(compareTrayTargets.map((t) => String(t.uid))),
    [compareTrayTargets],
  );

  const inGameItems = useMemo(
    () => shortlistAudit.items.filter((item) => item.target.shortlistOrigin !== 'save_market_scan'),
    [shortlistAudit.items],
  );
  const marketScanItems = useMemo(
    () => shortlistAudit.items.filter((item) => item.target.shortlistOrigin === 'save_market_scan'),
    [shortlistAudit.items],
  );
  const expiringMarketItems = useMemo(
    () =>
      marketScanItems.filter(
        (item) => !item.target.marketCohort || item.target.marketCohort === 'expiring',
      ),
    [marketScanItems],
  );
  const releaseClauseItems = useMemo(
    () => marketScanItems.filter((item) => item.target.marketCohort === 'release_clause'),
    [marketScanItems],
  );
  const surplusPoolItems = useMemo(
    () => marketScanItems.filter((item) => item.target.marketCohort === 'surplus_pool'),
    [marketScanItems],
  );

  const activeCustomShortlist = useMemo(
    () => shortlists.find((list) => list.id === activeListId) ?? null,
    [shortlists, activeListId],
  );
  const effectiveListId = activeCustomShortlist
    ? activeCustomShortlist.id
    : activeListId === EXPIRING_MARKET_LIST_ID
      ? EXPIRING_MARKET_LIST_ID
      : activeListId === RELEASE_CLAUSES_MARKET_LIST_ID
        ? RELEASE_CLAUSES_MARKET_LIST_ID
        : activeListId === SURPLUS_POOL_MARKET_LIST_ID
          ? SURPLUS_POOL_MARKET_LIST_ID
          : IN_GAME_SHORTLIST_ID;
  const isExpiringMarketView = effectiveListId === EXPIRING_MARKET_LIST_ID;
  const isReleaseClausesView = effectiveListId === RELEASE_CLAUSES_MARKET_LIST_ID;
  const isSurplusPoolView = effectiveListId === SURPLUS_POOL_MARKET_LIST_ID;
  const isMarketScanView = isExpiringMarketView || isReleaseClausesView || isSurplusPoolView;
  const prevHasSearchRef = useRef(false);
  useEffect(() => {
    prevHasSearchRef.current = search.trim().length > 0;
  }, [search]);
  const handleSearchChange = useCallback(
    (nextValue: string) => {
      setSearch(nextValue);
      const nextHasSearch = nextValue.trim().length > 0;
      if (nextHasSearch !== prevHasSearchRef.current) {
        prevHasSearchRef.current = nextHasSearch;
        captureEvent('shortlist_controls_changed', {
          control: 'search',
          list_scope: activeCustomShortlist
            ? 'custom'
            : isMarketScanView
              ? 'market_scan'
              : 'in_game',
          has_search: nextHasSearch,
        });
      }
    },
    [activeCustomShortlist, isMarketScanView],
  );
  const activeSourceItems = isExpiringMarketView
    ? expiringMarketItems
    : isReleaseClausesView
      ? releaseClauseItems
      : isSurplusPoolView
        ? surplusPoolItems
        : inGameItems;
  const activeMarketCohortLabel = isReleaseClausesView
    ? 'Release Clauses'
    : isSurplusPoolView
      ? 'Surplus / League Pool'
      : 'Expiring';

  const roleFitCustomPlayers = activeCustomShortlist ? players : EMPTY_PLAYERS;
  const roleFitMaps = useMemo(
    () =>
      computeShortlistRoleFitMaps(
        shortlistAudit.items,
        roleFitCustomPlayers,
        {
          roleMatchMode,
          ipRole: ipRoleFilter,
          oopRole: oopRoleFilter,
        },
        activeRoleWeights,
      ),
    [
      shortlistAudit.items,
      roleFitCustomPlayers,
      roleMatchMode,
      ipRoleFilter,
      oopRoleFilter,
      activeRoleWeights,
    ],
  );

  const handleSelectList = (
    nextListId: string,
    source: ShortlistMarketLensSourceValue = 'switcher',
  ) => {
    if (nextListId === activeListId) return;
    setActiveListId(nextListId);
    if (nextListId !== EXPIRING_MARKET_LIST_ID && tierFilter === 'BOSMAN_6M') {
      setTierFilter('ALL');
    }
    setSearch('');
    selection.clear();
    const lens: ShortlistMarketLensValue =
      nextListId === IN_GAME_SHORTLIST_ID
        ? 'in_game'
        : nextListId === EXPIRING_MARKET_LIST_ID
          ? 'expiring'
          : nextListId === RELEASE_CLAUSES_MARKET_LIST_ID
            ? 'release_clauses'
            : nextListId === SURPLUS_POOL_MARKET_LIST_ID
              ? 'surplus_pool'
              : 'custom';
    const resultCount =
      lens === 'in_game'
        ? inGameItems.length
        : lens === 'expiring'
          ? expiringMarketItems.length
          : lens === 'release_clauses'
            ? releaseClauseItems.length
            : lens === 'surplus_pool'
              ? surplusPoolItems.length
              : (shortlists.find((list) => list.id === nextListId)?.playerIds.length ?? 0);
    captureEvent('shortlist_market_lens_changed', {
      lens,
      source,
      result_count: resultCount,
    });
  };

  const handleDeleteShortlistClick = (id: string) => {
    if (activeListId === id) {
      setActiveListId(IN_GAME_SHORTLIST_ID);
      setSearch('');
      selection.clear();
    }
    onDeleteShortlist?.(id);
  };

  const casesByPlayerKey = useMemo(() => {
    const map = new Map<string, RecruitmentCase>();
    for (const entry of cases) {
      if (entry.playerId) map.set(entry.playerId, entry);
      map.set(entry.playerName.trim().toLowerCase(), entry);
    }
    return map;
  }, [cases]);

  const adviceByKey = useMemo(() => {
    const map = new Map<string, ShortlistTargetAdvice>();
    for (const item of shortlistAudit.items) {
      if (item.target.uid > 0) map.set(String(item.target.uid), item);
      if (item.syntheticPlayer?.id) map.set(item.syntheticPlayer.id, item);
      map.set(item.target.name, item);
    }
    return map;
  }, [shortlistAudit.items]);

  const playersByKey = useMemo(() => {
    const map = new Map<string, PlayerRecord>();
    for (const player of players) {
      map.set(player.id, player);
      if (typeof player.uid === 'number' && player.uid > 0) {
        map.set(String(player.uid), player);
      }
    }
    return map;
  }, [players]);

  const hiddenCustomCount = useMemo(() => {
    if (!activeCustomShortlist) return 0;
    let count = 0;
    for (const entryId of activeCustomShortlist.playerIds) {
      const advice = adviceByKey.get(entryId);
      if (!advice) continue;
      const quote = agentQuotes[String(advice.target.uid)] ?? null;
      if (
        isShortlistTargetUnavailableOrDismissed(advice.target, quote) ||
        (hideAgreedFutureTransfers && advice.target.hasAgreedFutureTransfer === true)
      ) {
        count += 1;
      }
    }
    return count;
  }, [activeCustomShortlist, adviceByKey, agentQuotes, hideAgreedFutureTransfers]);

  const customListEntries = useMemo(() => {
    if (!activeCustomShortlist) return [];
    const query = normalizedDeferredSearch;
    return activeCustomShortlist.playerIds
      .map((entryId) => {
        const advice = adviceByKey.get(entryId) ?? null;
        const player = advice ? null : (playersByKey.get(entryId) ?? null);
        return { entryId, advice, player };
      })
      .filter(({ entryId, advice, player }) => {
        if (advice) {
          const quote = agentQuotes[String(advice.target.uid)] ?? null;
          if (
            !showUnavailableTargets &&
            isShortlistTargetUnavailableOrDismissed(advice.target, quote)
          ) {
            return false;
          }
          if (posFilter !== 'ALL' && advice.bucketCode !== posFilter) return false;
          if (query && !matchesShortlistSearch(advice, deferredSearch, query)) return false;
          if (
            !matchesShortlistAdvancedFilters(
              advice,
              advancedFilters,
              roleFitMaps,
              eligibilityContext,
            )
          ) {
            return false;
          }
          return true;
        }
        if (player) {
          return matchesCustomPlayerFilters(player, {
            posFilter,
            search: deferredSearch,
            normalizedSearch: query,
            advancedFilters,
            fitMaps: roleFitMaps,
          });
        }
        if (activeAdvancedFilterCount > 0 || posFilter !== 'ALL') return false;
        return !query || entryId.toLowerCase().includes(query);
      });
  }, [
    activeCustomShortlist,
    adviceByKey,
    playersByKey,
    agentQuotes,
    showUnavailableTargets,
    deferredSearch,
    normalizedDeferredSearch,
    posFilter,
    advancedFilters,
    roleFitMaps,
    eligibilityContext,
    activeAdvancedFilterCount,
  ]);

  useEffect(() => {
    if (!drilldown || drilldown.requestId === 0) return;
    handleResetAllFilters();
    setActiveListId(IN_GAME_SHORTLIST_ID);
    setTierFilter(drilldown.tier);
    setPosFilter(drilldown.position);
    if (drilldown.loanRealism) {
      setLoanRealismFilter(drilldown.loanRealism);
    }
    if (drilldown.ipRole || drilldown.oopRole) {
      setIpRoleFilter(drilldown.ipRole || 'ALL');
      setOopRoleFilter(drilldown.oopRole || 'ALL');
      setRoleMatchMode('fit');
    }
    setActiveDrilldownSlotLabel(drilldown.slotLabel ?? null);
  }, [
    drilldown?.requestId,
    drilldown?.tier,
    drilldown?.position,
    drilldown?.loanRealism,
    drilldown?.ipRole,
    drilldown?.oopRole,
    drilldown?.slotLabel,
    handleResetAllFilters,
  ]);

  const hiddenInGameCount = useMemo(() => {
    let count = 0;
    for (const item of activeSourceItems) {
      const quote = agentQuotes[String(item.target.uid)] ?? null;
      if (
        isShortlistTargetUnavailableOrDismissed(item.target, quote) ||
        (hideAgreedFutureTransfers && item.target.hasAgreedFutureTransfer === true)
      ) {
        count += 1;
      }
    }
    return count;
  }, [activeSourceItems, agentQuotes, hideAgreedFutureTransfers]);

  const hiddenInGameSearchMatches = useMemo(
    () =>
      countHiddenSearchMatches(activeSourceItems, deferredSearch, {
        hideAgreedFutureTransfers: !showUnavailableTargets && hideAgreedFutureTransfers,
        hideUnavailableOrDismissed: !showUnavailableTargets,
        isUnavailableOrDismissed: (item) =>
          isShortlistTargetUnavailableOrDismissed(
            item.target,
            agentQuotes[String(item.target.uid)] ?? null,
          ),
      }),
    [
      activeSourceItems,
      deferredSearch,
      showUnavailableTargets,
      hideAgreedFutureTransfers,
      agentQuotes,
    ],
  );

  const hiddenCustomSearchMatches = useMemo(() => {
    if (!activeCustomShortlist) {
      return { totalHiddenMatches: 0, agreedTransferMatches: 0, unavailableOrDismissedMatches: 0 };
    }
    const customAdviceItems: ShortlistTargetAdvice[] = [];
    for (const entryId of activeCustomShortlist.playerIds) {
      const advice = adviceByKey.get(entryId);
      if (advice) customAdviceItems.push(advice);
    }
    return countHiddenSearchMatches(customAdviceItems, deferredSearch, {
      hideAgreedFutureTransfers: !showUnavailableTargets && hideAgreedFutureTransfers,
      hideUnavailableOrDismissed: !showUnavailableTargets,
      isUnavailableOrDismissed: (item) =>
        isShortlistTargetUnavailableOrDismissed(
          item.target,
          agentQuotes[String(item.target.uid)] ?? null,
        ),
    });
  }, [
    activeCustomShortlist,
    adviceByKey,
    deferredSearch,
    showUnavailableTargets,
    hideAgreedFutureTransfers,
    agentQuotes,
  ]);

  const visibleSourceItems = useMemo(() => {
    if (showUnavailableTargets) return activeSourceItems;
    return activeSourceItems.filter((item) => {
      const quote = agentQuotes[String(item.target.uid)] ?? null;
      return !isShortlistTargetUnavailableOrDismissed(item.target, quote);
    });
  }, [activeSourceItems, agentQuotes, showUnavailableTargets]);

  const filterTrackedTargets = tierFilter === 'PINNED' ? trackedTargets : EMPTY_TRACKED_TARGETS;
  const filterTrackedTargetKeys =
    tierFilter === 'PINNED' ? trackedTargetKeys : EMPTY_TRACKED_TARGET_KEYS;

  const filteredItems = useMemo(() => {
    const normalizedSearch = normalizedDeferredSearch;
    const matching = visibleSourceItems.filter((item) => {
      if (
        !matchesShortlistTierFilter(item, tierFilter, filterTrackedTargets, filterTrackedTargetKeys)
      ) {
        return false;
      }
      if (posFilter !== 'ALL' && item.bucketCode !== posFilter) return false;
      if (normalizedSearch && !matchesShortlistSearch(item, deferredSearch, normalizedSearch)) {
        return false;
      }
      if (
        !matchesShortlistAdvancedFilters(item, advancedFilters, roleFitMaps, eligibilityContext)
      ) {
        return false;
      }
      return true;
    });
    return sortShortlistItems(matching, sortBy, sortDir);
  }, [
    visibleSourceItems,
    tierFilter,
    posFilter,
    deferredSearch,
    normalizedDeferredSearch,
    filterTrackedTargets,
    filterTrackedTargetKeys,
    advancedFilters,
    roleFitMaps,
    eligibilityContext,
    sortBy,
    sortDir,
  ]);

  const nearMisses = useMemo(
    () =>
      findShortlistNearMisses({
        allItems: activeSourceItems,
        matchedItems: filteredItems,
        tierFilter,
        posFilter,
        search: deferredSearch,
        trackedTargets: filterTrackedTargets,
        trackedTargetKeys: filterTrackedTargetKeys,
        agentQuotes,
        advancedFilters,
        ipRoleFitByKey: roleFitMaps.ipRoleFitByKey,
        oopRoleFitByKey: roleFitMaps.oopRoleFitByKey,
        eligibilityContext,
        currencySymbol,
        limit: 3,
      }),
    [
      activeSourceItems,
      filteredItems,
      tierFilter,
      posFilter,
      deferredSearch,
      filterTrackedTargets,
      filterTrackedTargetKeys,
      agentQuotes,
      advancedFilters,
      roleFitMaps,
      eligibilityContext,
      currencySymbol,
    ],
  );

  const handleRelaxFilter = (
    action: ShortlistRelaxAction,
    focusCandidates: readonly string[] = ['shortlist-search'],
  ) => {
    requestShortlistFocus(focusCandidates);
    if (action.kind === 'clear_pos') setPosFilter('ALL');
    else if (action.kind === 'clear_tier') setTierFilter('ALL');
    else if (action.kind === 'clear_search') setSearch('');
    else if (action.kind === 'clear_range') {
      setNumericRanges((prev) => ({
        ...prev,
        [action.field]: { min: null, max: null },
      }));
      setActivePresetId(null);
    } else if (action.kind === 'clear_ip_role') {
      setIpRoleFilter('ALL');
      setActivePresetId(null);
    } else if (action.kind === 'clear_oop_role') {
      setOopRoleFilter('ALL');
      setActivePresetId(null);
    } else if (action.kind === 'clear_preferred_foot') {
      setPreferredFootFilter('ALL');
      setActivePresetId(null);
    } else if (action.kind === 'clear_nationality') {
      setNationalityFilter('');
      setActivePresetId(null);
    } else if (action.kind === 'clear_passport_filter') {
      setPassportFilter('ALL');
      setActivePresetId(null);
    } else if (action.kind === 'clear_hide_foreign_u18') {
      setHideForeignU18(false);
      setActivePresetId(null);
    } else if (action.kind === 'clear_hide_agreed_transfers') {
      setHideAgreedFutureTransfers(false);
      setActivePresetId(null);
    } else if (action.kind === 'clear_has_release_clause') {
      setHasReleaseClauseOnly(false);
      setActivePresetId(null);
    } else if (action.kind === 'clear_signing_realism') {
      setSigningRealismFilter('ALL');
      setActivePresetId(null);
    } else if (action.kind === 'clear_loan_realism') {
      setLoanRealismFilter('ALL');
      setActivePresetId(null);
    } else if (action.kind === 'clear_attribute_rule') {
      setAttributeRules((prev) => prev.filter((rule) => rule.id !== action.ruleId));
      setActivePresetId(null);
    }
  };

  // A save can carry hundreds of shortlisted players, and each card is heavy, so
  // render a page at a time instead of the whole shortlist at once.
  const [visibleLimit, setVisibleLimit] = useState(SHORTLIST_PAGE_SIZE);
  useEffect(() => {
    setVisibleLimit(SHORTLIST_PAGE_SIZE);
  }, [tierFilter, posFilter, deferredSearch, sortBy, sortDir, advancedFilters]);
  const visibleItems = useMemo(
    () => takeLeadingWindow(filteredItems, visibleLimit),
    [filteredItems, visibleLimit],
  );

  const [customVisibleLimit, setCustomVisibleLimit] = useState(SHORTLIST_PAGE_SIZE);
  useEffect(() => {
    setCustomVisibleLimit(SHORTLIST_PAGE_SIZE);
  }, [
    activeCustomShortlist?.id,
    posFilter,
    deferredSearch,
    sortBy,
    sortDir,
    advancedFilters,
    showUnavailableTargets,
  ]);
  const visibleCustomListEntries = useMemo(
    () => takeLeadingWindow(customListEntries, customVisibleLimit),
    [customListEntries, customVisibleLimit],
  );

  const quickCounts = useMemo(
    () => ({
      ...countShortlistQuickFilters(visibleSourceItems),
      bosman6m: countShortlistBosman6m(visibleSourceItems),
      provenPerformers: countShortlistProvenPerformers(visibleSourceItems),
    }),
    [visibleSourceItems],
  );

  const activeTierCounts = useMemo(() => {
    let directUpgrades = 0;
    let actionable = 0;
    let loans = 0;
    let gapFillers = 0;
    let cheaperBackups = 0;
    let futureSuccessors = 0;
    let budgetBlocked = 0;
    let pinned = 0;
    for (const item of visibleSourceItems) {
      if (item.tier === 'direct_xi_upgrade') directUpgrades += 1;
      else if (item.tier === 'fills_gap_now') gapFillers += 1;
      else if (item.tier === 'cheaper_squad_upgrade') cheaperBackups += 1;
      else if (item.tier === 'future_succession') futureSuccessors += 1;
      else if (item.tier === 'monitor_budget_blocked') budgetBlocked += 1;
      if (item.isActionable) actionable += 1;
      if (item.budget.dealRoute === 'loan_option') loans += 1;
      if (isScoutTargetTrackedInSet(trackedTargetKeys, item.target)) pinned += 1;
    }
    return {
      directUpgrades,
      actionable,
      loans,
      gapFillers,
      cheaperBackups,
      futureSuccessors,
      budgetBlocked,
      pinned,
    };
  }, [visibleSourceItems, trackedTargetKeys]);

  const shortlistChips = useMemo(() => {
    const baseChips: Array<{ id: ShortlistFilterKey; label: string; count: number }> = [
      { id: 'ALL', label: `All (${visibleSourceItems.length})`, count: visibleSourceItems.length },
      ...(isExpiringMarketView
        ? [
            {
              id: 'BOSMAN_6M' as const,
              label: `Bosman ≤6m (${quickCounts.bosman6m})`,
              count: quickCounts.bosman6m,
            },
            {
              id: 'FREE_AGENT' as const,
              label: `Free Agents (${quickCounts.freeAgents})`,
              count: quickCounts.freeAgents,
            },
            {
              id: 'EXPIRING_12M' as const,
              label: `Expiring ≤12m (${quickCounts.expiring12m})`,
              count: quickCounts.expiring12m,
            },
            {
              id: 'direct_xi_upgrade' as const,
              label: `Upgrades for XI (${activeTierCounts.directUpgrades})`,
              count: activeTierCounts.directUpgrades,
            },
            {
              id: 'PROVEN_PERFORMERS' as const,
              label: `Proven Performers (${quickCounts.provenPerformers})`,
              count: quickCounts.provenPerformers,
            },
            {
              id: 'ACTIONABLE' as const,
              label: `Budget-Ready (${activeTierCounts.actionable})`,
              count: activeTierCounts.actionable,
            },
          ]
        : [
            {
              id: 'direct_xi_upgrade' as const,
              label: `Upgrades for XI (${activeTierCounts.directUpgrades})`,
              count: activeTierCounts.directUpgrades,
            },
            {
              id: 'PROVEN_PERFORMERS' as const,
              label: `Proven Performers (${quickCounts.provenPerformers})`,
              count: quickCounts.provenPerformers,
            },
            {
              id: 'FREE_AGENT' as const,
              label: `Free Agents (${quickCounts.freeAgents})`,
              count: quickCounts.freeAgents,
            },
            {
              id: 'EXPIRING_12M' as const,
              label: `Expiring ≤12m (${quickCounts.expiring12m})`,
              count: quickCounts.expiring12m,
            },
            {
              id: 'ACTIONABLE' as const,
              label: `Budget-Ready (${activeTierCounts.actionable})`,
              count: activeTierCounts.actionable,
            },
            {
              id: 'LOAN' as const,
              label: `Loans (${activeTierCounts.loans})`,
              count: activeTierCounts.loans,
            },
          ]),
      {
        id: 'fills_gap_now',
        label: `Fills Gap (${activeTierCounts.gapFillers})`,
        count: activeTierCounts.gapFillers,
      },
      {
        id: 'cheaper_squad_upgrade',
        label: `Cheaper (${activeTierCounts.cheaperBackups})`,
        count: activeTierCounts.cheaperBackups,
      },
      {
        id: 'future_succession',
        label: `Future U23 (${activeTierCounts.futureSuccessors})`,
        count: activeTierCounts.futureSuccessors,
      },
      {
        id: 'monitor_budget_blocked',
        label: `Blocked (${activeTierCounts.budgetBlocked})`,
        count: activeTierCounts.budgetBlocked,
      },
      {
        id: 'PINNED',
        label: `★ Pinned (${activeTierCounts.pinned})`,
        count: activeTierCounts.pinned,
      },
    ];
    return baseChips
      .filter((chip) => chip.id === 'ALL' || chip.id === tierFilter || chip.count > 0)
      .map(({ id, label }) => ({ id, label }));
  }, [visibleSourceItems.length, isExpiringMarketView, quickCounts, activeTierCounts, tierFilter]);

  const activeTierToolbarChips = useMemo(() => {
    if (tierFilter === 'ALL') return undefined;
    const activeChip = shortlistChips.find((chip) => chip.id === tierFilter);
    return [
      {
        id: tierFilter,
        label: `${activeChip?.label ?? tierFilter} ×`,
      },
    ];
  }, [tierFilter, shortlistChips]);

  const activeFiltersButtonCount =
    activeAdvancedFilterCount + (!activeCustomShortlist && tierFilter !== 'ALL' ? 1 : 0);

  const selectedInGameItems = useMemo(
    () => filteredItems.filter((item) => selection.selectedIds.has(adviceSelectionKey(item))),
    [filteredItems, selection.selectedIds],
  );

  const selectedCustomEntries = useMemo(
    () => customListEntries.filter((entry) => selection.selectedIds.has(entry.entryId)),
    [customListEntries, selection.selectedIds],
  );

  const allSelectedInGamePinned = useMemo(
    () =>
      selectedInGameItems.length > 0 &&
      selectedInGameItems.every((item) =>
        isScoutTargetTrackedInSet(trackedTargetKeys, item.target),
      ),
    [selectedInGameItems, trackedTargetKeys],
  );

  const handleExportActiveCsv = async () => {
    const rows: ShortlistCsvRowInput[] = activeCustomShortlist
      ? customListEntries
          .filter((entry) => entry.advice || entry.player)
          .map((entry) =>
            entry.advice
              ? adviceToCsvRow(entry.advice)
              : squadPlayerToCsvRow(entry.player!, clubName),
          )
      : filteredItems.map(adviceToCsvRow);
    if (rows.length === 0) return;
    const outcome = await runTrackedReportExport(
      {
        reportKind: 'shortlist',
        format: 'csv',
        scope: 'shortlist.csv_export',
        failureStage: 'download',
        prepareStage: 'prepare',
        message: 'Active shortlist CSV download failed',
        prepareMessage: 'Active shortlist CSV export preparation failed',
      },
      async () => {
        const [{ buildShortlistCsv, buildSluggedCsvFileName }, { downloadTextFile }] =
          await Promise.all([
            import('../../utils/reportExport'),
            import('../../utils/reportDelivery'),
          ]);
        const csv = buildShortlistCsv(rows);
        const csvPrefix = isReleaseClausesView
          ? 'fm27-release-clauses'
          : isSurplusPoolView
            ? 'fm27-surplus-pool'
            : isExpiringMarketView
              ? 'fm27-expiring-market'
              : 'fm27-shortlist';
        const filename = buildSluggedCsvFileName(
          csvPrefix,
          activeCustomShortlist ? activeCustomShortlist.name : clubName,
        );
        return downloadTextFile(filename, csv);
      },
    );
    if (outcome.ok) {
      feedback.success(
        `Exported ${rows.length} ${rows.length === 1 ? 'target' : 'targets'} to CSV`,
      );
    } else if (outcome.stage === 'prepare') {
      feedback.error('Could not load CSV export tools. Check your connection and try again.');
    } else {
      feedback.error('Could not download CSV in this browser.');
    }
  };

  const handleExportSelectedCsv = async () => {
    const rows: ShortlistCsvRowInput[] = activeCustomShortlist
      ? selectedCustomEntries
          .filter((entry) => entry.advice || entry.player)
          .map((entry) =>
            entry.advice
              ? adviceToCsvRow(entry.advice)
              : squadPlayerToCsvRow(entry.player!, clubName),
          )
      : selectedInGameItems.map(adviceToCsvRow);
    if (rows.length === 0) return;
    const outcome = await runTrackedReportExport(
      {
        reportKind: 'shortlist',
        format: 'csv',
        scope: 'shortlist.csv_export',
        failureStage: 'download',
        prepareStage: 'prepare',
        message: 'Selected shortlist CSV download failed',
        prepareMessage: 'Selected shortlist CSV export preparation failed',
      },
      async () => {
        const [{ buildShortlistCsv, buildSluggedCsvFileName }, { downloadTextFile }] =
          await Promise.all([
            import('../../utils/reportExport'),
            import('../../utils/reportDelivery'),
          ]);
        const csv = buildShortlistCsv(rows);
        const csvPrefix = isReleaseClausesView
          ? 'fm27-release-clauses-selected'
          : isSurplusPoolView
            ? 'fm27-surplus-pool-selected'
            : isExpiringMarketView
              ? 'fm27-expiring-market-selected'
              : 'fm27-shortlist-selected';
        const filename = buildSluggedCsvFileName(
          csvPrefix,
          activeCustomShortlist ? activeCustomShortlist.name : clubName,
        );
        return downloadTextFile(filename, csv);
      },
    );
    if (outcome.ok) {
      feedback.success(
        `Exported ${rows.length} selected ${rows.length === 1 ? 'target' : 'targets'} to CSV`,
      );
    } else if (outcome.stage === 'prepare') {
      feedback.error('Could not load CSV export tools. Check your connection and try again.');
    } else {
      feedback.error('Could not download CSV in this browser.');
    }
  };

  const handleBulkAddToShortlist = (shortlistId: string) => {
    const ids = activeCustomShortlist
      ? selectedCustomEntries.map((entry) => entry.entryId)
      : selectedInGameItems.map(adviceSelectionKey);
    if (ids.length === 0) return;
    if (onAddPlayersToShortlist) {
      onAddPlayersToShortlist(shortlistId, ids);
    } else if (onAddToShortlist) {
      for (const id of ids) onAddToShortlist(shortlistId, id);
      feedback.success(
        `Added ${ids.length} ${ids.length === 1 ? 'target' : 'targets'} to shortlist`,
      );
    }
    selection.clear();
  };

  const handleBulkPin = () => {
    if (selectedInGameItems.length === 0) return;
    const targets = selectedInGameItems.map((item) => item.target);
    if (onSetTargetsTrackedBulk) {
      onSetTargetsTrackedBulk(targets, true);
    } else {
      for (const target of targets) {
        if (!isScoutTargetTrackedInSet(trackedTargetKeys, target)) handleToggleTrack(target);
      }
    }
    selection.clear();
  };

  const handleBulkUnpin = () => {
    if (selectedInGameItems.length === 0) return;
    const targets = selectedInGameItems.map((item) => item.target);
    if (onSetTargetsTrackedBulk) {
      onSetTargetsTrackedBulk(targets, false);
    } else {
      for (const target of targets) {
        if (isScoutTargetTrackedInSet(trackedTargetKeys, target)) handleToggleTrack(target);
      }
    }
    selection.clear();
  };

  const handleBulkRemoveFromCustomList = () => {
    if (!activeCustomShortlist || selectedCustomEntries.length === 0) return;
    const ids = selectedCustomEntries.map((entry) => entry.entryId);
    if (onRemovePlayersFromShortlist) {
      onRemovePlayersFromShortlist(activeCustomShortlist.id, ids);
    } else if (onRemoveFromShortlist) {
      for (const id of ids) onRemoveFromShortlist(activeCustomShortlist.id, id);
    }
    selection.clear();
  };

  const handleBulkAddToCompare = () => {
    const targets: RecruitmentTarget[] = activeCustomShortlist
      ? selectedCustomEntries
          .map((entry) =>
            entry.advice
              ? entry.advice.target
              : entry.player
                ? buildCompareTargetFromSquadPlayer(entry.player, clubName)
                : null,
          )
          .filter((t): t is RecruitmentTarget => t !== null)
      : selectedInGameItems.map((item) => item.target);

    if (targets.length === 0) return;

    const { toAdd, skipped } = planBulkAddToCompare(targets, compareTrayTargets);
    for (const target of toAdd) {
      handleToggleCompareTray(target);
    }
    const added = toAdd.length;
    if (added > 0 && skipped > 0) {
      feedback.info(`Added ${added} to Compare Tray (3-player maximum reached).`);
    } else if (added > 0) {
      feedback.success(`Added ${added} ${added === 1 ? 'player' : 'players'} to Compare Tray`);
    } else if (skipped > 0) {
      feedback.info('Compare tray holds up to 3 players — remove one first.');
    } else {
      feedback.info('Selected players are already in Compare Tray.');
    }
  };

  const withPresetReset =
    <T,>(
      setter: React.Dispatch<React.SetStateAction<T>>,
    ): React.Dispatch<React.SetStateAction<T>> =>
    (updater) => {
      setter(updater);
      setActivePresetId(null);
    };

  const renderToolbarFilterControls = ({
    positionAriaLabel,
    hiddenCount,
  }: {
    positionAriaLabel: string;
    hiddenCount: number;
  }) => (
    <div className="flex flex-wrap sm:flex-nowrap items-center gap-1.5 min-w-0 w-full sm:w-auto sm:flex-none">
      <select
        value={posFilter}
        onChange={(e) => setPosFilter(e.target.value)}
        className="min-w-[112px] flex-1 sm:flex-none min-h-[44px] desktop-shell:min-h-[36px] rounded-lg border border-slate-700 surface-recessed px-3 desktop-shell:px-2 py-1 text-base desktop-shell:text-xs font-semibold text-slate-100 sm:w-28 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
        aria-label={positionAriaLabel}
      >
        <option value="ALL">All Pos</option>
        {(['GK', 'RB', 'CB', 'LB', 'DM', 'CM', 'AM', 'W', 'ST'] as const).map((code) => (
          <option key={code} value={code}>
            {code}
          </option>
        ))}
      </select>
      {(tierFilter === 'LOAN' || loanRealismFilter !== 'ALL') && (
        <select
          value={loanRealismFilter}
          onChange={(e) => {
            const next = e.target.value as ShortlistLoanRealismFilter;
            if (next === loanRealismFilter) return;
            setLoanRealismFilter(next);
            setActivePresetId(null);
            captureEvent('shortlist_realism_filter_changed', {
              filter_kind: 'loan',
              filter_value: next,
              surface: 'toolbar',
            });
          }}
          className={`min-w-[140px] flex-1 sm:flex-none min-h-[44px] desktop-shell:min-h-[36px] rounded-lg border px-3 desktop-shell:px-2 py-1 text-base desktop-shell:text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
            loanRealismFilter !== 'ALL'
              ? 'bg-sky-500/15 border-sky-500/50 text-sky-200'
              : 'surface-recessed border-slate-700 text-slate-100'
          }`}
          aria-label="Quick Loan Realism filter"
        >
          <option value="ALL">Loan: All</option>
          <option value="REALISTIC">Loan: Realistic Only</option>
          <option value="REALISTIC_OR_STRETCH">Loan: Realistic + Stretch</option>
          <option value="HIDE_UNAVAILABLE">Loan: Hide Unavailable</option>
        </select>
      )}
      <DisclosureButton
        expanded={filtersOpen}
        controlsId="shortlist-filter-drawer"
        aria-haspopup={isMobileViewport ? undefined : 'dialog'}
        onClick={() => setFiltersOpen((open) => !open)}
        className={`min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center gap-1.5 rounded-lg border px-3 desktop-shell:px-2 py-1 text-xs font-semibold transition cursor-pointer shrink-0 ${
          filtersOpen || activeFiltersButtonCount > 0
            ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-200'
            : 'surface-recessed border-slate-700 text-slate-200 hover:border-slate-500'
        }`}
      >
        <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
        <span>
          Filters
          {activeFiltersButtonCount > 0 ? ` (${activeFiltersButtonCount})` : ''}
        </span>
      </DisclosureButton>
      {(hiddenCount > 0 || showUnavailableTargets) && (
        <ToggleButton
          pressed={showUnavailableTargets}
          onClick={() => setShowUnavailableTargets((prev) => !prev)}
          className={`min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center gap-1.5 rounded-lg border px-3 desktop-shell:px-2 py-1 text-xs font-semibold transition cursor-pointer shrink-0 ${
            showUnavailableTargets
              ? 'bg-amber-500/20 border-amber-500/50 text-amber-200'
              : 'surface-recessed border-slate-700 text-slate-200 hover:border-slate-500'
          }`}
        >
          {showUnavailableTargets ? (
            <Eye className="h-3.5 w-3.5" aria-hidden="true" />
          ) : (
            <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          <span>Show Hidden ({hiddenCount})</span>
        </ToggleButton>
      )}
    </div>
  );

  const renderFilterDrawer = () =>
    filtersOpen ? (
      <ShortlistFilterDrawer
        filtersOpen={filtersOpen}
        onClose={() => setFiltersOpen(false)}
        tierChips={activeCustomShortlist ? undefined : shortlistChips}
        tierFilter={activeCustomShortlist ? undefined : tierFilter}
        onTierFilterChange={
          activeCustomShortlist
            ? undefined
            : (nextTier) => {
                const resolvedTier = nextTier as ShortlistFilterKey;
                setTierFilter(resolvedTier);
                if (resolvedTier !== tierFilter) {
                  captureEvent('shortlist_controls_changed', {
                    control: 'tier_chip',
                    list_scope: isMarketScanView ? 'market_scan' : 'in_game',
                    tier_filter: resolvedTier,
                  });
                }
              }
        }
        numericRanges={numericRanges}
        setNumericRanges={withPresetReset(setNumericRanges)}
        preferredFoot={preferredFootFilter}
        setPreferredFoot={withPresetReset(setPreferredFootFilter)}
        nationalityFilter={nationalityFilter}
        setNationalityFilter={withPresetReset(setNationalityFilter)}
        passportFilter={passportFilter}
        setPassportFilter={withPresetReset(setPassportFilter)}
        hideForeignU18={hideForeignU18}
        setHideForeignU18={withPresetReset(setHideForeignU18)}
        hideAgreedFutureTransfers={advancedFilters.hideAgreedFutureTransfers}
        setHideAgreedFutureTransfers={(next) => {
          setActivePresetId(null);
          setHideAgreedFutureTransfers((prev) => {
            const resolved = typeof next === 'function' ? next(prev) : next;
            if (resolved) {
              setShowUnavailableTargets(false);
            }
            return resolved;
          });
        }}
        managedClubCountry={managedClubCountry}
        hasReleaseClauseOnly={hasReleaseClauseOnly}
        setHasReleaseClauseOnly={withPresetReset(setHasReleaseClauseOnly)}
        signingRealism={signingRealismFilter}
        setSigningRealism={withPresetReset(setSigningRealismFilter)}
        loanRealism={loanRealismFilter}
        setLoanRealism={withPresetReset(setLoanRealismFilter)}
        ipRoleFilter={ipRoleFilter}
        setIpRoleFilter={withPresetReset(setIpRoleFilter)}
        oopRoleFilter={oopRoleFilter}
        setOopRoleFilter={withPresetReset(setOopRoleFilter)}
        roleMatchMode={roleMatchMode}
        setRoleMatchMode={withPresetReset(setRoleMatchMode)}
        roleFitMinPct={roleFitMinPct}
        setRoleFitMinPct={withPresetReset(setRoleFitMinPct)}
        attributeRules={attributeRules}
        setAttributeRules={withPresetReset(setAttributeRules)}
        presets={presets}
        activePresetId={activePresetId}
        onApplyPreset={handleApplyPreset}
        onSavePreset={handleSavePreset}
        onRenamePreset={handleRenamePreset}
        onDeletePreset={handleDeletePreset}
        hasAnyActiveFilter={hasAnyActiveFilter}
        onResetFilters={handleResetAllFilters}
      />
    ) : null;

  const renderHiddenSearchRecoveryBar = (summary: {
    totalHiddenMatches: number;
    agreedTransferMatches: number;
    unavailableOrDismissedMatches: number;
  }) => {
    if (summary.totalHiddenMatches <= 0 || !search.trim()) return null;
    const reasons: string[] = [];
    if (summary.agreedTransferMatches > 0) {
      reasons.push(
        summary.agreedTransferMatches === summary.totalHiddenMatches
          ? 'your opt-in Hide Future Contract Entries filter'
          : `${summary.agreedTransferMatches} future contract ${summary.agreedTransferMatches === 1 ? 'entry' : 'entries'} (opt-in filter)`,
      );
    }
    if (summary.unavailableOrDismissedMatches > 0) {
      reasons.push('availability or dismissed filters');
    }
    const reasonText = reasons.length > 0 ? reasons.join(' and ') : 'active hidden filters';
    return (
      <div
        data-testid="shortlist-hidden-search-recovery"
        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-200"
      >
        <span role="status" aria-live="polite" aria-atomic="true">
          <strong>{summary.totalHiddenMatches}</strong> matching{' '}
          {summary.totalHiddenMatches === 1 ? 'player is' : 'players are'} hidden by {reasonText}.
        </span>
        <button
          type="button"
          onClick={() => {
            requestShortlistFocus('shortlist-search');
            setShowUnavailableTargets(true);
            setHideAgreedFutureTransfers(false);
          }}
          className="min-h-[44px] desktop-shell:min-h-[30px] inline-flex items-center rounded-md border border-amber-500/50 bg-amber-500/20 hover:bg-amber-500/30 px-3 py-1 text-xs font-semibold text-amber-100 transition cursor-pointer shrink-0"
        >
          Show them
        </button>
      </div>
    );
  };

  const renderHiddenTargetsEmptyState = ({
    hiddenCount,
    title,
  }: {
    hiddenCount: number;
    title: string;
  }) => (
    <FilteredEmptyState
      title={title}
      description="Unwilling, not-for-sale, dismissed targets, and any targets hidden by your opt-in Hide Future Contract Entries filter are currently hidden to keep your active shortlist focused."
      activeFilters={[{ label: `${hiddenCount} Hidden`, tone: 'amber' }]}
      resetLabel={`Reveal ${hiddenCount} Hidden ${hiddenCount === 1 ? 'Target' : 'Targets'}`}
      onReset={() => {
        setShowUnavailableTargets(true);
        setHideAgreedFutureTransfers(false);
      }}
    />
  );

  const activeListHeadingBlock = (
    <div className="min-w-0">
      {activeCustomShortlist ? (
        <>
          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
            <div className="inline-flex items-center gap-1 min-w-0 max-w-full">
              <SectionHeading
                level={2}
                scale="section"
                className="text-white flex items-center gap-1.5 min-w-0"
              >
                <Bookmark className="h-4 w-4 text-emerald-400 shrink-0" aria-hidden="true" />
                <span className="break-words">
                  {activeCustomShortlist.name} ({activeCustomShortlist.playerIds.length})
                </span>
              </SectionHeading>
              {!isMobileViewport && (
                <span className="hidden desktop-shell:inline-flex shrink-0">
                  <MetricInfoPopover
                    icon="info"
                    title={activeCustomShortlist.name}
                    description={
                      activeCustomShortlist.description ||
                      'Custom shortlist saved in your command hub · Add players from the In-Game Shortlist, Market Scan cohorts, Squad table, or Player Detail modal.'
                    }
                    ariaLabel={`About ${activeCustomShortlist.name}`}
                  />
                </span>
              )}
            </div>
          </div>
          {isMobileViewport && (
            <p className="desktop-shell:hidden type-meta text-slate-400 break-words mt-0.5">
              {activeCustomShortlist.description || 'Custom shortlist saved in your command hub'}
            </p>
          )}
        </>
      ) : isMarketScanView ? (
        <>
          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
            <div className="inline-flex items-center gap-1 min-w-0 max-w-full">
              <SectionHeading
                level={2}
                scale="section"
                className="text-white flex items-center gap-1.5 min-w-0"
              >
                <Sparkles className="h-4 w-4 text-emerald-400 shrink-0" aria-hidden="true" />
                <span className="break-words">
                  {activeMarketCohortLabel} ({activeSourceItems.length})
                </span>
              </SectionHeading>
              {!isMobileViewport && (
                <span className="hidden desktop-shell:inline-flex shrink-0">
                  <MetricInfoPopover
                    icon="info"
                    title={activeMarketCohortLabel}
                    description="Scanned from your .fm save · Relative stars & visible attributes only"
                    ariaLabel={`About ${activeMarketCohortLabel}`}
                  />
                </span>
              )}
            </div>
            {activeTierCounts.actionable > 0 && (
              <StatusBadge tone="positive" wrap className="font-mono max-w-full">
                {activeTierCounts.actionable} Budget-Ready Moves
              </StatusBadge>
            )}
          </div>
          {isMobileViewport && (
            <p className="desktop-shell:hidden type-meta text-slate-400 break-words mt-0.5">
              Scanned from your .fm save · Relative stars &amp; visible attributes only
            </p>
          )}
        </>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
            <div className="inline-flex items-center gap-1 min-w-0 max-w-full">
              <SectionHeading
                level={2}
                scale="section"
                className="text-white flex items-center gap-1.5 min-w-0"
              >
                <Bookmark className="h-4 w-4 text-emerald-400 shrink-0" aria-hidden="true" />
                <span className="break-words">
                  Your In-Game FM27 Shortlist ({inGameItems.length})
                </span>
              </SectionHeading>
              {!isMobileViewport && (
                <span className="hidden desktop-shell:inline-flex shrink-0">
                  <MetricInfoPopover
                    icon="info"
                    title="Your In-Game FM27 Shortlist"
                    description="Pulled strictly from your .fm save shortlist · Ranked by Direct First-Team Upgrades, Immediate Gaps, Cheaper Backups & Future U23 Succession under your Strict Club Budget Gate."
                    ariaLabel="About Your In-Game FM27 Shortlist"
                  />
                </span>
              )}
            </div>
            {activeTierCounts.actionable > 0 && (
              <StatusBadge tone="positive" wrap className="font-mono max-w-full">
                {activeTierCounts.actionable} Budget-Ready Moves
              </StatusBadge>
            )}
          </div>
          {isMobileViewport && (
            <p className="desktop-shell:hidden type-meta text-slate-400 break-words mt-0.5">
              Pulled strictly from your .fm save shortlist · Strict Club Budget Gate
            </p>
          )}
        </>
      )}
    </div>
  );

  const inlineHeadingInToolbar = !activeCustomShortlist && activeSourceItems.length > 0;

  return (
    <div className="space-y-1.5 desktop-shell:space-y-1">
      {/* Consolidated Shortlist Switcher + Utility Actions Band */}
      <div className="flex flex-col desktop-shell:flex-row desktop-shell:items-center desktop-shell:justify-between gap-1.5 desktop-shell:gap-1">
        <div className="min-w-0 flex-1">
          <ShortlistSwitcherStrip
            embedded
            inGameCount={inGameItems.length}
            expiringMarketCount={expiringMarketItems.length}
            releaseClausesCount={releaseClauseItems.length}
            surplusPoolCount={surplusPoolItems.length}
            shortlists={shortlists}
            activeListId={effectiveListId}
            onSelectList={handleSelectList}
            onCreateShortlist={onCreateShortlist}
            onDeleteShortlist={onDeleteShortlist ? handleDeleteShortlistClick : undefined}
          />
        </div>
        <div className="flex flex-wrap items-center gap-1.5 desktop-shell:gap-1 min-w-0 max-w-full w-full desktop-shell:w-auto desktop-shell:shrink-0">
          {onImportScoutingTargets && (
            <>
              <input
                ref={scoutingImportInputRef}
                type="file"
                accept=".html,.htm,.csv,.rtf,.txt"
                multiple
                disabled={isImportingScouting}
                onChange={handleScoutingFilesSelected}
                className="sr-only"
                aria-label="Import scouting view files"
              />
              <button
                type="button"
                disabled={isImportingScouting}
                aria-busy={isImportingScouting}
                onClick={() => scoutingImportInputRef.current?.click()}
                className="min-h-[44px] desktop-shell:min-h-[30px] max-w-full inline-flex items-center gap-1.5 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 disabled:opacity-40 disabled:cursor-not-allowed border border-sky-500/40 px-3 desktop-shell:px-2 py-1.5 desktop-shell:py-1 text-xs font-semibold text-sky-200 whitespace-normal text-left leading-tight transition cursor-pointer"
                title="Import FM27 scouting view exports (.html, .csv, .rtf) directly into Shortlists without touching your managed squad"
              >
                <Upload className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{isImportingScouting ? 'Importing…' : 'Import Scouting View'}</span>
              </button>
            </>
          )}
          <button
            type="button"
            disabled={
              activeCustomShortlist
                ? !customListEntries.some((entry) => entry.advice || entry.player)
                : filteredItems.length === 0
            }
            onClick={handleExportActiveCsv}
            className="min-h-[44px] desktop-shell:min-h-[30px] max-w-full inline-flex items-center gap-1.5 rounded-lg bg-slate-800/70 hover:bg-slate-800 disabled:opacity-40 border border-slate-700 px-3 desktop-shell:px-2 py-1.5 desktop-shell:py-1 text-xs font-semibold text-slate-200 whitespace-normal text-left leading-tight transition cursor-pointer"
          >
            <Download className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            Export CSV
          </button>
          {activeCustomShortlist ? (
            onDeleteShortlist && (
              <button
                type="button"
                onClick={() => handleDeleteShortlistClick(activeCustomShortlist.id)}
                className="min-h-[44px] desktop-shell:min-h-[30px] max-w-full inline-flex items-center gap-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/40 px-3 desktop-shell:px-2 py-1.5 desktop-shell:py-1 text-xs font-semibold text-rose-200 whitespace-normal text-left leading-tight transition cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                Delete List
              </button>
            )
          ) : (
            <button
              type="button"
              disabled={activeSourceItems.length === 0 || !onAskAnalyst}
              onClick={handleAskAnalystCompareShortlist}
              className="min-h-[44px] desktop-shell:min-h-[30px] max-w-full inline-flex items-center gap-1.5 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 disabled:opacity-40 border border-sky-500/40 px-3 desktop-shell:px-2 py-1.5 desktop-shell:py-1 text-xs font-semibold text-sky-200 whitespace-normal text-left leading-tight transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
            >
              <MessageSquare className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              Ask Analyst to Rank Shortlist
            </button>
          )}
          {clubFinancesContent && (
            <DisclosureButton
              expanded={clubFinancesOpen}
              controlsId={clubFinancesDrawerId}
              onClick={() => setClubFinancesOpen((prev) => !prev)}
              title="Open Club Strategy & Finances summary"
              className={`hidden lg:inline-flex min-h-[44px] desktop-shell:min-h-[30px] max-w-full items-center gap-1.5 rounded-lg border px-3 desktop-shell:px-2 py-1.5 desktop-shell:py-1 text-xs font-semibold whitespace-nowrap leading-tight transition cursor-pointer ${
                clubFinancesOpen
                  ? 'bg-amber-500/20 border-amber-500/50 text-amber-200'
                  : 'bg-slate-800/70 hover:bg-slate-800 border-amber-500/40 text-amber-300'
              }`}
            >
              <Wallet className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Club Finances</span>
            </DisclosureButton>
          )}
        </div>
      </div>
      {!inlineHeadingInToolbar && activeListHeadingBlock}

      {/* Worth Another Try: Snapshot-Driven Dismissed Target Recheck Banner (R602) */}
      {recheckReport.items.length > 0 ? (
        <section
          aria-label="Worth Another Try dismissed target recheck"
          className="surface-elevated border-emerald-500/40 rounded-xl overflow-hidden"
        >
          <div
            className={`flex flex-wrap items-center justify-between gap-2 bg-emerald-500/10 ${
              recheckBannerExpanded ? 'px-4 py-3 border-b border-slate-800' : 'px-3 py-2'
            }`}
          >
            <div className="min-w-0 flex-1 space-y-0.5">
              <SectionHeading level={3} scale="card" className="text-white flex items-center gap-2">
                <RotateCcw className="h-4 w-4 text-emerald-400 shrink-0" aria-hidden="true" />
                <span>Worth Another Try ({recheckReport.items.length})</span>
              </SectionHeading>
              {recheckBannerExpanded && (
                <p className="type-meta text-slate-300">
                  Re-evaluated against dismissal save date
                  {autoClearedNames.length > 0
                    ? ` · ${autoClearedNames.length} signed ${
                        autoClearedNames.length === 1 ? 'target' : 'targets'
                      } auto-cleared (${autoClearedNames.join(', ')})`
                    : ''}
                </p>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2 min-w-0 max-w-full">
              {adaptiveWageCeiling && (
                <StatusBadge
                  tone="warning"
                  className="font-mono tabular-nums !whitespace-normal text-left max-w-full"
                >
                  <span
                    title={`Exact: ${formatExactWeeklyWage(adaptiveWageCeiling.suggestedMaxWagePw, currencySymbol)}`}
                  >
                    Suggested Wage Cap:{' '}
                    {formatWeeklyWage(adaptiveWageCeiling.suggestedMaxWagePw, currencySymbol)}{' '}
                    (tightened after {adaptiveWageCeiling.refusalCount} wage refusals)
                  </span>
                </StatusBadge>
              )}
              <DisclosureButton
                ref={registerShortlistFocusTarget('recheck-toggle')}
                expanded={recheckBannerExpanded}
                controlsId="shortlist-worth-another-try-list"
                onClick={() => setRecheckBannerExpanded((prev) => !prev)}
                aria-label={
                  recheckBannerExpanded
                    ? 'Collapse Worth Another Try banner'
                    : 'Expand Worth Another Try banner'
                }
                className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 px-3 py-1 text-xs font-semibold text-slate-200 cursor-pointer transition"
              >
                {recheckBannerExpanded ? 'Collapse' : 'Expand'}
              </DisclosureButton>
            </div>
          </div>
          {recheckBannerExpanded && (
            <div id="shortlist-worth-another-try-list" className="divide-y divide-slate-800">
              {recheckReport.items.map((item) => {
                const matchedAdvice = adviceByKey.get(String(item.uid)) ?? null;
                const ageText =
                  matchedAdvice?.target.age && matchedAdvice.target.age > 0
                    ? ` · ${formatAge(matchedAdvice.target.age)}y`
                    : '';
                const posText = matchedAdvice?.target.primaryPosition
                  ? ` · ${matchedAdvice.target.primaryPosition}`
                  : '';
                const clubText = item.currentClub ? ` · ${item.currentClub}` : '';
                const dismissedDateText = item.dismissedSaveDate
                  ? ` (${formatDisplayDate(item.dismissedSaveDate)})`
                  : '';
                return (
                  <div
                    key={item.uid}
                    className="flex flex-wrap items-center justify-between gap-2 px-4 py-2"
                  >
                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                      {matchedAdvice ? (
                        <button
                          type="button"
                          onClick={() => handleOpenTargetCard(matchedAdvice.target)}
                          className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center py-2 text-xs font-semibold text-white hover:text-emerald-300 text-left cursor-pointer rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
                        >
                          {item.name}
                          {ageText}
                          {posText}
                          {clubText}
                        </button>
                      ) : (
                        <span className="text-xs font-semibold text-white">
                          {item.name}
                          {ageText}
                          {posText}
                          {clubText}
                        </span>
                      )}
                      <StatusBadge tone="critical" wrap className="max-w-full">
                        Dismissed · {AGENT_QUOTE_DISMISS_REASON_LABELS[item.dismissReason]}
                        {dismissedDateText}
                      </StatusBadge>
                      {item.triggers.slice(0, 2).map((trigger) => (
                        <StatusBadge
                          key={trigger.kind}
                          tone={trigger.tone}
                          wrap
                          className="tabular-nums max-w-full"
                        >
                          {trigger.label}
                        </StatusBadge>
                      ))}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 min-w-0 max-w-full desktop-shell:shrink-0">
                      {matchedAdvice && (
                        <button
                          type="button"
                          onClick={() => handleOpenTargetCard(matchedAdvice.target)}
                          className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center justify-center rounded-lg border border-sky-500/40 bg-sky-500/10 hover:bg-sky-500/20 text-sky-200 text-xs font-semibold px-3 py-1 cursor-pointer transition"
                        >
                          View Dossier
                        </button>
                      )}
                      <PrimaryButton
                        ref={registerShortlistFocusTarget(`recheck-restore:${item.uid}`)}
                        size="sm"
                        onClick={() => {
                          const recheckUids = recheckReport.items.map((entry) => String(entry.uid));
                          const neighborKeys = resolveNeighborFocusKeys(
                            recheckUids,
                            String(item.uid),
                            'recheck-restore:',
                          );
                          requestShortlistFocus([
                            ...neighborKeys,
                            'recheck-toggle',
                            `shortlist-card:${item.uid}`,
                            'shortlist-search',
                          ]);
                          handleRestoreDismissedTargetByUid(item.uid, item.name);
                        }}
                        className="min-h-[44px] desktop-shell:min-h-[36px]"
                      >
                        Restore
                      </PrimaryButton>
                      <button
                        ref={registerShortlistFocusTarget(`recheck-keep:${item.uid}`)}
                        type="button"
                        onClick={() => {
                          const recheckUids = recheckReport.items.map((entry) => String(entry.uid));
                          const neighborKeys = resolveNeighborFocusKeys(
                            recheckUids,
                            String(item.uid),
                            'recheck-keep:',
                          );
                          requestShortlistFocus([
                            ...neighborKeys,
                            'recheck-toggle',
                            'shortlist-search',
                          ]);
                          handleKeepDismissedHidden(item);
                        }}
                        className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center justify-center rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold px-3 py-1 cursor-pointer transition"
                      >
                        Keep Hidden
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      ) : adaptiveWageCeiling ? (
        <aside
          aria-label="Adaptive wage ceiling hint"
          className="surface-elevated border-amber-500/35 rounded-xl px-4 py-2 flex flex-wrap items-center justify-between gap-2"
        >
          <StatusBadge
            tone="warning"
            className="font-mono tabular-nums !whitespace-normal text-left max-w-full"
          >
            <span
              title={`Exact: ${formatExactWeeklyWage(adaptiveWageCeiling.suggestedMaxWagePw, currencySymbol)}`}
            >
              Suggested Wage Cap:{' '}
              {formatWeeklyWage(adaptiveWageCeiling.suggestedMaxWagePw, currencySymbol)} (tightened
              after {adaptiveWageCeiling.refusalCount} wage refusals)
            </span>
          </StatusBadge>
          <div className="flex flex-wrap items-center gap-2 min-w-0 max-w-full">
            <span className="type-meta text-slate-300">
              Based on your club wage budget and Too Expensive agent refusals
            </span>
            {(() => {
              const suggestedCap = Math.round(adaptiveWageCeiling.suggestedMaxWagePw);
              const isCapApplied = numericRanges.wage?.max === suggestedCap;
              return (
                <ToggleButton
                  pressed={isCapApplied}
                  onClick={() => {
                    setNumericRanges((prev) => ({
                      ...prev,
                      wage: {
                        ...prev.wage,
                        max: prev.wage?.max === suggestedCap ? undefined : suggestedCap,
                      },
                    }));
                  }}
                  className={`min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center justify-center rounded-lg border text-xs font-semibold px-3 py-1 cursor-pointer transition whitespace-nowrap ${
                    isCapApplied
                      ? 'border-emerald-500/50 bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-200'
                      : 'border-amber-500/50 bg-amber-500/15 hover:bg-amber-500/25 text-amber-200'
                  }`}
                >
                  Apply Cap Filter
                </ToggleButton>
              );
            })()}
          </div>
        </aside>
      ) : null}

      <FilterResultsStatus
        message={
          activeCustomShortlist
            ? customListEntries.length === 0
              ? `0 players match active filters in "${activeCustomShortlist.name}".`
              : visibleCustomListEntries.length < customListEntries.length
                ? `Showing ${visibleCustomListEntries.length} of ${customListEntries.length} players in "${activeCustomShortlist.name}".`
                : `${customListEntries.length} ${customListEntries.length === 1 ? 'player' : 'players'} shown in "${activeCustomShortlist.name}".`
            : filteredItems.length === 0
              ? 'No shortlisted players match your active filters.'
              : visibleItems.length < filteredItems.length
                ? `Showing ${visibleItems.length} of ${filteredItems.length} shortlisted players.`
                : `${filteredItems.length} shortlisted ${filteredItems.length === 1 ? 'player' : 'players'} shown.`
        }
        changeKey={
          activeCustomShortlist
            ? `custom|${activeCustomShortlist.id}|${visibleCustomListEntries.length}|${customListEntries.length}|${posFilter}|${deferredSearch}|${sortBy}|${sortDir}`
            : `source|${isMarketScanView ? 'market' : 'in_game'}|${visibleItems.length}|${filteredItems.length}|${tierFilter}|${posFilter}|${deferredSearch}|${sortBy}|${sortDir}`
        }
        testId="shortlist-filter-status"
      />

      {/* Custom Shortlist View */}
      {activeCustomShortlist ? (
        activeCustomShortlist.playerIds.length === 0 ? (
          <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-8 text-center space-y-1.5 text-xs text-slate-400">
            <div className="text-sm font-bold text-slate-200">
              No players in &ldquo;{activeCustomShortlist.name}&rdquo; yet
            </div>
            <p className="max-w-md mx-auto">
              Select targets in the In-Game Shortlist or players in the Squad table and choose Add
              to Shortlist in the bottom bar, or add any player from their Player Detail sheet.
            </p>
          </div>
        ) : (
          <>
            <div className="surface-elevated rounded-xl p-3 space-y-2">
              <CompactListToolbar
                search={search}
                onSearchChange={handleSearchChange}
                searchInputRef={registerShortlistFocusTarget('shortlist-search')}
                searchPlaceholder="Search custom shortlist players…"
                searchAriaLabel="Search custom shortlist targets"
                sortBy={sortBy}
                sortDir={sortDir}
                sortOptions={SHORTLIST_SORT_OPTIONS}
                sortAriaLabel="Sort custom shortlist targets"
                onSortChange={(nextKey) => {
                  const nextDir = getDefaultSortDir(SHORTLIST_SORT_OPTIONS, nextKey);
                  setSortBy(nextKey);
                  setSortDir(nextDir);
                  captureEvent('shortlist_controls_changed', {
                    control: 'sort_key',
                    list_scope: 'custom',
                    sort_key: nextKey,
                    direction: nextDir,
                  });
                }}
                onToggleSortDir={() => {
                  const nextDir = sortDir === 'asc' ? 'desc' : 'asc';
                  setSortDir(nextDir);
                  captureEvent('shortlist_controls_changed', {
                    control: 'sort_dir',
                    list_scope: 'custom',
                    sort_key: sortBy,
                    direction: nextDir,
                  });
                }}
                extraControl={renderToolbarFilterControls({
                  positionAriaLabel: 'Filter custom shortlist by position',
                  hiddenCount: hiddenCustomCount,
                })}
              />
              {renderFilterDrawer()}
              {renderHiddenSearchRecoveryBar(hiddenCustomSearchMatches)}
            </div>

            {customListEntries.length === 0 ? (
              !showUnavailableTargets && hiddenCustomCount > 0 && !hasAnyActiveFilter ? (
                renderHiddenTargetsEmptyState({
                  hiddenCount: hiddenCustomCount,
                  title: `All ${hiddenCustomCount} ${hiddenCustomCount === 1 ? 'target' : 'targets'} in "${activeCustomShortlist.name}" ${hiddenCustomCount === 1 ? 'is' : 'are'} hidden`,
                })
              ) : (
                <FilteredEmptyState
                  title={`No players in "${activeCustomShortlist.name}" match your active filters`}
                  description="Adjust your position, range, role fit, attribute, or search filters to view players in this shortlist."
                  activeFilters={buildShortlistActiveFilterBadges({
                    posFilter,
                    search,
                    advancedFilters,
                  }).map((badge): FilteredEmptyStateBadge => ({
                    label: badge.label,
                    tone: badge.tone,
                    onRemove: () => handleRelaxFilter(badge.relaxAction),
                  }))}
                  onReset={handleResetAllFilters}
                  secondaryAction={
                    !showUnavailableTargets && hiddenCustomCount > 0
                      ? {
                          label: `Reveal ${hiddenCustomCount} Hidden ${hiddenCustomCount === 1 ? 'Target' : 'Targets'}`,
                          onClick: () => {
                            setShowUnavailableTargets(true);
                            setHideAgreedFutureTransfers(false);
                          },
                        }
                      : undefined
                  }
                />
              )
            ) : (
              <>
                {(() => {
                  const renderCustomEntryCard = ({
                    entryId,
                    advice,
                    player,
                  }: (typeof visibleCustomListEntries)[number]) => {
                    const isCardSelected = selection.isSelected(entryId);
                    const inCompareTray = advice
                      ? compareTrayUidSet.has(String(advice.target.uid))
                      : player
                        ? compareTrayUidSet.has(
                            String(buildCompareTargetFromSquadPlayer(player, clubName).uid),
                          )
                        : false;
                    const customQuote = advice
                      ? (agentQuotes[String(advice.target.uid)] ?? null)
                      : null;
                    const customDiffBadges = advice
                      ? (watchlistDiff?.changesByUid[advice.target.uid]?.badges ??
                        EMPTY_DIFF_BADGES)
                      : EMPTY_DIFF_BADGES;
                    const linkedCase = advice
                      ? (casesByPlayerKey.get(String(advice.target.uid)) ??
                        casesByPlayerKey.get(advice.target.name.trim().toLowerCase()) ??
                        null)
                      : null;
                    return (
                      <CustomShortlistEntryCard
                        key={entryId}
                        entryId={entryId}
                        advice={advice}
                        player={player}
                        shortlistId={activeCustomShortlist.id}
                        isCardSelected={isCardSelected}
                        inCompareTray={inCompareTray}
                        quote={customQuote}
                        diffBadges={customDiffBadges}
                        linkedCase={linkedCase}
                        clubName={clubName}
                        currencySymbol={currencySymbol}
                        onToggleSelect={selection.toggle}
                        onOpenTargetCard={handleOpenTargetCard}
                        onSelectPlayer={onSelectPlayer}
                        onToggleCompareTray={handleToggleCompareTray}
                        onCompareTarget={setCompareTarget}
                        onRemoveFromShortlist={onRemoveFromShortlist}
                        onUpdateCase={onUpdateCase}
                        onDeleteCase={onDeleteCase}
                        nameButtonRef={registerShortlistFocusTarget(`custom-card:${entryId}`)}
                      />
                    );
                  };

                  return renderShortlistCardGrid(
                    visibleCustomListEntries,
                    gridColumns,
                    (first) => first.entryId,
                    renderCustomEntryCard,
                  );
                })()}
                {(() => {
                  const expandCustomShortlistWindow = (nextLimit: number) => {
                    const firstRevealed = customListEntries[visibleCustomListEntries.length];
                    requestShortlistFocus(
                      firstRevealed
                        ? [`custom-card:${firstRevealed.entryId}`, 'shortlist-search']
                        : ['shortlist-search'],
                    );
                    setCustomVisibleLimit(nextLimit);
                  };
                  return (
                    <ListWindowFooter
                      visibleCount={visibleCustomListEntries.length}
                      totalCount={customListEntries.length}
                      pageSize={SHORTLIST_PAGE_SIZE}
                      itemLabel="shortlisted players"
                      className="pt-1"
                      onShowMore={() =>
                        expandCustomShortlistWindow(
                          nextWindowLimit(
                            visibleCustomListEntries.length,
                            SHORTLIST_PAGE_SIZE,
                            customListEntries.length,
                          ),
                        )
                      }
                      onShowAll={() => expandCustomShortlistWindow(customListEntries.length)}
                    />
                  );
                })()}
              </>
            )}
          </>
        )
      ) : (
        <>
          {/* Unified Compact Toolbar: Search + Position + Filters + Sort + Single-Row Scrollable Tier Chips */}
          {activeSourceItems.length > 0 && (
            <div className="space-y-1.5">
              <CompactListToolbar
                leadingControl={activeListHeadingBlock}
                search={search}
                onSearchChange={handleSearchChange}
                searchInputRef={registerShortlistFocusTarget('shortlist-search')}
                searchPlaceholder="Search player, club, personality, position…"
                searchAriaLabel="Search shortlist targets"
                sortBy={sortBy}
                sortDir={sortDir}
                sortOptions={SHORTLIST_SORT_OPTIONS}
                sortAriaLabel="Sort shortlist targets"
                onSortChange={(nextKey) => {
                  const nextDir = getDefaultSortDir(SHORTLIST_SORT_OPTIONS, nextKey);
                  setSortBy(nextKey);
                  setSortDir(nextDir);
                  captureEvent('shortlist_controls_changed', {
                    control: 'sort_key',
                    list_scope: isMarketScanView ? 'market_scan' : 'in_game',
                    sort_key: nextKey,
                    direction: nextDir,
                  });
                }}
                onToggleSortDir={() => {
                  const nextDir = sortDir === 'asc' ? 'desc' : 'asc';
                  setSortDir(nextDir);
                  captureEvent('shortlist_controls_changed', {
                    control: 'sort_dir',
                    list_scope: isMarketScanView ? 'market_scan' : 'in_game',
                    sort_key: sortBy,
                    direction: nextDir,
                  });
                }}
                chips={activeTierToolbarChips}
                activeChip={tierFilter}
                onChipChange={() => {
                  if (tierFilter !== 'ALL') {
                    setTierFilter('ALL');
                    captureEvent('shortlist_controls_changed', {
                      control: 'tier_chip',
                      list_scope: isMarketScanView ? 'market_scan' : 'in_game',
                      tier_filter: 'ALL',
                    });
                  }
                }}
                chipsAriaLabel="Active shortlist recommendation tier filter"
                chipLayout="scroll"
                extraControl={renderToolbarFilterControls({
                  positionAriaLabel: 'Filter shortlist by position',
                  hiddenCount: hiddenInGameCount,
                })}
              />
              {renderFilterDrawer()}
              {renderHiddenSearchRecoveryBar(hiddenInGameSearchMatches)}
              {activeDrilldownSlotLabel && (
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-sky-500/35 bg-sky-500/10 px-3 py-2 text-xs text-sky-200">
                  <span>
                    Filtered for tactic slot <strong>{activeDrilldownSlotLabel}</strong>
                    {ipRoleFilter !== 'ALL' || oopRoleFilter !== 'ALL'
                      ? ` (${[ipRoleFilter !== 'ALL' ? ipRoleFilter : null, oopRoleFilter !== 'ALL' ? oopRoleFilter : null].filter(Boolean).join(' / ')})`
                      : ''}
                  </span>
                  <button
                    type="button"
                    onClick={handleResetAllFilters}
                    className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center gap-1 rounded-md border border-sky-500/40 px-3 py-1 text-xs font-semibold text-sky-200 hover:bg-sky-500/20 cursor-pointer"
                  >
                    Clear Slot Filter
                  </button>
                </div>
              )}
              {hasCustomRoleWeights && (
                <div
                  data-testid="shortlist-custom-role-weights-badge"
                  className="mt-2 flex items-center gap-2 rounded-lg border border-amber-400/35 bg-amber-400/10 px-3 py-1.5 text-xs text-amber-200"
                >
                  <StatusBadge tone="warning" size="xs">
                    Custom weights
                  </StatusBadge>
                  <span>
                    Shortlist FM27 role-fit rankings are scored using your active custom role weight
                    profile.
                  </span>
                </div>
              )}
            </div>
          )}

          {/* Empty State or Cards */}
          {activeSourceItems.length === 0 ? (
            isMarketScanView ? (
              fastSync ? (
                <div className="rounded-2xl border border-amber-500/35 bg-amber-500/10 p-6 text-center space-y-3 text-xs text-slate-200">
                  <div role="status" aria-live="polite" aria-atomic="true" className="space-y-3">
                    <div className="flex justify-center">
                      <StatusBadge tone="warning">Fast Sync Active</StatusBadge>
                    </div>
                    <div className="text-sm font-bold text-slate-100">
                      Market Scan Requires Full Sync
                    </div>
                    <p className="max-w-lg mx-auto text-slate-300">
                      Fast Sync skips the full-save market scan so your save loads quickly.
                      Re-import your .fm save with Full Sync enabled in Hub to populate Expiring,
                      Release Clauses, and Surplus / League Pool cohorts. Your In-Game Shortlist
                      remains available.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                    {(onRequestFullSync || onRequestImport) && (
                      <PrimaryButton
                        onClick={() => {
                          captureEvent('full_sync_cta_clicked', { source: 'market_scan' });
                          (onRequestFullSync ?? onRequestImport)?.();
                        }}
                      >
                        <Upload className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>Import Save with Full Sync</span>
                      </PrimaryButton>
                    )}
                    <button
                      type="button"
                      onClick={() => handleSelectList(IN_GAME_SHORTLIST_ID, 'empty_state_cta')}
                      className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/70 hover:bg-slate-800 text-slate-100 px-4 py-2 text-xs font-semibold transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                    >
                      <Bookmark className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>View In-Game Shortlist ({inGameItems.length})</span>
                    </button>
                  </div>
                </div>
              ) : (
                <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-8 text-center space-y-3 text-xs text-slate-400">
                  <div className="text-sm font-bold text-slate-200">
                    No {activeMarketCohortLabel} Targets Found in This Save
                  </div>
                  <p className="max-w-md mx-auto">
                    {isReleaseClausesView
                      ? 'Import an .fm save with Full Sync enabled in Hub to find contracted players at other clubs with active release clauses.'
                      : isSurplusPoolView
                        ? 'Import an .fm save with Full Sync enabled in Hub to find transfer-listed, surplus, reserve, and realistic league-pool players at other clubs.'
                        : 'Import an .fm save with Full Sync enabled in Hub to find free agents and players whose contracts expire within 12 months.'}
                  </p>
                  <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => handleSelectList(IN_GAME_SHORTLIST_ID, 'empty_state_cta')}
                      className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/70 hover:bg-slate-800 text-slate-100 px-4 py-2 text-xs font-semibold transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                    >
                      <Bookmark className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>View In-Game Shortlist ({inGameItems.length})</span>
                    </button>
                    {onImportScoutingTargets && (
                      <button
                        type="button"
                        disabled={isImportingScouting}
                        onClick={() => scoutingImportInputRef.current?.click()}
                        className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center justify-center gap-1.5 rounded-lg border border-sky-500/40 bg-sky-500/15 hover:bg-sky-500/25 disabled:opacity-40 text-sky-200 px-4 py-2 text-xs font-semibold transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                      >
                        <Upload className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>Import Scouting View</span>
                      </button>
                    )}
                    {onRequestImport && (
                      <PrimaryButton onClick={onRequestImport}>
                        <Upload className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>Import .fm Save</span>
                      </PrimaryButton>
                    )}
                  </div>
                </div>
              )
            ) : (
              <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-8 text-center space-y-3 text-xs text-slate-400">
                <div className="text-sm font-bold text-slate-200">
                  No In-Game Shortlist Players Found in This Save
                </div>
                <p className="max-w-md mx-auto">
                  Add players to your Shortlist in Football Manager 27, save your game, and drop the
                  updated .fm file in the Hub tab — or click Import Scouting View to load an
                  exported FM27 scouting table (.html, .csv, or .rtf).
                </p>
                <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                  {expiringMarketItems.length > 0 ? (
                    <button
                      type="button"
                      onClick={() => handleSelectList(EXPIRING_MARKET_LIST_ID, 'empty_state_cta')}
                      className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center justify-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-200 px-4 py-2 text-xs font-semibold transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                    >
                      <Sparkles className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>Browse Expiring Market ({expiringMarketItems.length})</span>
                    </button>
                  ) : releaseClauseItems.length > 0 ? (
                    <button
                      type="button"
                      onClick={() =>
                        handleSelectList(RELEASE_CLAUSES_MARKET_LIST_ID, 'empty_state_cta')
                      }
                      className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center justify-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-200 px-4 py-2 text-xs font-semibold transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                    >
                      <Sparkles className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>Browse Release Clauses ({releaseClauseItems.length})</span>
                    </button>
                  ) : surplusPoolItems.length > 0 ? (
                    <button
                      type="button"
                      onClick={() =>
                        handleSelectList(SURPLUS_POOL_MARKET_LIST_ID, 'empty_state_cta')
                      }
                      className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center justify-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-200 px-4 py-2 text-xs font-semibold transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                    >
                      <Sparkles className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>Browse Surplus / League Pool ({surplusPoolItems.length})</span>
                    </button>
                  ) : null}
                  {onImportScoutingTargets && (
                    <button
                      type="button"
                      disabled={isImportingScouting}
                      onClick={() => scoutingImportInputRef.current?.click()}
                      className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center justify-center gap-1.5 rounded-lg border border-sky-500/40 bg-sky-500/15 hover:bg-sky-500/25 disabled:opacity-40 text-sky-200 px-4 py-2 text-xs font-semibold transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                    >
                      <Upload className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>Import Scouting View</span>
                    </button>
                  )}
                  {onRequestImport && (
                    <PrimaryButton onClick={onRequestImport}>
                      <Upload className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>Import .fm Save</span>
                    </PrimaryButton>
                  )}
                </div>
              </div>
            )
          ) : filteredItems.length === 0 ? (
            !showUnavailableTargets && hiddenInGameCount > 0 && !hasAnyActiveFilter ? (
              renderHiddenTargetsEmptyState({
                hiddenCount: hiddenInGameCount,
                title: `All ${hiddenInGameCount} shortlisted ${hiddenInGameCount === 1 ? 'target is' : 'targets are'} hidden`,
              })
            ) : (
              <FilteredEmptyState
                title="No shortlisted players match your active filters"
                description="Adjust your position, deal-type, range, role fit, attribute, or search filters to view available targets in your shortlist."
                activeFilters={buildShortlistActiveFilterBadges({
                  tierFilter,
                  tierLabels: SHORTLIST_TIER_LABELS,
                  posFilter,
                  search,
                  advancedFilters,
                }).map((badge): FilteredEmptyStateBadge => ({
                  label: badge.label,
                  tone: badge.tone,
                  onRemove: () => handleRelaxFilter(badge.relaxAction),
                }))}
                onReset={handleResetAllFilters}
                secondaryAction={
                  !showUnavailableTargets && hiddenInGameCount > 0
                    ? {
                        label: `Reveal ${hiddenInGameCount} Hidden ${hiddenInGameCount === 1 ? 'Target' : 'Targets'}`,
                        onClick: () => {
                          setShowUnavailableTargets(true);
                          setHideAgreedFutureTransfers(false);
                        },
                      }
                    : undefined
                }
              />
            )
          ) : (
            (() => {
              visibleItemKeysRef.current = visibleItems.map((entry) =>
                String(entry.target.uid || entry.target.name),
              );
              const renderShortlistCard = (item: ShortlistTargetAdvice) => {
                const { target } = item;
                const cardSelectionId = adviceSelectionKey(item);
                const cardFocusKey = String(target.uid || target.name);
                return (
                  <ShortlistTargetCard
                    key={target.uid || target.name}
                    item={item}
                    cardSelectionId={cardSelectionId}
                    isCardSelected={selection.isSelected(cardSelectionId)}
                    isPinned={isScoutTargetTrackedInSet(trackedTargetKeys, target)}
                    inCompareTray={compareTrayUidSet.has(String(target.uid))}
                    isDismissMenuOpen={dismissMenuTargetUid === target.uid}
                    isMobileViewport={isMobileViewport}
                    currencySymbol={currencySymbol}
                    quote={agentQuotes[String(target.uid)] ?? null}
                    diffBadges={
                      watchlistDiff?.changesByUid[target.uid]?.badges ?? EMPTY_DIFF_BADGES
                    }
                    eligibilityContext={eligibilityContext}
                    passportFilter={passportFilter}
                    showLoanRealismBadge={tierFilter === 'LOAN' || loanRealismFilter !== 'ALL'}
                    hasSaveAgentQuote={Boolean(onSaveAgentQuote)}
                    hasClearAgentQuote={Boolean(onClearAgentQuote)}
                    onToggleSelect={selection.toggle}
                    onOpenTargetCard={handleOpenTargetCard}
                    onRestoreDismissedTarget={handleRestoreDismissedTarget}
                    onToggleDismissMenu={handleToggleDismissMenu}
                    onQuickDismissTarget={handleQuickDismissTarget}
                    onToggleCompareTray={handleToggleCompareTray}
                    onCompareTarget={setCompareTarget}
                    onLogAgentQuote={onLogAgentQuote}
                    onToggleTrack={handleToggleTrack}
                    nameButtonRef={registerShortlistFocusTarget(`shortlist-card:${cardFocusKey}`)}
                  />
                );
              };

              return renderShortlistCardGrid(
                visibleItems,
                gridColumns,
                (first) => first.target.uid || first.target.name,
                renderShortlistCard,
              );
            })()
          )}

          {nearMisses.length > 0 && (
            <section
              className="rounded-xl border border-amber-500/35 bg-amber-950/15 p-4 space-y-3"
              aria-label="Closest shortlist near misses"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <SectionHeading
                    level={3}
                    scale="card"
                    className="text-amber-200 flex items-center gap-1.5"
                  >
                    <Sparkles className="h-3.5 w-3.5 shrink-0 text-amber-300" />
                    Closest Near Misses ({nearMisses.length})
                  </SectionHeading>
                  <p className="type-body text-slate-400 mt-0.5">
                    Missed your active filter on 1 detail — tap a player to inspect or widen that
                    filter.
                  </p>
                </div>
              </div>

              <div className="space-y-2">
                {nearMisses.map((nm) => {
                  const { target } = nm.item;
                  return (
                    <article
                      key={`near-${target.uid || target.name}`}
                      className="relative surface-elevated rounded-xl hover:border-amber-400/50 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-left transition"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs">
                          <button
                            type="button"
                            onClick={() => {
                              captureEvent('shortlist_near_miss_action', { action: 'inspect' });
                              handleOpenTargetCard(target);
                            }}
                            className="inline-block leading-snug break-words max-w-full font-bold text-white text-left rounded-md cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-900 after:content-[''] after:absolute after:inset-0"
                          >
                            {target.name}
                          </button>
                          <span className="type-meta text-slate-400 font-mono">
                            {formatAge(target.age)}y ·{' '}
                            <span className="text-emerald-300 font-semibold">
                              {target.primaryPosition}
                            </span>{' '}
                            · {nm.item.ipRoleFitPct}% {nm.item.bestIpRole}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                          <StatusBadge tone="warning" wrap>
                            Missed: {nm.missedReasons[0]}
                          </StatusBadge>
                          <span className="type-meta text-slate-400 break-words">
                            {target.currentClub || 'Free Agent'} · {nm.item.budget.feeLabel}
                          </span>
                        </div>
                      </div>
                      <div className="relative z-10 flex flex-wrap items-center gap-1.5 min-w-0 desktop-shell:shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            captureEvent('shortlist_near_miss_action', {
                              action: 'compare_vs_starter',
                            });
                            setCompareTarget(target);
                          }}
                          className="min-h-[44px] desktop-shell:min-h-[32px] inline-flex items-center justify-center gap-1 rounded-lg border border-sky-500/40 bg-sky-500/15 hover:bg-sky-500/25 px-3 py-1 type-meta font-semibold text-sky-200 transition cursor-pointer"
                        >
                          <GitCompare className="h-3 w-3 shrink-0" />
                          <span>VS Starter</span>
                        </button>
                        {nm.relaxAction && (
                          <button
                            ref={registerShortlistFocusTarget(
                              `near-miss-relax:${target.uid || target.name}`,
                            )}
                            type="button"
                            onClick={() => {
                              const currentKey = String(target.uid || target.name);
                              const relaxableKeys = nearMisses
                                .filter((entry) => Boolean(entry.relaxAction))
                                .map((entry) =>
                                  String(entry.item.target.uid || entry.item.target.name),
                                );
                              const neighborKeys = resolveNeighborFocusKeys(
                                relaxableKeys,
                                currentKey,
                                'near-miss-relax:',
                              );
                              captureEvent('shortlist_near_miss_action', {
                                action: 'relax_filter',
                                relax_kind: nm.relaxAction!.kind,
                              });
                              handleRelaxFilter(nm.relaxAction!, [
                                `shortlist-card:${currentKey}`,
                                ...neighborKeys,
                                'shortlist-search',
                              ]);
                            }}
                            className="min-h-[44px] desktop-shell:min-h-[32px] inline-flex items-center justify-center rounded-lg border border-amber-500/40 bg-amber-500/15 hover:bg-amber-500/25 px-3 py-1 type-meta font-semibold text-amber-200 transition cursor-pointer"
                          >
                            {nm.relaxAction.label}
                          </button>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>
          )}

          {(() => {
            const expandShortlistWindow = (nextLimit: number) => {
              const firstRevealed = filteredItems[visibleItems.length];
              const firstKey = firstRevealed
                ? String(firstRevealed.target.uid || firstRevealed.target.name)
                : null;
              requestShortlistFocus(
                firstKey
                  ? [`shortlist-card:${firstKey}`, 'shortlist-search']
                  : ['shortlist-search'],
              );
              setVisibleLimit(nextLimit);
            };
            return (
              <ListWindowFooter
                visibleCount={visibleItems.length}
                totalCount={filteredItems.length}
                pageSize={SHORTLIST_PAGE_SIZE}
                itemLabel="shortlisted players"
                className="pt-1"
                onShowMore={() =>
                  expandShortlistWindow(
                    nextWindowLimit(visibleItems.length, SHORTLIST_PAGE_SIZE, filteredItems.length),
                  )
                }
                onShowAll={() => expandShortlistWindow(filteredItems.length)}
              />
            );
          })()}
        </>
      )}

      {(activeCustomShortlist ? selectedCustomEntries.length : selectedInGameItems.length) > 0 && (
        <LazyBoundary
          scopeLabel="Bulk Selection Bar"
          fallback={<span className="sr-only" aria-hidden="true" />}
        >
          <BulkSelectionBar
            surface={activeCustomShortlist ? 'shortlist_custom' : 'shortlist_in_game'}
            selectedCount={
              activeCustomShortlist ? selectedCustomEntries.length : selectedInGameItems.length
            }
            onClear={selection.clear}
            shortlists={shortlists}
            onAddToShortlist={
              onAddPlayersToShortlist || onAddToShortlist ? handleBulkAddToShortlist : undefined
            }
            onCreateShortlistAndAdd={
              onCreateShortlist
                ? (name, description) => {
                    const ids = activeCustomShortlist
                      ? selectedCustomEntries.map((entry) => entry.entryId)
                      : selectedInGameItems.map(adviceSelectionKey);
                    onCreateShortlist(name, description, ids);
                    selection.clear();
                  }
                : undefined
            }
            allSelectedPinned={allSelectedInGamePinned}
            onBulkPin={activeCustomShortlist ? undefined : handleBulkPin}
            onBulkUnpin={activeCustomShortlist ? undefined : handleBulkUnpin}
            onBulkRemoveFromList={
              activeCustomShortlist && (onRemovePlayersFromShortlist || onRemoveFromShortlist)
                ? handleBulkRemoveFromCustomList
                : undefined
            }
            onBulkAddToCompare={handleBulkAddToCompare}
            onExportSelectedCsv={handleExportSelectedCsv}
            hasCompareDock={compareTrayTargets.length > 0}
          />
        </LazyBoundary>
      )}
      {clubFinancesContent && (
        <SlideOverDrawerShell
          id={clubFinancesDrawerId}
          isOpen={clubFinancesOpen}
          onClose={() => setClubFinancesOpen(false)}
          titleId={clubFinancesTitleId}
          title="Club Strategy & Finances"
          headerContent={
            saveDate ? (
              <p className="type-meta font-mono text-slate-400 mt-0.5">
                {formatDisplayDate(saveDate)}
              </p>
            ) : undefined
          }
          closeButtonAriaLabel="Close Club Strategy & Finances"
          widthClassName="max-w-md"
          surfaceTestId="shortlist-club-finances-drawer"
          compactHeader
        >
          <div className="p-4">{clubFinancesContent}</div>
        </SlideOverDrawerShell>
      )}
    </div>
  );
};

export const ShortlistView = memo(ShortlistViewInner);
