import React, { useEffect, useMemo, useState } from 'react';
import { useCurrency } from '../../context/CurrencyContext';
import {
  MISSING_VALUE,
  formatExactMoney,
  formatExactWeeklyWage,
} from '../../utils/formatting';
import {
  Bookmark,
  BookmarkCheck,
  GitCompare,
  MessageSquare,
  Sparkles,
} from 'lucide-react';
import type { RecruitmentTarget } from '../../types/fmSave';
import type {
  ShortlistAuditSummary,
  ShortlistTargetAdvice,
} from '../../utils/shortlistAdviceEngine';
import { isScoutTargetTracked } from '../../services/fmStorage';
import { getPositionRelevantAttributes } from '../../utils/recruitmentHelpers';
import { formatAge, formatNation } from '../../utils/squadViewHelpers';
import {
  MOBILE_LIST_PAGE_SIZE,
  nextWindowLimit,
  takeLeadingWindow,
} from '../../utils/listWindow';
import {
  getDefaultSortDir,
  SHORTLIST_SORT_OPTIONS,
  ShortlistSortKey,
  SortDirection,
  sortShortlistItems,
} from '../../utils/listSortHelpers';
import { CompactListToolbar } from '../CompactListToolbar';
import {
  countShortlistQuickFilters,
  findShortlistNearMisses,
  matchesShortlistSearch,
  matchesShortlistTierFilter,
  type ShortlistFilterKey,
  type ShortlistRelaxAction,
} from '../../utils/shortlistFilterEngine';
import {
  formatAgentQuoteBadge,
  type ShortlistAgentQuoteMap,
} from '../../utils/shortlistAgentQuotes';
import {
  FilteredEmptyState,
  type FilteredEmptyStateBadge,
} from './FilteredEmptyState';
import type { ShortlistDrilldownState } from './recruitmentTypes';

const SHORTLIST_PAGE_SIZE = MOBILE_LIST_PAGE_SIZE;

const SHORTLIST_TIER_LABELS: Record<ShortlistFilterKey, string> = {
  ALL: 'All',
  direct_xi_upgrade: 'Upgrades for XI',
  FREE_AGENT: 'Free Agents',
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
  initialFilter?: ShortlistFilterKey;
  drilldown?: ShortlistDrilldownState;
  agentQuotes?: ShortlistAgentQuoteMap;
  onLogAgentQuote?: (target: RecruitmentTarget) => void;
  onAskAnalyst?: (prompt: string) => void;
  handleAskAnalystCompareShortlist: () => void;
  handleOpenTargetCard: (target: RecruitmentTarget) => void;
  setCompareTarget: (target: RecruitmentTarget | null) => void;
  handleToggleTrack: (target: RecruitmentTarget) => void;
  handleToggleCompareTray: (target: RecruitmentTarget) => void;
  compareTrayTargets: RecruitmentTarget[];
}

const TIER_BADGE_CLASSES: Record<ShortlistTargetAdvice['badgeTone'], string> = {
  emerald: 'bg-emerald-500/20 text-emerald-200 border-emerald-500/45',
  sky: 'bg-sky-500/20 text-sky-200 border-sky-500/45',
  teal: 'bg-teal-500/20 text-teal-200 border-teal-500/45',
  purple: 'bg-purple-500/20 text-purple-200 border-purple-500/45',
  amber: 'bg-amber-500/20 text-amber-200 border-amber-500/45',
  slate: 'bg-slate-800 text-slate-300 border-slate-700',
};

const EMPTY_AGENT_QUOTES: ShortlistAgentQuoteMap = {};

