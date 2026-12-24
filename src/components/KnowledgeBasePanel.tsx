import React, { useDeferredValue, useEffect, useId, useMemo, useRef, useState } from 'react';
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
  Users,
  X,
} from 'lucide-react';
import {
  FM27_KNOWLEDGE_BASE,
  FM27_ROLE_CATALOG,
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
import { ToggleButton } from './ToggleButton';
import { VERIFIED_FM27_PATCH } from '../data/fm27PatchVersion';
import { SectionHeading } from './ui/SectionHeading';
import { PlayerRecord } from '../types/fm27';
import {
  isBuildAtOrAfter,
  resolveSaveCompatibility,
  type SaveCompatibilityMetaInput,
  type SaveCompatibilityResolution,
} from '../utils/fm27SaveCompatibility';
import {
  FM27_ROLES,
  getRolePositionGroups,
  getRoleUiPositionBuckets,
  isRoleEligibleForPositionGroup,
  rankSquadForFm27Roles,
  type BatchRoleRankingEntry,
  type RankedRoleCandidate,
} from '../utils/fm27RoleMatcher';
import { formatWeeklyWage } from '../utils/formatting';
import { useCurrency } from '../context/CurrencyContext';
import { useModalDialog } from '../hooks/useModalDialog';
import { trapTabKey } from '../utils/focusTrap';
import {
  ANALYST_LEVEL_OPTIONS,
  METRIC_EXPLAINER_ORDER,
  METRIC_EXPLAINERS,
  shouldAutoOpenRatingsGuide,
  VERIFICATION_TIER_META,
} from '../utils/metricExplainers';
import { PLAYBOOK_V2_REFERENCE_RULES } from '../data/matchAndTacticsData';
import { PersonalPlaybookManager } from './playbook/PersonalPlaybookManager';
import { LabeledInput, LabeledTextarea } from './form/FormField';
import { IconButton } from './IconButton';
import { StatusBadge } from './ui/StatusBadge';
import type { SemanticTone } from '../design/statusTokens';
import { useRovingTablist } from '../hooks/useRovingTablist';

interface KnowledgeBasePanelProps {
  isOpen: boolean;
  onClose: () => void;
  players?: PlayerRecord[];
  initialQuery?: string;
  saveCompatibility?: SaveCompatibilityResolution | null;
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

const POSITION_GROUPS: string[] = [
  'All',
  ...Array.from(new Set(FM27_ROLE_CATALOG.map((r) => r.positionGroup))),
];

const EMPTY_PLAYERS: PlayerRecord[] = [];
const EMPTY_ROLE_MATCHES: ReadonlyMap<string, RankedRoleCandidate[]> = new Map();
const EMPTY_CANDIDATES: readonly RankedRoleCandidate[] = [];

const CATALOG_ROLE_ENTRIES: readonly BatchRoleRankingEntry[] = FM27_ROLE_CATALOG.map(
  (entry, idx) => ({
    id: entry.id,
    role:
      FM27_ROLES.find(
        (r) =>
          r.name === entry.name &&
          r.phase === entry.rawPhase &&
          r.positionGroup === entry.positionGroup,
      ) ?? FM27_ROLES[idx],
  }),
);

export const KnowledgeBasePanel: React.FC<KnowledgeBasePanelProps> = ({
  isOpen,
  onClose,
  players = EMPTY_PLAYERS,
  initialQuery = '',
  saveCompatibility = null,
  saveMeta = null,
  developerDiagnosticsEnabled = false,
}) => {
  const { currencySymbol } = useCurrency();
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

  const activeCompatibility = useMemo<SaveCompatibilityResolution | null>(() => {
    if (saveCompatibility) return saveCompatibility;
    if (saveMeta) return resolveSaveCompatibility(saveMeta);
    return null;
  }, [saveCompatibility, saveMeta]);

  useEffect(() => {
    if (isOpen) {
      if (initialQuery === '__playbook__') {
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

  // Dual-Phase Role Encyclopedia filters
  const [roleSearch, setRoleSearch] = useState('');
  const deferredRoleSearch = useDeferredValue(roleSearch);
  const [phaseFilter, setPhaseFilter] = useState<'ALL' | 'IP' | 'OOP'>('ALL');
  const [posGroupFilter, setPosGroupFilter] = useState<string>('All');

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

  const handleJumpToReplacement = (replacement: Fm27KnowledgeEntry) => {
    setQuery('');
    setSelectedCategory('All');
    setSelectedTier('All');
    setSelectedStatus('active');
    setShowFilters(false);
    setHighlightedEntryId(replacement.id);
  };

  const handleResetFilters = () => {
    setQuery('');
    setSelectedCategory('All');
    setSelectedTier('All');
    setSelectedStatus('active');
    setShowFilters(false);
    setHighlightedEntryId(null);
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
        onRemove: () => setSelectedCategory('All'),
      });
    }
    if (effectiveTier !== 'All') {
      const tierLabel = TIER_META[effectiveTier].shortLabel;
      pills.push({
        id: 'tier',
        label: tierLabel,
        removeLabel: `Remove verification tier filter: ${tierLabel}`,
        onRemove: () => setSelectedTier('All'),
      });
    }
    if (effectiveStatus !== 'active') {
      const statusLabel =
        STATUS_FILTERS.find((opt) => opt.id === effectiveStatus)?.label ?? effectiveStatus;
      pills.push({
        id: 'status',
        label: `Status: ${statusLabel}`,
        removeLabel: `Remove lifecycle status filter: ${statusLabel}`,
        onRemove: () => setSelectedStatus('active'),
      });
    }
    return pills;
  }, [selectedCategory, effectiveTier, effectiveStatus]);

  const filteredRoles = useMemo(() => {
    const q = deferredRoleSearch.trim().toLowerCase();
    return FM27_ROLE_CATALOG.filter((role) => {
      if (phaseFilter !== 'ALL' && role.phase !== phaseFilter) return false;
      if (posGroupFilter !== 'All' && !isRoleEligibleForPositionGroup(role, posGroupFilter)) {
        return false;
      }
      if (!q) return true;
      return (
        role.name.toLowerCase().includes(q) ||
        role.positionGroup.toLowerCase().includes(q) ||
        getRolePositionGroups(role).some((group) => group.toLowerCase().includes(q)) ||
        getRoleUiPositionBuckets(role).some((bucket) => bucket.toLowerCase().includes(q)) ||
        role.primaryAttributes.some((a) => a.toLowerCase().includes(q)) ||
        role.secondaryAttributes.some((a) => a.toLowerCase().includes(q))
      );
    });
  }, [deferredRoleSearch, phaseFilter, posGroupFilter]);

  const rolesStatusMessage =
    filteredRoles.length === 0
      ? 'No FM27 roles match the current filters.'
      : `${filteredRoles.length} ${filteredRoles.length === 1 ? 'role' : 'roles'} shown.`;

  const rolesStatusKey = `${filteredRoles.length}|${phaseFilter}|${posGroupFilter}|${deferredRoleSearch.trim()}`;

  const topMatchesByRoleId = useMemo<ReadonlyMap<string, RankedRoleCandidate[]>>(() => {
    if (!isOpen || drawerTab !== 'roles') return EMPTY_ROLE_MATCHES;
    const permanentPlayers = players.filter((p) => !p.onTrial);
    if (permanentPlayers.length === 0) return EMPTY_ROLE_MATCHES;
    return rankSquadForFm27Roles(permanentPlayers, CATALOG_ROLE_ENTRIES, 3);
  }, [isOpen, drawerTab, players]);

  const verification = useMemo(() => {
    if (!verifyInput.trim()) return null;
    return verifyFm27Accuracy(verifyInput);
  }, [verifyInput]);

  const drawerTablist = useRovingTablist<DrawerTab>({
    items: DRAWER_TAB_ORDER,
    activeId: drawerTab,
    onChange: setDrawerTab,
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
              <div className="space-y-2.5">
                <div className="flex items-center gap-2">
                  <div className="relative flex-1 min-w-0">
                    <Search
                      aria-hidden="true"
                      className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500"
                    />
                    <LabeledInput
                      label="Search FM27 mechanics"
                      srOnlyLabel
                      type="text"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      placeholder="Search FM27 mechanics (e.g. Tracking Winger, Patch 27.2.1, corners, SCR, fatigue)…"
                      className="min-h-[44px] desktop-shell:min-h-[38px] w-full rounded-xl border border-slate-700 bg-slate-950 py-2 pl-9 pr-3 text-xs text-slate-100 placeholder:text-slate-400 focus-visible:border-emerald-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/60"
                    />
                  </div>
                  <button
                    type="button"
                    aria-expanded={showFilters}
                    aria-controls={filtersPanelId}
                    aria-label={
                      activeFilterCount > 0 ? `Filters (${activeFilterCount} active)` : 'Filters'
                    }
                    onClick={() => setShowFilters((prev) => !prev)}
                    className={`min-h-[44px] min-w-[44px] desktop-shell:min-h-[38px] shrink-0 inline-flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 ${
                      showFilters || activeFilterCount > 0
                        ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                        : 'border-slate-700 bg-slate-950 text-slate-200 hover:bg-slate-800'
                    }`}
                  >
                    <Filter aria-hidden="true" className="h-4 w-4 shrink-0" />
                    <span>Filters</span>
                    {activeFilterCount > 0 && (
                      <span
                        aria-hidden="true"
                        className="inline-flex h-5 min-w-5 items-center justify-center rounded-md border border-emerald-500/40 bg-emerald-500/20 px-1.5 type-meta font-semibold text-emerald-300"
                      >
                        {activeFilterCount}
                      </span>
                    )}
                  </button>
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
                        type="button"
                        onClick={pill.onRemove}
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
                      ? 'space-y-3 rounded-xl border border-slate-800 bg-slate-950 p-3'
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
                          onClick={() => setSelectedCategory(cat)}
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
                              onClick={() => setSelectedTier(tier)}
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
                              onClick={() => setSelectedStatus(opt.id)}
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
                <summary className="flex min-h-[44px] desktop-shell:min-h-[34px] list-none cursor-pointer items-center justify-between gap-2 px-4 py-2 text-xs font-bold text-emerald-300 [&::-webkit-details-marker]:hidden">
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
                            <div className="text-xs font-bold text-white">{item.title}</div>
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
                  <div className="rounded-xl border surface-recessed p-5 text-center space-y-2.5">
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
                        className={`rounded-xl border surface-recessed p-4 space-y-2.5 transition ${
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
                              {entry.lastVerifiedBuild} · Verified {entry.verifiedDate}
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
                    className="flex min-h-[44px] list-none cursor-pointer items-center justify-between gap-2 px-4 py-3 text-xs font-bold text-sky-300 [&::-webkit-details-marker]:hidden"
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
                  <div className="px-4 pb-4 pt-2 space-y-2.5 border-t border-sky-500/20">
                    <LabeledTextarea
                      label="FM27 Accuracy Checker (Verify any tactic or AI reply)"
                      labelledById={accuracyCheckerHeadingId}
                      rows={2}
                      value={verifyInput}
                      onChange={(e) => setVerifyInput(e.target.value)}
                      placeholder="Paste any tactical advice or AI answer to check for retired FM24 roles, legacy duties, or raw CA/PA leaks…"
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 p-2 text-xs text-slate-200 placeholder:text-slate-400 focus-visible:border-sky-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/60"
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
            <div className="space-y-4">
              {/* Role Encyclopedia Filters */}
              <div className="space-y-2.5">
                <div className="relative">
                  <Search
                    aria-hidden="true"
                    className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500"
                  />
                  <LabeledInput
                    label="Search FM27 IP/OOP roles or key attributes"
                    srOnlyLabel
                    type="text"
                    value={roleSearch}
                    onChange={(e) => setRoleSearch(e.target.value)}
                    placeholder={`Search ${FM27_ROLE_CATALOG.length} FM27 IP/OOP roles or key attributes (e.g. Tracking Winger, Pressing, Pace)…`}
                    className="min-h-[44px] desktop-shell:min-h-[38px] w-full rounded-xl border border-slate-700 bg-slate-950 py-2 pl-9 pr-3 text-xs text-slate-100 placeholder:text-slate-400 focus-visible:border-emerald-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/60"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {(
                      [
                        { id: 'ALL', label: `All (${FM27_ROLE_CATALOG.length})` },
                        {
                          id: 'IP',
                          label: `In-Possession (${FM27_ROLE_CATALOG.filter((r) => r.phase === 'IP').length})`,
                        },
                        {
                          id: 'OOP',
                          label: `Out-of-Possession (${FM27_ROLE_CATALOG.filter((r) => r.phase === 'OOP').length})`,
                        },
                      ] as const
                    ).map((ph) => (
                      <ToggleButton
                        key={ph.id}
                        pressed={phaseFilter === ph.id}
                        onClick={() => setPhaseFilter(ph.id)}
                        className={`target-min inline-flex items-center justify-center rounded-lg px-3 py-1 type-meta font-semibold border transition cursor-pointer ${
                          phaseFilter === ph.id
                            ? ph.id === 'OOP'
                              ? 'bg-sky-500/20 text-sky-300 border-sky-500/40'
                              : 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                            : 'bg-slate-800/70 text-slate-400 border-slate-700/60 hover:text-slate-200'
                        }`}
                      >
                        {ph.label}
                      </ToggleButton>
                    ))}
                  </div>
                  <span className="type-meta text-slate-400 font-mono">
                    {filteredRoles.length} roles shown
                  </span>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {POSITION_GROUPS.map((grp) => (
                    <ToggleButton
                      key={grp}
                      pressed={posGroupFilter === grp}
                      onClick={() => setPosGroupFilter(grp)}
                      className={`target-min inline-flex items-center justify-center rounded-md px-2 py-0.5 type-meta font-mono font-semibold border transition cursor-pointer ${
                        posGroupFilter === grp
                          ? 'bg-slate-100 text-slate-900 border-white'
                          : 'bg-slate-950 text-slate-400 border-slate-800 hover:text-slate-200'
                      }`}
                    >
                      {grp}
                    </ToggleButton>
                  ))}
                </div>
              </div>

              {/* Role Cards with Live Squad Fit */}
              <div className="space-y-3">
                <FilterResultsStatus
                  message={rolesStatusMessage}
                  changeKey={rolesStatusKey}
                  testId="kb-roles-filter-status"
                />
                {filteredRoles.map((role) => {
                  const tierInfo = TIER_META[role.verificationTier];
                  const topMatches = topMatchesByRoleId.get(role.id) ?? EMPTY_CANDIDATES;
                  return (
                    <div
                      key={role.id}
                      className="rounded-xl border surface-recessed p-4 space-y-2.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <SectionHeading level={3} scale="card" className="text-white">
                            {role.name}
                          </SectionHeading>
                          <span className="rounded-md bg-slate-800 px-1.5 py-0.5 type-meta font-mono text-slate-300">
                            {role.positionGroup}
                          </span>
                        </div>
                        <StatusBadge
                          tone={role.phase === 'IP' ? 'positive' : 'info'}
                          size="sm"
                          wrap
                          className="max-w-full uppercase tracking-wider font-bold"
                        >
                          {role.phase === 'IP' ? 'In Possession (IP)' : 'Out of Possession (OOP)'}
                        </StatusBadge>
                      </div>

                      {developerDiagnosticsEnabled && (
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span
                            className={`rounded-md border px-2 py-0.5 type-meta font-semibold ${tierInfo.badgeClass}`}
                          >
                            {tierInfo.label}
                          </span>
                          <span className="type-meta font-mono text-slate-400">
                            Verified v{role.lastVerifiedBuild} · {role.patchVerified}
                          </span>
                        </div>
                      )}

                      <div className="space-y-1 type-meta">
                        <div className="flex flex-wrap gap-1 items-center">
                          <span className="text-slate-400 font-semibold mr-1">Primary:</span>
                          {role.primaryAttributes.map((attr) => (
                            <StatusBadge key={`p-${attr}`} tone="positive" size="xs">
                              {attr}
                            </StatusBadge>
                          ))}
                        </div>
                        {role.secondaryAttributes.length > 0 && (
                          <div className="flex flex-wrap gap-1 items-center">
                            <span className="text-slate-400 font-semibold mr-1">Secondary:</span>
                            {role.secondaryAttributes.map((attr) => (
                              <span
                                key={`s-${attr}`}
                                className="rounded-md bg-slate-800 border border-slate-700 px-1.5 py-0.5 text-slate-300"
                              >
                                {attr}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>

                      {topMatches.length > 0 ? (
                        <div className="pt-2 border-t border-slate-800/80 space-y-1.5">
                          <div className="flex items-center gap-1.5 type-label font-bold uppercase tracking-wider text-slate-400">
                            <Users className="h-3 w-3 text-emerald-400" />
                            Best-Suited Players in Your Squad
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5">
                            {topMatches.map((m) => (
                              <div
                                key={m.player.id}
                                className="rounded-lg border surface-elevated px-3 py-1.5 type-meta"
                              >
                                <div className="flex items-center justify-between gap-1">
                                  <span className="font-semibold text-slate-100 truncate">
                                    {m.player.name}
                                  </span>
                                  <span className="font-mono font-bold text-emerald-400 shrink-0">
                                    {m.fitPct}%
                                  </span>
                                </div>
                                <div className="type-meta font-mono text-slate-400">
                                  {m.player.position} · {m.player.ability.toFixed(1)}★ ·{' '}
                                  {formatWeeklyWage(m.player.wagePw, currencySymbol)}
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      ) : players.length > 0 ? (
                        <div className="pt-1.5 border-t border-slate-800/80 type-meta text-slate-500 italic">
                          No natural/accomplished fits (&ge;15/20) in your active {players.length}
                          -player squad for {role.name}.
                        </div>
                      ) : (
                        <div className="pt-1.5 border-t border-slate-800/80 type-meta text-slate-500 italic">
                          Load a .fm save to rank your squad&apos;s best fits for {role.name}.
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="space-y-3" data-default-rules={PLAYBOOK_V2_REFERENCE_RULES.length}>
              <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-4 space-y-1">
                <div className="flex items-center gap-2 text-xs font-bold text-amber-200">
                  <BookOpen aria-hidden="true" className="h-4 w-4 text-amber-300" />
                  Personal Playbook — Manager Rules &amp; Preferences
                </div>
                <p className="text-xs text-amber-100 leading-relaxed">
                  Rules here reflect personal tactical preferences and custom club templates rather
                  than developer-verified FM27 mechanics. The AI Analyst receives these separately
                  in its Personal Playbook block.
                </p>
              </div>
              <PersonalPlaybookManager />
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
