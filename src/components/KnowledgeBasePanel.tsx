import React, { useDeferredValue, useEffect, useId, useMemo, useRef, useState } from 'react';
import { formatDisplayDate } from '../utils/dateFormat';
import { DisclosureButton } from './DisclosureButton';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Compass,
  ExternalLink,
  Filter,
  RotateCcw,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  FM27_KNOWLEDGE_BASE,
  KNOWLEDGE_CATEGORIES,
  KnowledgeCategory,
  searchFm27KnowledgeBase,
  VERIFICATION_TIERS,
  VerificationTier,
  verifyFm27Accuracy,
  type Fm27KnowledgeEntry,
} from '../data/fm27KnowledgeBase';
import { PrimaryButton } from './ui/PrimaryButton';
import { FilterResultsStatus } from './ui/FilterResultsStatus';
import { VERIFIED_FM27_PATCH } from '../data/fm27PatchVersion';
import { SectionHeading } from './ui/SectionHeading';
import { PlayerRecord } from '../types/fm27';
import {
  isBuildAtOrAfter,
  resolveSaveCompatibility,
  type SaveCompatibilityMetaInput,
  type SaveCompatibilityResolution,
} from '../utils/fm27SaveCompatibility';
import { useModalDialog } from '../hooks/useModalDialog';
import { resolveNeighborFocusKeys, useInlineFocusHandoff } from '../hooks/useInlineFocusHandoff';
import { trapTabKey } from '../utils/focusTrap';
import {
  ANALYST_LEVEL_OPTIONS,
  METRIC_EXPLAINER_ORDER,
  METRIC_EXPLAINERS,
  shouldAutoOpenRatingsGuide,
  VERIFICATION_TIER_META,
} from '../utils/metricExplainers';
import { LabeledInput, LabeledTextarea } from './form/FormField';
import { IconButton } from './IconButton';
import { StatusBadge } from './ui/StatusBadge';
import type { SemanticTone } from '../design/statusTokens';
import { useRovingTablist } from '../hooks/useRovingTablist';
import { InlineLazyFallback, LazyBoundary } from './LazyBoundary';
import { createRetryableLazy } from '../utils/lazyModuleCache';
import { captureEvent } from '../utils/telemetry';

const KnowledgeBaseRolesTab = createRetryableLazy(
  () =>
    import('./knowledge-base/KnowledgeBaseRolesTab').then((m) => ({
      default: m.KnowledgeBaseRolesTab,
    })),
  'KnowledgeBasePanel:KnowledgeBaseRolesTab',
);

const KnowledgeBasePlaybookTab = createRetryableLazy(
  () =>
    import('./knowledge-base/KnowledgeBasePlaybookTab').then((m) => ({
      default: m.KnowledgeBasePlaybookTab,
    })),
  'KnowledgeBasePanel:KnowledgeBasePlaybookTab',
);

interface KnowledgeBasePanelProps {
  isOpen: boolean;
  onClose: () => void;
  players?: PlayerRecord[];
  initialQuery?: string;
  saveMeta?: SaveCompatibilityMetaInput | null;
  developerDiagnosticsEnabled?: boolean;
}

type DrawerTab = 'mechanics' | 'roles' | 'playbook';
type LifecycleStatusFilter = 'active' | 'all' | 'deprecated';

const DRAWER_TAB_ORDER: readonly DrawerTab[] = ['mechanics', 'roles', 'playbook'] as const;

const CATEGORIES: Array<'All' | KnowledgeCategory> = ['All', ...KNOWLEDGE_CATEGORIES];

const TIER_META = VERIFICATION_TIER_META;

function getVerificationTierTone(tier: VerificationTier): SemanticTone {
  switch (tier) {
    case 'developer-primary':
      return 'positive';
    case 'reproducible-test':
    case 'community-benchmark':
      return 'info';
    case 'personal-heuristic':
      return 'warning';
  }
}

const TIER_FILTERS: Array<'All' | VerificationTier> = ['All', ...VERIFICATION_TIERS];

const STATUS_FILTERS: ReadonlyArray<{ id: LifecycleStatusFilter; label: string }> = [
  { id: 'active', label: 'Active' },
  { id: 'all', label: 'All' },
  { id: 'deprecated', label: 'Deprecated / Superseded' },
];

function isEntryDeprecatedForBuild(
  entry: Fm27KnowledgeEntry,
  activeCompatibility: SaveCompatibilityResolution | null,
): boolean {
  return (
    entry.status !== 'active' ||
    Boolean(
      entry.deprecatedInBuild &&
      activeCompatibility &&
      isBuildAtOrAfter(activeCompatibility, entry.deprecatedInBuild),
    )
  );
}

const EMPTY_PLAYERS: PlayerRecord[] = [];

