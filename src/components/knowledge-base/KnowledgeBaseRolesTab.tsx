import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { Search, Users } from 'lucide-react';
import { FM27_ROLE_CATALOG } from '../../data/fm27KnowledgeBase';
import { nextWindowLimit, takeLeadingWindow } from '../../utils/listWindow';
import { FilterResultsStatus } from '../ui/FilterResultsStatus';
import { ToggleButton } from '../ToggleButton';
import { SectionHeading } from '../ui/SectionHeading';
import type { PlayerRecord } from '../../types/fm27';
import {
  FM27_ROLES,
  getRolePositionGroups,
  getRoleUiPositionBuckets,
  isRoleEligibleForPositionGroup,
  rankSquadForFm27Roles,
  type BatchRoleRankingEntry,
  type RankedRoleCandidate,
} from '../../utils/fm27RoleMatcher';
import { formatWeeklyWage } from '../../utils/formatting';
import { useCurrency } from '../../context/CurrencyContext';
import { VERIFICATION_TIER_META } from '../../utils/metricExplainers';
import { LabeledInput } from '../form/FormField';
import { StatusBadge } from '../ui/StatusBadge';
import {
  captureEvent,
  type KnowledgeBaseRolePositionGroupFilterValue,
} from '../../utils/telemetry';

export interface KnowledgeBaseRolesTabProps {
  players: PlayerRecord[];
  developerDiagnosticsEnabled: boolean;
}

const TIER_META = VERIFICATION_TIER_META;

const ROLE_CATALOG_PAGE_SIZE = 20;

const PHASE_FILTER_OPTIONS = [
  { id: 'ALL', label: `All (${FM27_ROLE_CATALOG.length})` },
  {
    id: 'IP',
    label: `In-Possession (${FM27_ROLE_CATALOG.filter((r) => r.phase === 'IP').length})`,
  },
  {
    id: 'OOP',
    label: `Out-of-Possession (${FM27_ROLE_CATALOG.filter((r) => r.phase === 'OOP').length})`,
  },
] as const;

const POSITION_GROUPS: string[] = [
  'All',
  ...Array.from(new Set(FM27_ROLE_CATALOG.map((r) => r.positionGroup))),
];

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