export const ShortlistView: React.FC<ShortlistViewProps> = ({
  shortlistAudit,
  trackedTargets,
  initialFilter = 'ALL',
  drilldown,
  agentQuotes = EMPTY_AGENT_QUOTES,
  onLogAgentQuote,
  onAskAnalyst,
  handleAskAnalystCompareShortlist,
  handleOpenTargetCard,
  setCompareTarget,
  handleToggleTrack,
  handleToggleCompareTray,
  compareTrayTargets,
}) => {
  const { currencySymbol } = useCurrency();
  const [tierFilter, setTierFilter] = useState<ShortlistFilterKey>(
    drilldown?.tier ?? initialFilter
  );
  const [posFilter, setPosFilter] = useState<string>(drilldown?.position ?? 'ALL');
  const [search, setSearch] = useState<string>('');
  const [sortBy, setSortBy] = useState<ShortlistSortKey>('upgrade');
  const [sortDir, setSortDir] = useState<SortDirection>('desc');

  useEffect(() => {
    if (!drilldown || drilldown.requestId === 0) return;
    setTierFilter(drilldown.tier);
    setPosFilter(drilldown.position);
    setSearch('');
  }, [drilldown?.requestId, drilldown?.tier, drilldown?.position]);

  const filteredItems = useMemo(() => {
    const matching = shortlistAudit.items.filter((item) => {
      if (!matchesShortlistTierFilter(item, tierFilter, trackedTargets)) return false;
      if (posFilter !== 'ALL' && item.bucketCode !== posFilter) return false;
      if (!matchesShortlistSearch(item, search)) return false;
      return true;
    });
    return sortShortlistItems(matching, sortBy, sortDir);
  }, [shortlistAudit.items, tierFilter, posFilter, search, trackedTargets, sortBy, sortDir]);

  const nearMisses = useMemo(
    () =>
      findShortlistNearMisses({
        allItems: shortlistAudit.items,
        matchedItems: filteredItems,
        tierFilter,
        posFilter,
        search,
        trackedTargets,
        agentQuotes,
        limit: 3,
      }),
    [shortlistAudit.items, filteredItems, tierFilter, posFilter, search, trackedTargets, agentQuotes]
  );

  const handleRelaxFilter = (action: ShortlistRelaxAction) => {
    if (action.kind === 'clear_pos') setPosFilter('ALL');
    else if (action.kind === 'clear_tier') setTierFilter('ALL');
    else if (action.kind === 'clear_search') setSearch('');
  };

  // A save can carry hundreds of shortlisted players, and each card is heavy, so
  // render a page at a time instead of the whole shortlist at once.
  const [visibleLimit, setVisibleLimit] = useState(SHORTLIST_PAGE_SIZE);
  useEffect(() => {
    setVisibleLimit(SHORTLIST_PAGE_SIZE);
  }, [tierFilter, posFilter, search, sortBy, sortDir]);
  const visibleItems = useMemo(
    () => takeLeadingWindow(filteredItems, visibleLimit),
    [filteredItems, visibleLimit]
  );

  const quickCounts = useMemo(
    () => countShortlistQuickFilters(shortlistAudit.items),
    [shortlistAudit.items]
  );

  const shortlistChips = useMemo(
    () =>
      [
        { id: 'ALL' as const, label: `All (${shortlistAudit.items.length})` },
        { id: 'direct_xi_upgrade' as const, label: `Upgrades for XI (${shortlistAudit.directUpgrades.length})` },
        { id: 'FREE_AGENT' as const, label: `Free Agents (${quickCounts.freeAgents})` },
        { id: 'EXPIRING_12M' as const, label: `Expiring ≤12m (${quickCounts.expiring12m})` },
        { id: 'ACTIONABLE' as const, label: `Budget-Ready (${shortlistAudit.actionableCount})` },
        { id: 'LOAN' as const, label: `Loans (${shortlistAudit.loanViableTargets.length})` },
        { id: 'fills_gap_now' as const, label: `Fills Gap (${shortlistAudit.gapFillersNow.length})` },
        { id: 'cheaper_squad_upgrade' as const, label: `Cheaper (${shortlistAudit.cheaperBackups.length})` },
        { id: 'future_succession' as const, label: `Future U23 (${shortlistAudit.futureSuccessors.length})` },
        { id: 'monitor_budget_blocked' as const, label: `Blocked (${shortlistAudit.budgetBlocked.length})` },
        { id: 'PINNED' as const, label: `★ Pinned (${trackedTargets.length})` },
      ] as const,
    [shortlistAudit, quickCounts, trackedTargets.length]
  );

  return (
    <div className="space-y-3">
      {/* Header Strip */}
      <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3.5 flex flex-wrap items-center justify-between gap-2.5">
        <div>
          <h3 className="text-xs sm:text-sm font-bold text-white flex items-center gap-1.5">
            <Bookmark className="h-4 w-4 text-emerald-400" />
            Your In-Game FM27 Shortlist ({shortlistAudit.items.length})
            {shortlistAudit.actionableCount > 0 && (
              <span className="rounded-md bg-emerald-500/20 border border-emerald-500/40 px-2 py-0.5 text-micro font-mono text-emerald-200">
                {shortlistAudit.actionableCount} Budget-Ready Moves
              </span>
            )}
          </h3>
          <p className="type-body text-slate-400 mt-0.5">
            Pulled strictly from your `.fm` save shortlist · Ranked by Direct First-Team Upgrades, Immediate Gaps, Cheaper Backups &amp; Future U23 Succession under your Strict Club Budget Gate.
          </p>
        </div>
        <button
          type="button"
          disabled={shortlistAudit.items.length === 0 || !onAskAnalyst}
          onClick={handleAskAnalystCompareShortlist}
          className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 disabled:opacity-40 border border-emerald-500/40 px-3 py-1.5 text-xs font-semibold text-emerald-200 transition cursor-pointer"
        >
          <MessageSquare className="h-3.5 w-3.5" />
          Ask Analyst to Rank Shortlist
        </button>
      </div>

      {/* Unified Compact Toolbar: Search + Position + Sort + Single-Row Scrollable Tier Chips */}
      {shortlistAudit.items.length > 0 && (
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-2.5 sm:p-3">
          <CompactListToolbar
            search={search}
            onSearchChange={setSearch}
            searchPlaceholder="Search player, club, personality, position…"
            searchAriaLabel="Search shortlist targets"
            sortBy={sortBy}
            sortDir={sortDir}
            sortOptions={SHORTLIST_SORT_OPTIONS}
            sortAriaLabel="Sort shortlist targets"
            onSortChange={(nextKey) => {
              setSortBy(nextKey);
              setSortDir(getDefaultSortDir(SHORTLIST_SORT_OPTIONS, nextKey));
            }}
            onToggleSortDir={() => setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))}
            chips={shortlistChips}
            activeChip={tierFilter}
            onChipChange={setTierFilter}
            chipsAriaLabel="Filter shortlist by recommendation tier"
            extraControl={
              <select
                value={posFilter}
                onChange={(e) => setPosFilter(e.target.value)}
                className="min-w-0 flex-1 sm:flex-none min-h-[40px] sm:min-h-[34px] rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-950 px-2.5 py-1 text-xs font-semibold text-slate-900 dark:text-slate-100 sm:w-32 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                aria-label="Filter shortlist by position"
              >
                <option value="ALL">All Pos</option>
                {(['GK', 'RB', 'CB', 'LB', 'DM', 'CM', 'AM', 'W', 'ST'] as const).map((code) => (
                  <option key={code} value={code}>
                    {code}
                  </option>
                ))}
              </select>
            }
          />
        </div>
      )}

      {/* Empty State or Cards */}
      {shortlistAudit.items.length === 0 ? (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-8 text-center space-y-1.5 text-xs text-slate-400">
          <div className="text-sm font-bold text-slate-200">
            No In-Game Shortlist Players Found in This Save
          </div>
          <p className="max-w-md mx-auto">
            Add players to your Shortlist in Football Manager 27, save your game, and drop the updated `.fm` file in the Hub tab. The app will automatically scan them for Direct XI Upgrades, Gap Fillers, and Future U23 Successors.
          </p>
        </div>
      ) : filteredItems.length === 0 ? (
        <FilteredEmptyState
          title="No shortlisted players match your active filters"
          description="Adjust your position, deal-type, or search filters to view available targets in your shortlist."
          activeFilters={[
            ...(tierFilter !== 'ALL'
              ? [
                  {
                    label: SHORTLIST_TIER_LABELS[tierFilter] ?? tierFilter,
                    tone: tierFilter === 'LOAN' ? ('sky' as const) : ('emerald' as const),
                  },
                ]
              : []),
            ...(posFilter !== 'ALL'
              ? [{ label: posFilter, tone: 'slate' as const }]
              : []),
            ...(search.trim()
              ? [{ label: `Search: "${search.trim()}"`, tone: 'amber' as const }]
              : []),
          ] satisfies FilteredEmptyStateBadge[]}
          onReset={() => {
            setTierFilter('ALL');
            setPosFilter('ALL');
            setSearch('');
          }}
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5 sm:gap-3">
          {visibleItems.map((item) => {
            const { target } = item;
            const isPinned = isScoutTargetTracked(trackedTargets, target);
            const inCompareTray = compareTrayTargets.some((t) => t.uid === target.uid);
            const relevantAttributes = getPositionRelevantAttributes(target);
            const wageLabel =
              item.budget.expectedWagePw > 0
                ? `${formatExactWeeklyWage(item.budget.expectedWagePw, currencySymbol)}${
                    item.budget.netWeeklyWageDelta !== null
                      ? ` (${item.budget.netWeeklyWageDelta > 0 ? '+' : ''}${formatExactMoney(item.budget.netWeeklyWageDelta, currencySymbol)})`
                      : ''
                  }`
                : MISSING_VALUE;

            const quote = agentQuotes[String(target.uid)] ?? null;
            const quoteBadge = quote ? formatAgentQuoteBadge(quote) : null;
            const isNotInterested = quote?.interest === 'not_interested';

            return (
              <div
                key={target.uid || target.name}
                role="button"
                tabIndex={0}
                onClick={() => handleOpenTargetCard(target)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    handleOpenTargetCard(target);
                  }
                }}
                className={`rounded-xl border p-3 sm:p-4 space-y-2 sm:space-y-2.5 text-left transition cursor-pointer hover:border-emerald-400/60 ${
                  isNotInterested ? 'opacity-65 ' : ''
                }${
                  item.tier === 'direct_xi_upgrade'
                    ? 'border-emerald-500/45 bg-emerald-950/15'
                    : item.tier === 'fills_gap_now'
                      ? 'border-sky-500/40 bg-sky-950/15'
                      : item.tier === 'monitor_budget_blocked'
                        ? 'border-amber-500/35 bg-amber-950/10'
                        : 'border-slate-800 bg-slate-900/70'
                }`}
              >
                {/* Line 1: Header + Single Clear Verdict Badge */}
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h4 className="text-sm font-bold text-white truncate">
                      {target.name}
                    </h4>
                    <p className="type-body text-slate-400 truncate">
                      {formatAge(target.age)}y · {formatNation(target.nationality)} ·{' '}
                      <span className="font-mono font-semibold text-emerald-300">
                        {target.primaryPosition}
                      </span>{' '}
                      · {target.currentClub || 'Free Agent'}
                    </p>
                  </div>
                  <span
                    className={`shrink-0 rounded-md border px-2 py-0.5 text-2xs font-bold ${TIER_BADGE_CLASSES[item.badgeTone]}`}
                  >
                    {item.tierLabel}
                  </span>
                </div>

                {quoteBadge && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      className={`inline-flex items-center rounded-md border px-2 py-0.5 text-2xs font-semibold ${
                        quoteBadge.tone === 'emerald'
                          ? 'border-emerald-500/45 bg-emerald-500/15 text-emerald-200'
                          : quoteBadge.tone === 'amber'
                            ? 'border-amber-500/45 bg-amber-500/15 text-amber-200'
                            : 'border-rose-500/45 bg-rose-500/15 text-rose-200'
                      }`}
                    >
                      {quoteBadge.label}
                    </span>
                    {quote?.notes && (
                      <span className="text-2xs text-slate-400 truncate">
                        {quote.notes}
                      </span>
                    )}
                  </div>
                )}

                {/* Line 2 (Mobile < sm): Balanced unboxed inline stat strip */}
                <div className="sm:hidden flex flex-wrap items-center gap-x-2 gap-y-0.5 text-micro font-mono tabular-nums text-slate-300">
                  <span className="font-semibold text-emerald-300">
                    {item.ipRoleFitPct}% {item.bestIpRole}
                  </span>
                  <span className="text-slate-400">·</span>
                  <span className="text-slate-200">{item.budget.feeLabel}</span>
                  <span className="text-slate-400">·</span>
                  <span className="text-amber-300">{wageLabel}</span>
                  <span className="text-slate-400">·</span>
                  <span className="font-sans text-sky-200">
                    {item.character.personalityLabel}
                  </span>
                </div>

                {/* Desktop 4-KPI Grid (sm+) */}
                <div className="hidden sm:grid sm:grid-cols-2 gap-1.5 text-xs">
                  <div className="rounded-lg border border-slate-800 bg-slate-950/85 px-2 py-1.5 min-w-0">
                    <div className="type-label text-slate-400 truncate">
                      FM27 Role Fit
                    </div>
                    <div className="mt-0.5 font-semibold text-emerald-300 truncate">
                      {item.ipRoleFitPct}% · {item.bestIpRole}
                    </div>
                  </div>
                  <div className="rounded-lg border border-slate-800 bg-slate-950/85 px-2 py-1.5 min-w-0">
                    <div className="type-label text-slate-400 truncate">
                      Personality
                    </div>
                    <div className="mt-0.5 font-semibold text-sky-200 truncate">
                      {item.character.personalityLabel}
                    </div>
                  </div>
                  <div className="rounded-lg border border-slate-800 bg-slate-950/85 px-2 py-1.5 min-w-0">
                    <div className="type-label text-slate-400 truncate">
                      Deal / Fee
                    </div>
                    <div className="mt-0.5 font-mono text-xs font-semibold text-slate-200 truncate">
                      {item.budget.feeLabel}
                    </div>
                  </div>
                  <div className="rounded-lg border border-slate-800 bg-slate-950/85 px-2 py-1.5 min-w-0">
                    <div className="type-label text-slate-400 truncate">
                      Wage vs Squad
                    </div>
                    <div className="mt-0.5 font-mono text-xs font-semibold text-amber-300 truncate">
                      {wageLabel}
                    </div>
                  </div>
                </div>

                {/* Desktop 4 Position-Relevant Attributes (sm+) */}
                <div className="hidden sm:grid sm:grid-cols-4 gap-1.5 text-center font-mono">
                  {relevantAttributes.map((attrChip) => (
                    <div
                      key={attrChip.label}
                      className="rounded-lg bg-slate-950/85 border border-slate-800 px-1.5 py-1.5 min-w-0"
                    >
                      <div className="type-meta uppercase tracking-wider text-slate-400 truncate">
                        {attrChip.label}
                      </div>
                      <div
                        className={`text-xs tabular-nums ${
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

                {/* Line 3: Concise Headline (compact 1-line on mobile, full Now/Why on sm+) */}
                <div className="text-micro space-y-1 sm:rounded-lg sm:border sm:border-slate-800/90 sm:bg-slate-950/60 sm:px-2.5 sm:py-2">
                  <div className="font-semibold text-slate-100 flex items-center gap-1">
                    <Sparkles className="h-3 w-3 text-emerald-400 shrink-0" />
                    <span className="truncate">{item.headline}</span>
                  </div>
                  <p className="hidden sm:line-clamp-2 text-slate-300 leading-snug">
                    {item.howFitsNow}
                  </p>
                </div>

                {/* Actions */}
                <div className="grid grid-cols-3 gap-1.5 pt-1 border-t border-slate-800/80">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleToggleCompareTray(target);
                    }}
                    className={`min-h-[38px] sm:min-h-[32px] inline-flex items-center justify-center rounded-lg border px-2 py-1 text-micro font-semibold transition cursor-pointer ${
                      inCompareTray
                        ? 'bg-amber-500/25 border-amber-400/60 text-amber-200'
                        : 'bg-slate-800/70 hover:bg-slate-700/80 border-slate-700 text-slate-300'
                    }`}
                  >
                    {inCompareTray ? 'In Tray' : '+ Tray'}
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setCompareTarget(target);
                    }}
                    className="min-h-[38px] sm:min-h-[32px] inline-flex items-center justify-center gap-1 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/35 px-2 py-1 text-micro font-semibold text-sky-300 transition cursor-pointer"
                  >
                    <GitCompare className="h-3 w-3 shrink-0" />
                    <span>Compare</span>
                  </button>
                  {onLogAgentQuote && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onLogAgentQuote(target);
                      }}
                      className={`min-h-[38px] sm:min-h-[32px] inline-flex items-center justify-center gap-1 rounded-lg border px-2 py-1 text-micro font-semibold transition cursor-pointer ${
                        quote
                          ? 'bg-emerald-500/20 border-emerald-500/45 text-emerald-200'
                          : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-200'
                      }`}
                    >
                      <span>{quote ? 'Edit Quote' : 'Agent Quote'}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleToggleTrack(target);
                    }}
                    className={`min-h-[38px] sm:min-h-[32px] inline-flex items-center justify-center gap-1 rounded-lg border px-2 py-1 text-micro font-semibold transition cursor-pointer ${
                      isPinned
                        ? 'bg-amber-500/20 border-amber-400/50 text-amber-200'
                        : 'bg-emerald-500/15 hover:bg-emerald-500/25 border-emerald-500/35 text-emerald-300'
                    }`}
                  >
                    {isPinned ? (
                      <>
                        <BookmarkCheck className="h-3 w-3 shrink-0" /> ★ Pinned
                      </>
                    ) : (
                      <>★ Pin</>
                    )}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {nearMisses.length > 0 && (
        <div
          className="rounded-xl border border-amber-500/35 bg-amber-950/15 p-3 sm:p-3.5 space-y-2.5"
          aria-label="Closest shortlist near misses"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <h4 className="text-xs font-bold text-amber-200 flex items-center gap-1.5">
                <Sparkles className="h-3.5 w-3.5 shrink-0 text-amber-300" />
                Closest Near Misses ({nearMisses.length})
              </h4>
              <p className="type-body text-slate-400 mt-0.5">
                Missed your active filter on 1 detail — tap a player to inspect or widen that filter.
              </p>
            </div>
          </div>

          <div className="space-y-2">
            {nearMisses.map((nm) => {
              const { target } = nm.item;
              return (
                <div
                  key={`near-${target.uid || target.name}`}
                  role="button"
                  tabIndex={0}
                  onClick={() => handleOpenTargetCard(target)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      handleOpenTargetCard(target);
                    }
                  }}
                  className="rounded-xl border border-slate-800 bg-slate-900/70 hover:border-amber-400/50 p-2.5 sm:p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-left transition cursor-pointer"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs">
                      <span className="font-bold text-white truncate">
                        {target.name}
                      </span>
                      <span className="text-micro text-slate-400 font-mono">
                        {formatAge(target.age)}y ·{' '}
                        <span className="text-emerald-300 font-semibold">
                          {target.primaryPosition}
                        </span>{' '}
                        · {nm.item.ipRoleFitPct}% {nm.item.bestIpRole}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="inline-flex items-center rounded-md border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-2xs font-semibold text-amber-200">
                        Missed: {nm.missedReasons[0]}
                      </span>
                      <span className="text-2xs text-slate-400 truncate">
                        {target.currentClub || 'Free Agent'} · {nm.item.budget.feeLabel}
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setCompareTarget(target);
                      }}
                      className="min-h-[38px] sm:min-h-[32px] inline-flex items-center justify-center gap-1 rounded-lg border border-sky-500/40 bg-sky-500/15 hover:bg-sky-500/25 px-2.5 py-1 text-micro font-semibold text-sky-200 transition cursor-pointer"
                    >
                      <GitCompare className="h-3 w-3 shrink-0" />
                      <span>VS Starter</span>
                    </button>
                    {nm.relaxAction && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleRelaxFilter(nm.relaxAction!);
                        }}
                        className="min-h-[38px] sm:min-h-[32px] inline-flex items-center justify-center rounded-lg border border-amber-500/40 bg-amber-500/15 hover:bg-amber-500/25 px-2.5 py-1 text-micro font-semibold text-amber-200 transition cursor-pointer"
                      >
                        {nm.relaxAction.label}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {filteredItems.length > visibleItems.length && (() => {
        const remaining = filteredItems.length - visibleItems.length;
        const nextStep = Math.min(SHORTLIST_PAGE_SIZE, remaining);
        return (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <span className="text-micro text-slate-400">
              Showing {visibleItems.length} of {filteredItems.length} shortlisted players
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  setVisibleLimit((prev) =>
                    nextWindowLimit(prev, SHORTLIST_PAGE_SIZE, filteredItems.length)
                  )
                }
                className="min-h-[44px] sm:min-h-[32px] px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-800 text-slate-200 hover:bg-slate-700 cursor-pointer transition"
              >
                Show {nextStep} More
              </button>
              {remaining > SHORTLIST_PAGE_SIZE && (
                <button
                  type="button"
                  onClick={() => setVisibleLimit(filteredItems.length)}
                  className="min-h-[44px] sm:min-h-[32px] px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600/15 text-emerald-200 border border-emerald-500/30 hover:bg-emerald-600/25 cursor-pointer transition"
                >
                  Show All ({filteredItems.length})
                </button>
              )}
            </div>
          </div>
        );
      })()}
    </div>
  );
};