export const KnowledgeBasePanel: React.FC<KnowledgeBasePanelProps> = ({
  isOpen,
  onClose,
  players = EMPTY_PLAYERS,
  initialQuery = '',
  saveMeta = null,
  developerDiagnosticsEnabled = false,
}) => {
  const [drawerTab, setDrawerTab] = useState<DrawerTab>('mechanics');
  const [query, setQuery] = useState(initialQuery === '__playbook__' ? '' : initialQuery);
  const deferredQuery = useDeferredValue(query);
  const [selectedCategory, setSelectedCategory] = useState<'All' | KnowledgeCategory>('All');
  const [selectedTier, setSelectedTier] = useState<'All' | VerificationTier>('All');
  const [selectedStatus, setSelectedStatus] = useState<LifecycleStatusFilter>('active');
  const [showFilters, setShowFilters] = useState(false);
  const [highlightedEntryId, setHighlightedEntryId] = useState<string | null>(null);
  const [verifyInput, setVerifyInput] = useState('');
  const accuracyCheckerHeadingId = useId();
  const filtersPanelId = useId();
  const cardRefs = useRef<Record<string, HTMLDivElement | null>>({});

  useEffect(() => {
    if (!developerDiagnosticsEnabled) {
      setSelectedTier('All');
      setSelectedStatus('active');
      setVerifyInput('');
    }
  }, [developerDiagnosticsEnabled]);

  const effectiveTier: 'All' | VerificationTier = developerDiagnosticsEnabled
    ? selectedTier
    : 'All';
  const effectiveStatus: LifecycleStatusFilter = developerDiagnosticsEnabled
    ? selectedStatus
    : 'active';

  const activeFilterCount =
    (selectedCategory !== 'All' ? 1 : 0) +
    (effectiveTier !== 'All' ? 1 : 0) +
    (effectiveStatus !== 'active' ? 1 : 0);

  const activeCompatibility = useMemo<SaveCompatibilityResolution | null>(
    () => (saveMeta ? resolveSaveCompatibility(saveMeta) : null),
    [saveMeta],
  );

  const wasOpenRef = useRef(false);
  const drawerTabRef = useRef<DrawerTab>(drawerTab);
  drawerTabRef.current = drawerTab;

  useEffect(() => {
    const justOpened = isOpen && !wasOpenRef.current;
    wasOpenRef.current = isOpen;
    if (isOpen) {
      if (initialQuery === '__playbook__') {
        if (justOpened || drawerTabRef.current !== 'playbook') {
          captureEvent('knowledge_base_tab_changed', {
            tab: 'playbook',
            source: 'deep_link',
          });
        }
        setDrawerTab('playbook');
        setQuery('');
      } else {
        setQuery(initialQuery);
        if (initialQuery.trim()) {
          setDrawerTab('mechanics');
          setSelectedCategory('All');
          setSelectedTier('All');
          setSelectedStatus('active');
          setShowFilters(false);
        }
      }
    }
  }, [isOpen, initialQuery]);

  const rootRef = useRef<HTMLDivElement | null>(null);
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  useModalDialog({ isOpen, onClose, surfaceRef, rootRef });
  const focusHandoff = useInlineFocusHandoff({ enabled: isOpen });

  const entryById = useMemo(
    () => new Map(FM27_KNOWLEDGE_BASE.map((entry) => [entry.id, entry])),
    [],
  );

  const results = useMemo(() => {
    const base = deferredQuery.trim()
      ? searchFm27KnowledgeBase(deferredQuery, FM27_KNOWLEDGE_BASE.length)
      : FM27_KNOWLEDGE_BASE;
    const filtered = base.filter((e) => {
      if (selectedCategory !== 'All' && e.category !== selectedCategory) return false;
      if (effectiveTier !== 'All' && e.verificationTier !== effectiveTier) return false;
      const deprecated = isEntryDeprecatedForBuild(e, activeCompatibility);
      if (effectiveStatus === 'active' && deprecated) return false;
      if (effectiveStatus === 'deprecated' && !deprecated) return false;
      return true;
    });
    return [...filtered].sort((a, b) => {
      const aDeprecated = isEntryDeprecatedForBuild(a, activeCompatibility) ? 1 : 0;
      const bDeprecated = isEntryDeprecatedForBuild(b, activeCompatibility) ? 1 : 0;
      return aDeprecated - bDeprecated;
    });
  }, [deferredQuery, selectedCategory, effectiveTier, effectiveStatus, activeCompatibility]);

  const mechanicsStatusMessage =
    results.length === 0
      ? 'No matching FM27 knowledge entries.'
      : `${results.length} FM27 knowledge ${results.length === 1 ? 'entry' : 'entries'} shown.`;

  const mechanicsStatusKey = `${results.length}|${selectedCategory}|${effectiveTier}|${effectiveStatus}|${deferredQuery.trim()}`;

  useEffect(() => {
    if (!highlightedEntryId) return;
    const targetEl = cardRefs.current[highlightedEntryId];
    if (targetEl && typeof targetEl.scrollIntoView === 'function') {
      targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    const timer = window.setTimeout(() => {
      setHighlightedEntryId((current) => (current === highlightedEntryId ? null : current));
    }, 4000);
    return () => window.clearTimeout(timer);
  }, [highlightedEntryId, results]);

  const countMechanicsResults = (
    nextQuery: string,
    nextCategory: 'All' | KnowledgeCategory,
    nextTier: 'All' | VerificationTier,
    nextStatus: LifecycleStatusFilter,
  ): number => {
    const base = nextQuery.trim()
      ? searchFm27KnowledgeBase(nextQuery, FM27_KNOWLEDGE_BASE.length)
      : FM27_KNOWLEDGE_BASE;
    return base.filter((e) => {
      if (nextCategory !== 'All' && e.category !== nextCategory) return false;
      if (nextTier !== 'All' && e.verificationTier !== nextTier) return false;
      const deprecated = isEntryDeprecatedForBuild(e, activeCompatibility);
      if (nextStatus === 'active' && deprecated) return false;
      if (nextStatus === 'deprecated' && !deprecated) return false;
      return true;
    }).length;
  };

  const handleSelectCategory = (cat: 'All' | KnowledgeCategory) => {
    if (cat === selectedCategory) return;
    setSelectedCategory(cat);
    captureEvent('knowledge_base_filtered', {
      tab: 'mechanics',
      control: 'category',
      category: cat,
      tier: effectiveTier,
      status: effectiveStatus,
      has_search: Boolean(query.trim()),
      result_count: countMechanicsResults(query, cat, effectiveTier, effectiveStatus),
    });
  };

  const handleSelectTier = (tier: 'All' | VerificationTier) => {
    if (tier === selectedTier) return;
    setSelectedTier(tier);
    const nextEffectiveTier: 'All' | VerificationTier = developerDiagnosticsEnabled ? tier : 'All';
    captureEvent('knowledge_base_filtered', {
      tab: 'mechanics',
      control: 'tier',
      category: selectedCategory,
      tier: nextEffectiveTier,
      status: effectiveStatus,
      has_search: Boolean(query.trim()),
      result_count: countMechanicsResults(
        query,
        selectedCategory,
        nextEffectiveTier,
        effectiveStatus,
      ),
    });
  };

  const handleSelectStatus = (status: LifecycleStatusFilter) => {
    if (status === selectedStatus) return;
    setSelectedStatus(status);
    const nextEffectiveStatus: LifecycleStatusFilter = developerDiagnosticsEnabled
      ? status
      : 'active';
    captureEvent('knowledge_base_filtered', {
      tab: 'mechanics',
      control: 'status',
      category: selectedCategory,
      tier: effectiveTier,
      status: nextEffectiveStatus,
      has_search: Boolean(query.trim()),
      result_count: countMechanicsResults(
        query,
        selectedCategory,
        effectiveTier,
        nextEffectiveStatus,
      ),
    });
  };

  const handleJumpToReplacement = (replacement: Fm27KnowledgeEntry) => {
    captureEvent('knowledge_base_replacement_jumped', {
      category: replacement.category,
    });
    setQuery('');
    setSelectedCategory('All');
    setSelectedTier('All');
    setSelectedStatus('active');
    setShowFilters(false);
    setHighlightedEntryId(replacement.id);
  };

  const handleResetFilters = () => {
    focusHandoff.requestFocus(['search-input', 'filters-toggle']);
    const hadChanges =
      query.trim().length > 0 ||
      selectedCategory !== 'All' ||
      selectedTier !== 'All' ||
      selectedStatus !== 'active';
    setQuery('');
    setSelectedCategory('All');
    setSelectedTier('All');
    setSelectedStatus('active');
    setShowFilters(false);
    setHighlightedEntryId(null);
    if (hadChanges) {
      captureEvent('knowledge_base_filtered', {
        tab: 'mechanics',
        control: 'reset',
        category: 'All',
        tier: 'All',
        status: 'active',
        has_search: false,
        result_count: countMechanicsResults('', 'All', 'All', 'active'),
      });
    }
  };

  const activeFilterPills = useMemo(() => {
    const pills: Array<{
      id: 'category' | 'tier' | 'status';
      label: string;
      removeLabel: string;
      onRemove: () => void;
    }> = [];
    if (selectedCategory !== 'All') {
      pills.push({
        id: 'category',
        label: selectedCategory,
        removeLabel: `Remove category filter: ${selectedCategory}`,
        onRemove: () => handleSelectCategory('All'),
      });
    }
    if (effectiveTier !== 'All') {
      const tierLabel = TIER_META[effectiveTier].shortLabel;
      pills.push({
        id: 'tier',
        label: tierLabel,
        removeLabel: `Remove verification tier filter: ${tierLabel}`,
        onRemove: () => handleSelectTier('All'),
      });
    }
    if (effectiveStatus !== 'active') {
      const statusLabel =
        STATUS_FILTERS.find((opt) => opt.id === effectiveStatus)?.label ?? effectiveStatus;
      pills.push({
        id: 'status',
        label: `Status: ${statusLabel}`,
        removeLabel: `Remove lifecycle status filter: ${statusLabel}`,
        onRemove: () => handleSelectStatus('active'),
      });
    }
    return pills;
  }, [
    selectedCategory,
    effectiveTier,
    effectiveStatus,
    query,
    activeCompatibility,
    developerDiagnosticsEnabled,
  ]);

  const verification = useMemo(() => {
    if (!verifyInput.trim()) return null;
    return verifyFm27Accuracy(verifyInput);
  }, [verifyInput]);

  const handleDrawerTabChange = (nextTab: DrawerTab) => {
    if (nextTab === drawerTab) return;
    setDrawerTab(nextTab);
    captureEvent('knowledge_base_tab_changed', {
      tab: nextTab,
      source: 'tablist',
    });
  };

  const drawerTablist = useRovingTablist<DrawerTab>({
    items: DRAWER_TAB_ORDER,
    activeId: drawerTab,
    onChange: handleDrawerTabChange,
    ariaLabel: 'Knowledge base sections',
    idPrefix: 'kb-drawer',
  });

  if (!isOpen) return null;

  return (
    <div
      ref={rootRef}
      role="dialog"
      aria-modal="true"
      aria-label="FM27 verified knowledge base"
      className="fixed inset-0 z-50 flex items-center justify-end bg-slate-950/75 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        ref={surfaceRef}
        tabIndex={-1}
        className="h-full w-full max-w-2xl overflow-y-auto overscroll-contain border-l border-slate-800 bg-slate-900 shadow-2xl flex flex-col"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => trapTabKey(e, surfaceRef.current, document.activeElement)}
      >
        {/* Pinned Compact Top Bar: Title & Close Only */}
        <div
          data-testid="kb-sticky-header"
          className="sticky top-0 z-10 shrink-0 border-b border-slate-800 bg-slate-900/95 px-4 sm:px-5 pb-3 short-viewport:py-2 backdrop-blur"
          style={{ paddingTop: 'calc(1rem + env(safe-area-inset-top, 0px))' }}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-300">
                <BookOpen className="h-4 w-4" />
              </div>
              <SectionHeading level={2} scale="section" className="min-w-0 text-white break-words">
                FM27 Knowledge Hub &amp; Dual-Phase Encyclopedia
              </SectionHeading>
            </div>
            <IconButton
              onClick={onClose}
              className="shrink-0 min-h-[44px] min-w-[44px] desktop-shell:min-h-[32px] desktop-shell:min-w-[32px] rounded-lg text-slate-400 hover:bg-slate-800 hover:text-white"
              aria-label="Close knowledge base"
            >
              <X aria-hidden="true" className="h-5 w-5" />
            </IconButton>
          </div>
        </div>

        {/* Scrollable Subtitle & 3-Tab Switcher */}
        <div className="shrink-0 border-b border-slate-800 bg-slate-900/95 px-4 sm:px-5 py-3 short-viewport:py-2 space-y-3 short-viewport:space-y-2">
          <p className="text-xs text-slate-400">
            {developerDiagnosticsEnabled
              ? activeCompatibility
                ? `Active save build: ${activeCompatibility.build} (${activeCompatibility.level}) · Pure IP/OOP role catalogue`
                : `Verified through FM27 ${VERIFIED_FM27_PATCH} · Pure IP/OOP role catalogue (zero legacy duties)`
              : `FM27 ${VERIFIED_FM27_PATCH} tactical roles, match engine guides, and playbook`}
          </p>

          {/* Drawer Tab Switcher */}
          <div
            {...drawerTablist.getTablistProps()}
            className="flex flex-wrap gap-2 desktop-shell:grid desktop-shell:grid-cols-3"
          >
            <button
              {...drawerTablist.getTabProps('mechanics', 0)}
              className={`min-h-[44px] desktop-shell:min-h-[36px] flex-1 min-w-fit max-w-full inline-flex items-center justify-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold border transition cursor-pointer ${
                drawerTab === 'mechanics'
                  ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                  : 'surface-recessed text-slate-400 hover:text-slate-200'
              }`}
            >
              <ShieldCheck aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
              <span>Mechanics</span>
            </button>
            <button
              {...drawerTablist.getTabProps('roles', 1)}
              className={`min-h-[44px] desktop-shell:min-h-[36px] flex-1 min-w-fit max-w-full inline-flex items-center justify-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold border transition cursor-pointer ${
                drawerTab === 'roles'
                  ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                  : 'surface-recessed text-slate-400 hover:text-slate-200'
              }`}
            >
              <Compass aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
              <span>Roles</span>
            </button>
            <button
              {...drawerTablist.getTabProps('playbook', 2)}
              className={`min-h-[44px] desktop-shell:min-h-[36px] flex-1 min-w-fit max-w-full inline-flex items-center justify-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold border transition cursor-pointer ${
                drawerTab === 'playbook'
                  ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                  : 'surface-recessed text-slate-400 hover:text-slate-200'
              }`}
            >
              <BookOpen aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
              <span>Playbook</span>
            </button>
          </div>
        </div>

        <div
          {...drawerTablist.getPanelProps(drawerTab)}
          className="px-4 pt-4 space-y-4 md:px-5 flex-1"
          style={{ paddingBottom: 'calc(1.25rem + env(safe-area-inset-bottom, 0px))' }}
        >
          {drawerTab === 'mechanics' ? (
            <>
              {/* Search & Category Filter */}
              <div className="space-y-3">
                <div className="flex items-center gap-2">
                  <div className="relative flex-1 min-w-0">
                    <Search
                      aria-hidden="true"
                      className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500"
                    />
                    <LabeledInput
                      ref={focusHandoff.registerTarget('search-input')}
                      label="Search FM27 mechanics"
                      srOnlyLabel
                      type="text"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      placeholder="Search FM27 mechanics (e.g. Tracking Winger, Patch 27.2.1, corners, SCR, fatigue)…"
                      className="min-h-[44px] desktop-shell:min-h-[38px] w-full rounded-xl border border-slate-700 bg-slate-900/95 py-2 pl-9 pr-3 text-xs text-slate-100 placeholder:text-slate-400 focus-visible:border-emerald-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/60"
                    />
                  </div>
                  <DisclosureButton
                    ref={focusHandoff.registerTarget('filters-toggle')}
                    expanded={showFilters}
                    controlsId={filtersPanelId}
                    alwaysMounted
                    aria-label={
                      activeFilterCount > 0 ? `Filters (${activeFilterCount} active)` : 'Filters'
                    }
                    onClick={() => setShowFilters((prev) => !prev)}
                    className={`min-h-[44px] min-w-[44px] desktop-shell:min-h-[38px] shrink-0 inline-flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 ${
                      showFilters || activeFilterCount > 0
                        ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                        : 'border-slate-700 bg-slate-900/95 text-slate-200 hover:bg-slate-800'
                    }`}
                  >
                    <Filter aria-hidden="true" className="h-4 w-4 shrink-0" />
                    <span>Filters</span>
                    {activeFilterCount > 0 && (
                      <span aria-hidden="true">
                        <StatusBadge tone="neutral" wrap={false} className="tabular-nums">
                          {activeFilterCount}
                        </StatusBadge>
                      </span>
                    )}
                  </DisclosureButton>
                </div>
                {!showFilters && activeFilterPills.length > 0 && (
                  <div
                    role="group"
                    aria-label="Active filters"
                    className="flex flex-wrap items-center gap-1.5"
                  >
                    {activeFilterPills.map((pill) => (
                      <button
                        key={pill.id}
                        ref={focusHandoff.registerTarget(`pill:${pill.id}`)}
                        type="button"
                        onClick={() => {
                          const orderedPillIds = activeFilterPills.map((item) => item.id);
                          focusHandoff.requestFocus([
                            ...resolveNeighborFocusKeys(orderedPillIds, pill.id, 'pill:'),
                            'filters-toggle',
                            'search-input',
                          ]);
                          pill.onRemove();
                        }}
                        aria-label={pill.removeLabel}
                        className="min-h-[44px] desktop-shell:min-h-[28px] inline-flex items-center gap-1.5 rounded-md border border-emerald-500/40 bg-emerald-500/15 px-2 py-1 type-meta font-medium text-emerald-300 hover:bg-emerald-500/25 transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
                      >
                        <span>{pill.label}</span>
                        <X aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={handleResetFilters}
                      className="min-h-[44px] desktop-shell:min-h-[28px] inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800/70 px-2 py-1 type-meta font-semibold text-slate-200 hover:bg-slate-800 hover:text-white transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
                    >
                      <RotateCcw aria-hidden="true" className="h-3 w-3 shrink-0" />
                      <span>Reset</span>
                    </button>
                  </div>
                )}
                <div
                  id={filtersPanelId}
                  className={
                    showFilters
                      ? 'space-y-3 rounded-xl border border-slate-800 surface-recessed p-3'
                      : 'hidden'
                  }
                >
                  {activeFilterCount > 0 && (
                    <div className="flex items-center justify-between gap-2 border-b border-slate-800 pb-2">
                      <span className="type-meta font-medium text-slate-300">
                        {activeFilterCount} active {activeFilterCount === 1 ? 'filter' : 'filters'}
                      </span>
                      <button
                        type="button"
                        onClick={handleResetFilters}
                        className="min-h-[44px] desktop-shell:min-h-[30px] inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 py-2 desktop-shell:py-1 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/25 transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
                      >
                        <RotateCcw aria-hidden="true" className="h-3.5 w-3.5" />
                        Reset filters
                      </button>
                    </div>
                  )}
                  <div
                    className="flex flex-wrap gap-1.5"
                    role="group"
                    aria-label="Filter by category"
                  >
                    {CATEGORIES.map((cat) => {
                      const active = selectedCategory === cat;
                      return (
                        <button
                          key={cat}
                          type="button"
                          aria-pressed={active}
                          onClick={() => handleSelectCategory(cat)}
                          className={`min-h-[44px] min-w-[44px] desktop-shell:min-h-[24px] desktop-shell:min-w-[24px] inline-flex items-center justify-center rounded-md px-2 py-0.5 type-meta font-medium border transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 ${
                            active
                              ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                              : 'bg-slate-800/70 border-slate-700 text-slate-300 hover:bg-slate-800 hover:text-white'
                          }`}
                        >
                          {cat}
                        </button>
                      );
                    })}
                  </div>
                  {developerDiagnosticsEnabled && (
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
                      <div
                        className="flex flex-wrap items-center gap-1.5"
                        role="group"
                        aria-label="Filter by verification tier"
                      >
                        <span className="type-meta font-medium text-slate-400">Tier:</span>
                        {TIER_FILTERS.map((tier) => {
                          const active = selectedTier === tier;
                          const label = tier === 'All' ? 'All tiers' : TIER_META[tier].shortLabel;
                          return (
                            <button
                              key={tier}
                              type="button"
                              aria-pressed={active}
                              onClick={() => handleSelectTier(tier)}
                              className={`min-h-[44px] min-w-[44px] desktop-shell:min-h-[24px] desktop-shell:min-w-[24px] inline-flex items-center justify-center rounded-md px-2 py-0.5 type-meta font-medium border transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 ${
                                active
                                  ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                                  : 'bg-slate-800/70 border-slate-700 text-slate-300 hover:bg-slate-800 hover:text-white'
                              }`}
                            >
                              {label}
                            </button>
                          );
                        })}
                      </div>
                      <div
                        className="flex flex-wrap items-center gap-1.5"
                        role="group"
                        aria-label="Filter by lifecycle status"
                      >
                        <span className="type-meta font-medium text-slate-400">Status:</span>
                        {STATUS_FILTERS.map((opt) => {
                          const active = selectedStatus === opt.id;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              aria-pressed={active}
                              onClick={() => handleSelectStatus(opt.id)}
                              className={`min-h-[44px] min-w-[44px] desktop-shell:min-h-[24px] desktop-shell:min-w-[24px] inline-flex items-center justify-center rounded-md px-2 py-0.5 type-meta font-medium border transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 ${
                                active
                                  ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                                  : 'bg-slate-800/70 border-slate-700 text-slate-300 hover:bg-slate-800 hover:text-white'
                              }`}
                            >
                              {opt.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Single "How Ratings & Scores Work" Reference Card (R130) */}
              <details
                open={shouldAutoOpenRatingsGuide(query)}
                className="group rounded-xl border border-emerald-500/30 surface-recessed"
              >
                <summary className="flex min-h-[44px] desktop-shell:min-h-[34px] list-none cursor-pointer items-center justify-between gap-2 px-4 py-2 heading-card text-emerald-300 [&::-webkit-details-marker]:hidden">
                  <span className="flex items-center gap-2">
                    <BookOpen className="h-4 w-4 shrink-0" />
                    How Ratings &amp; Scores Work
                  </span>
                  <span className="type-meta font-normal text-slate-400 group-open:hidden">
                    Open guide
                  </span>
                  <span className="type-meta font-normal text-slate-400 hidden group-open:inline">
                    Hide guide
                  </span>
                </summary>
                <div className="px-4 pb-4 pt-1 space-y-3 border-t border-slate-800/80">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {METRIC_EXPLAINER_ORDER.map((id) => {
                      const item = METRIC_EXPLAINERS[id];
                      const itemTier = item.verificationTier
                        ? TIER_META[item.verificationTier]
                        : null;
                      return (
                        <div
                          key={item.id}
                          className="rounded-lg border surface-elevated p-3 space-y-1"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-1.5">
                            <div className="heading-card text-white">{item.title}</div>
                            {developerDiagnosticsEnabled && item.verificationTier && itemTier && (
                              <StatusBadge
                                tone={getVerificationTierTone(item.verificationTier)}
                                wrap
                                className="max-w-full"
                              >
                                {itemTier.label}
                              </StatusBadge>
                            )}
                          </div>
                          {developerDiagnosticsEnabled && item.patchNote && (
                            <p className="type-meta text-slate-400 leading-snug">
                              {item.patchNote}
                            </p>
                          )}
                          <p className="type-body text-slate-300 leading-snug">{item.short}</p>
                          <p className="type-body text-emerald-300 leading-snug">
                            {item.howToRead}
                          </p>
                        </div>
                      );
                    })}
                  </div>

                  <div className="rounded-lg border surface-elevated p-3 space-y-1.5">
                    <div className="text-xs font-bold text-white">AI Analyst Reasoning Levels</div>
                    <div className="space-y-1">
                      {ANALYST_LEVEL_OPTIONS.map((opt) => (
                        <div key={opt.id} className="type-meta text-slate-300 leading-snug">
                          <strong className="text-emerald-300">
                            {opt.label} ({opt.speedLabel}):
                          </strong>{' '}
                          {opt.detail}
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </details>

              {/* Knowledge Entries */}
              <div className="space-y-3">
                <FilterResultsStatus
                  message={mechanicsStatusMessage}
                  changeKey={mechanicsStatusKey}
                  testId="kb-mechanics-filter-status"
                />
                {results.length === 0 ? (
                  <div className="rounded-xl border surface-recessed p-5 text-center space-y-3">
                    <p className="text-sm font-semibold text-white">
                      No matching FM27 knowledge entries
                    </p>
                    <p className="text-xs text-slate-400">
                      {developerDiagnosticsEnabled
                        ? 'Try a broader search term or clear your category, verification tier, and status filters.'
                        : 'Try a broader search term or clear your category filter.'}
                    </p>
                    <button
                      type="button"
                      onClick={handleResetFilters}
                      className="min-h-[44px] desktop-shell:min-h-[30px] inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 py-2 desktop-shell:py-1.5 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/25 transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
                    >
                      <RotateCcw aria-hidden="true" className="h-3.5 w-3.5" />
                      Reset filters
                    </button>
                  </div>
                ) : (
                  results.map((entry) => {
                    const tierInfo = TIER_META[entry.verificationTier];
                    const isDeprecatedForBuild = isEntryDeprecatedForBuild(
                      entry,
                      activeCompatibility,
                    );
                    const isHighlighted = highlightedEntryId === entry.id;
                    const replacement = entry.supersededById
                      ? entryById.get(entry.supersededById)
                      : null;

                    return (
                      <div
                        key={entry.id}
                        id={`kb-entry-${entry.id}`}
                        ref={(node) => {
                          cardRefs.current[entry.id] = node;
                        }}
                        className={`rounded-xl border surface-recessed p-4 space-y-3 transition ${
                          isHighlighted
                            ? 'border-emerald-500/60 ring-2 ring-emerald-400/50'
                            : isDeprecatedForBuild
                              ? 'border-slate-800/70 opacity-65'
                              : 'border-slate-800'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                            <StatusBadge
                              tone="positive"
                              wrap
                              className="max-w-full uppercase tracking-wider"
                            >
                              {entry.category}
                            </StatusBadge>
                            {developerDiagnosticsEnabled && (
                              <StatusBadge
                                tone={getVerificationTierTone(entry.verificationTier)}
                                wrap
                                className="max-w-full"
                              >
                                {tierInfo.label}
                              </StatusBadge>
                            )}
                          </div>
                          {developerDiagnosticsEnabled && (
                            <span className="type-meta font-mono text-slate-400">
                              {entry.patchVerified} · v{entry.introducedInBuild}–
                              {entry.lastVerifiedBuild} · Verified{' '}
                              {formatDisplayDate(entry.verifiedDate)}
                            </span>
                          )}
                        </div>
                        {isDeprecatedForBuild && (
                          <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-200 flex items-start gap-2">
                            <AlertTriangle
                              aria-hidden="true"
                              className="h-4 w-4 shrink-0 text-amber-400 mt-0.5"
                            />
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-semibold">
                                {entry.status === 'superseded' ? 'Superseded' : 'Deprecated'}
                                {entry.deprecatedInBuild
                                  ? ` in build ${entry.deprecatedInBuild}`
                                  : ''}
                                .
                              </span>
                              {replacement ? (
                                <PrimaryButton
                                  size="sm"
                                  shape="pill"
                                  onClick={() => handleJumpToReplacement(replacement)}
                                  className="target-min gap-1 py-0.5 type-meta"
                                >
                                  <span>Jump to replacement: {replacement.title}</span>
                                  <span aria-hidden="true">→</span>
                                </PrimaryButton>
                              ) : (
                                <span>
                                  Not used in verified AI Analyst answers for newer game patches.
                                </span>
                              )}
                            </div>
                          </div>
                        )}
                        <SectionHeading level={3} scale="card" className="text-white">
                          {entry.title}
                        </SectionHeading>
                        <p className="text-xs text-slate-400 leading-relaxed">{entry.summary}</p>
                        <ul className="space-y-1 pt-1">
                          {entry.keyFacts.map((fact, idx) => (
                            <li key={idx} className="text-xs text-slate-300 flex items-start gap-2">
                              <span className="text-emerald-400 mt-0.5">•</span>
                              <span>{fact}</span>
                            </li>
                          ))}
                        </ul>
                        {entry.sources.length > 0 && (
                          <div className="pt-2 border-t border-slate-800/80 flex flex-wrap items-center gap-2 type-meta text-slate-400">
                            <span className="font-semibold text-slate-300">Sources:</span>
                            {entry.sources.map((src) => (
                              <a
                                key={src.url}
                                href={src.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 min-h-[44px] desktop-shell:min-h-6 py-2 desktop-shell:py-1 text-emerald-300 hover:text-emerald-200 underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 rounded-md"
                              >
                                <span>{src.label}</span>
                                <ExternalLink aria-hidden="true" className="h-3 w-3 shrink-0" />
                              </a>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>

              {/* Collapsible FM27 Accuracy Checker (developer diagnostics only) */}
              {developerDiagnosticsEnabled && (
                <details className="group rounded-xl border border-sky-500/30 bg-sky-950/20">
                  <summary
                    id={accuracyCheckerHeadingId}
                    className="flex min-h-[44px] list-none cursor-pointer items-center justify-between gap-2 px-4 py-3 heading-card text-sky-300 [&::-webkit-details-marker]:hidden"
                  >
                    <span className="flex items-center gap-2">
                      <ShieldCheck aria-hidden="true" className="h-4 w-4 shrink-0" />
                      FM27 Accuracy Checker (Verify any tactic or AI reply)
                    </span>
                    <span className="type-meta font-normal text-slate-400 group-open:hidden">
                      Open checker
                    </span>
                    <span className="type-meta font-normal text-slate-400 hidden group-open:inline">
                      Hide checker
                    </span>
                  </summary>
                  <div className="px-4 pb-4 pt-2 space-y-3 border-t border-sky-500/20">
                    <LabeledTextarea
                      label="FM27 Accuracy Checker (Verify any tactic or AI reply)"
                      labelledById={accuracyCheckerHeadingId}
                      rows={2}
                      value={verifyInput}
                      onChange={(e) => setVerifyInput(e.target.value)}
                      placeholder="Paste any tactical advice or AI answer to check for retired FM24 roles, legacy duties, or raw CA/PA leaks…"
                      className="w-full rounded-lg border border-slate-700 bg-slate-900/95 p-2 text-xs text-slate-200 placeholder:text-slate-400 focus-visible:border-sky-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/60"
                    />
                    {verification && (
                      <div
                        className={`rounded-lg border p-3 text-xs ${
                          verification.passed
                            ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
                            : 'border-amber-500/40 bg-amber-500/10 text-amber-200'
                        }`}
                      >
                        <div className="flex items-center gap-1.5 font-semibold">
                          {verification.passed ? (
                            <>
                              <CheckCircle2
                                aria-hidden="true"
                                className="h-4 w-4 text-emerald-400"
                              />
                              Verified FM27-Compliant
                            </>
                          ) : (
                            <>
                              <AlertTriangle
                                aria-hidden="true"
                                className="h-4 w-4 text-amber-400"
                              />
                              {verification.warnings.length} FM27 Accuracy Warning(s)
                            </>
                          )}
                        </div>
                        {verification.warnings.length > 0 && (
                          <ul className="mt-1.5 list-disc pl-4 space-y-0.5 type-meta">
                            {verification.warnings.map((w, idx) => (
                              <li key={idx}>{w}</li>
                            ))}
                          </ul>
                        )}
                        {verification.citedVerifiedRoles.length > 0 && (
                          <div className="mt-1.5 type-meta text-slate-300">
                            Verified FM27 roles detected:{' '}
                            <span className="font-mono text-emerald-300">
                              {verification.citedVerifiedRoles.join(', ')}
                            </span>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </details>
              )}
            </>
          ) : drawerTab === 'roles' ? (
            <LazyBoundary
              scopeLabel="Role Catalogue"
              mode="inline"
              fallback={<InlineLazyFallback label="Role Catalogue" />}
              onResetTab={() => setDrawerTab('mechanics')}
            >
              <KnowledgeBaseRolesTab
                players={players}
                developerDiagnosticsEnabled={developerDiagnosticsEnabled}
              />
            </LazyBoundary>
          ) : (
            <LazyBoundary
              scopeLabel="Personal Playbook"
              mode="inline"
              fallback={<InlineLazyFallback label="Personal Playbook" />}
              onResetTab={() => setDrawerTab('mechanics')}
            >
              <KnowledgeBasePlaybookTab />
            </LazyBoundary>
          )}
        </div>
      </div>
    </div>
  );
};