export const KnowledgeBaseRolesTab: React.FC<KnowledgeBaseRolesTabProps> = React.memo(
  ({ players, developerDiagnosticsEnabled }) => {
    const { currencySymbol } = useCurrency();
    const [roleSearch, setRoleSearch] = useState('');
    const deferredRoleSearch = useDeferredValue(roleSearch);
    const [phaseFilter, setPhaseFilter] = useState<'ALL' | 'IP' | 'OOP'>('ALL');
    const [posGroupFilter, setPosGroupFilter] = useState<string>('All');
    const [visibleLimit, setVisibleLimit] = useState<number>(ROLE_CATALOG_PAGE_SIZE);

    useEffect(() => {
      setVisibleLimit(ROLE_CATALOG_PAGE_SIZE);
    }, [deferredRoleSearch, phaseFilter, posGroupFilter]);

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

    const visibleRoles = useMemo(
      () => takeLeadingWindow(filteredRoles, visibleLimit),
      [filteredRoles, visibleLimit],
    );

    const pendingFilterTelemetryRef = useRef<{
      control: 'phase' | 'position_group';
      phase: 'ALL' | 'IP' | 'OOP';
      positionGroup: string;
      expectedSearch: string;
    } | null>(null);

    useEffect(() => {
      const pending = pendingFilterTelemetryRef.current;
      if (!pending) return;
      if (
        pending.phase === phaseFilter &&
        pending.positionGroup === posGroupFilter &&
        pending.expectedSearch === deferredRoleSearch
      ) {
        pendingFilterTelemetryRef.current = null;
        captureEvent('knowledge_base_filtered', {
          tab: 'roles',
          control: pending.control,
          phase: pending.phase,
          position_group: pending.positionGroup as KnowledgeBaseRolePositionGroupFilterValue,
          has_search: Boolean(deferredRoleSearch.trim()),
          result_count: filteredRoles.length,
        });
      }
    }, [phaseFilter, posGroupFilter, deferredRoleSearch, filteredRoles]);

    const handleSelectPhase = (nextPhase: 'ALL' | 'IP' | 'OOP') => {
      if (nextPhase === phaseFilter) return;
      pendingFilterTelemetryRef.current = {
        control: 'phase',
        phase: nextPhase,
        positionGroup: posGroupFilter,
        expectedSearch: roleSearch,
      };
      setPhaseFilter(nextPhase);
    };

    const handleSelectPosGroup = (nextPosGroup: string) => {
      if (nextPosGroup === posGroupFilter) return;
      pendingFilterTelemetryRef.current = {
        control: 'position_group',
        phase: phaseFilter,
        positionGroup: nextPosGroup,
        expectedSearch: roleSearch,
      };
      setPosGroupFilter(nextPosGroup);
    };

    const rolesStatusMessage =
      filteredRoles.length === 0
        ? 'No FM27 roles match the current filters.'
        : `${filteredRoles.length} ${filteredRoles.length === 1 ? 'role' : 'roles'} shown.`;

    const rolesStatusKey = `${filteredRoles.length}|${phaseFilter}|${posGroupFilter}|${deferredRoleSearch.trim()}`;

    const topMatchesByRoleId = useMemo<ReadonlyMap<string, RankedRoleCandidate[]>>(() => {
      const permanentPlayers = players.filter((p) => !p.onTrial);
      if (permanentPlayers.length === 0) return EMPTY_ROLE_MATCHES;
      return rankSquadForFm27Roles(permanentPlayers, CATALOG_ROLE_ENTRIES, 3);
    }, [players]);

    return (
      <div className="space-y-4">
        {/* Role Encyclopedia Filters */}
        <div className="space-y-3">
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
              className="min-h-[44px] desktop-shell:min-h-[38px] w-full rounded-xl border border-slate-700 bg-slate-900/95 py-2 pl-9 pr-3 text-xs text-slate-100 placeholder:text-slate-400 focus-visible:border-emerald-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/60"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div
              role="group"
              aria-label="Filter roles by phase"
              className="flex flex-wrap items-center gap-1.5"
            >
              {PHASE_FILTER_OPTIONS.map((ph) => (
                <ToggleButton
                  key={ph.id}
                  pressed={phaseFilter === ph.id}
                  onClick={() => handleSelectPhase(ph.id)}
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

          <div
            role="group"
            aria-label="Filter roles by position group"
            className="flex flex-wrap gap-1.5"
          >
            {POSITION_GROUPS.map((grp) => (
              <ToggleButton
                key={grp}
                pressed={posGroupFilter === grp}
                onClick={() => handleSelectPosGroup(grp)}
                className={`target-min inline-flex items-center justify-center rounded-md px-2 py-0.5 type-meta font-mono font-semibold border transition cursor-pointer ${
                  posGroupFilter === grp
                    ? 'bg-slate-100 text-slate-900 border-white'
                    : 'bg-slate-900/95 text-slate-400 border-slate-800 hover:text-slate-200'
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
          {visibleRoles.map((role) => {
            const tierInfo = TIER_META[role.verificationTier];
            const topMatches = topMatchesByRoleId.get(role.id) ?? EMPTY_CANDIDATES;
            return (
              <div
                key={role.id}
                data-testid="kb-role-card"
                className="rounded-xl border surface-recessed p-4 space-y-3"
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
                    <StatusBadge tone={tierInfo.tone} size="sm" className="type-meta font-semibold">
                      {tierInfo.label}
                    </StatusBadge>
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
          {filteredRoles.length > visibleRoles.length &&
            (() => {
              const remaining = filteredRoles.length - visibleRoles.length;
              const nextStep = Math.min(ROLE_CATALOG_PAGE_SIZE, remaining);
              return (
                <div
                  data-testid="kb-roles-pagination"
                  className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800"
                >
                  <span className="type-meta text-slate-400">
                    Showing {visibleRoles.length} of {filteredRoles.length} roles
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setVisibleLimit((prev) =>
                          nextWindowLimit(prev, ROLE_CATALOG_PAGE_SIZE, filteredRoles.length),
                        )
                      }
                      className="min-h-[44px] desktop-shell:min-h-[32px] px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-800 text-slate-200 hover:bg-slate-700 cursor-pointer transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                    >
                      Show {nextStep} More
                    </button>
                    {remaining > ROLE_CATALOG_PAGE_SIZE && (
                      <button
                        type="button"
                        onClick={() => setVisibleLimit(filteredRoles.length)}
                        className="min-h-[44px] desktop-shell:min-h-[32px] px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-500/35 hover:bg-emerald-500/25 cursor-pointer transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                      >
                        Show All ({filteredRoles.length})
                      </button>
                    )}
                  </div>
                </div>
              );
            })()}
        </div>
      </div>
    );
  },
);
KnowledgeBaseRolesTab.displayName = 'KnowledgeBaseRolesTab';
