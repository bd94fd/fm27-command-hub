/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Universal 3-line MobilePlayerCard (R136 Manager's Desk design system).
 * Line 1: #shirt + Name + POS + Age (left) | Ability★/Potential★ (right)
 * Line 2: 1 context verdict badge + IP/OOP role (left) | max-3 signal rail (right)
 * Line 3: Wage + compact metrics + optional active sort pill (left) | 1-tap VS button (right)
 */

import React, { useMemo } from 'react';
import { ArrowLeftRight, Search } from 'lucide-react';
import type { PlayerRecord } from '../../types/fm27';
import { formatAge, formatWeeklyWage } from '../../utils/squadViewHelpers';
import { formatStarRating } from '../../utils/formatting';
import { buildPlayerCardSignals } from '../../utils/mobilePlayerCardSignals';
import {
  STATUS_PILL_CAPS,
  STATUS_PRIORITY,
  getStatusBadgeClass,
  mapLegacyColorToSemanticTone,
  type PrioritizedStatusPill,
} from '../../design/statusTokens';
import { StatusPillOverflow } from '../StatusPillOverflow';
import { useCurrency } from '../../context/CurrencyContext';

export interface MobilePlayerCardProps {
  player: PlayerRecord;
  shirtNumber?: number | null;
  verdictLabel: string;
  verdictTone: 'emerald' | 'sky' | 'amber' | 'rose' | 'slate';
  isBanned?: boolean;
  activeBanMatches?: number;
  hasOtherCompBan?: boolean;
  isInjured?: boolean;
  monthsLeft?: number | null;
  isSurplus?: boolean;
  activeSortBadge?: { label: string; value: string } | null;
  metricSummary?: React.ReactNode;
  onSelect: (player: PlayerRecord) => void;
  onCompare?: (player: PlayerRecord) => void;
  onFindSimilar?: (player: PlayerRecord) => void;
  selected?: boolean;
  onToggleSelect?: (player: PlayerRecord) => void;
}

export function areMobilePlayerCardPropsEqual(
  prev: Readonly<MobilePlayerCardProps>,
  next: Readonly<MobilePlayerCardProps>,
): boolean {
  const prevBadge = prev.activeSortBadge ?? null;
  const nextBadge = next.activeSortBadge ?? null;
  const sameBadge =
    prevBadge === nextBadge ||
    (prevBadge !== null &&
      nextBadge !== null &&
      prevBadge.label === nextBadge.label &&
      prevBadge.value === nextBadge.value);

  return (
    prev.player === next.player &&
    prev.shirtNumber === next.shirtNumber &&
    prev.verdictLabel === next.verdictLabel &&
    prev.verdictTone === next.verdictTone &&
    prev.isBanned === next.isBanned &&
    prev.activeBanMatches === next.activeBanMatches &&
    prev.hasOtherCompBan === next.hasOtherCompBan &&
    prev.isInjured === next.isInjured &&
    prev.monthsLeft === next.monthsLeft &&
    prev.isSurplus === next.isSurplus &&
    sameBadge &&
    prev.metricSummary === next.metricSummary &&
    prev.onSelect === next.onSelect &&
    prev.onCompare === next.onCompare &&
    prev.onFindSimilar === next.onFindSimilar &&
    prev.selected === next.selected &&
    prev.onToggleSelect === next.onToggleSelect
  );
}

const getSignalPriority = (id: string): number => {
  if (id === 'banned' || id === 'injured') return STATUS_PRIORITY.availabilityCritical;
  if (id === 'cup-ban') return STATUS_PRIORITY.availabilityWarning;
  if (id === 'contract-critical') return STATUS_PRIORITY.contractCritical;
  if (id === 'contract-warning') return STATUS_PRIORITY.contractWarning;
  if (id === 'surplus') return STATUS_PRIORITY.verdictOrFit;
  if (id === 'loan' || id === 'trial') return STATUS_PRIORITY.availabilityInfo;
  return STATUS_PRIORITY.secondaryMeta;
};

const MobilePlayerCardBase: React.FC<MobilePlayerCardProps> = ({
  player: p,
  shirtNumber = null,
  verdictLabel,
  verdictTone,
  isBanned = false,
  activeBanMatches = 0,
  hasOtherCompBan = false,
  isInjured = false,
  monthsLeft = null,
  isSurplus = false,
  activeSortBadge = null,
  metricSummary,
  onSelect,
  onCompare,
  onFindSimilar,
  selected = false,
  onToggleSelect,
}) => {
  const { currencySymbol } = useCurrency();
  const signals = useMemo(
    () =>
      buildPlayerCardSignals(
        {
          player: p,
          isBanned,
          activeBanMatches,
          hasOtherCompBan,
          isInjured,
          monthsLeft,
          isSurplus,
        },
        { maxSignals: Number.POSITIVE_INFINITY },
      ),
    [p, isBanned, activeBanMatches, hasOtherCompBan, isInjured, monthsLeft, isSurplus],
  );

  const statusPills = useMemo<PrioritizedStatusPill[]>(
    () => [
      ...signals.map((sig) => ({
        id: sig.id,
        label: sig.shortLabel,
        ariaLabel: sig.ariaLabel,
        tone: mapLegacyColorToSemanticTone(sig.tone),
        priority: getSignalPriority(sig.id),
      })),
      {
        id: 'verdict',
        label: verdictLabel,
        ariaLabel: verdictLabel,
        tone: mapLegacyColorToSemanticTone(verdictTone),
        priority: STATUS_PRIORITY.verdictOrFit,
      },
    ],
    [signals, verdictLabel, verdictTone],
  );

  const numericApps = parseInt(String(p.apps || '0'), 10) || 0;
  const seasonSummary =
    numericApps > 0
      ? `${p.apps} app${numericApps === 1 ? '' : 's'}${
          p.goals > 0 || p.assists > 0 ? ` · ${p.goals}G ${p.assists}A` : ''
        }`
      : '0 apps';

  return (
    <div
      className={`rounded-xl border transition overflow-hidden ${
        selected
          ? 'border-emerald-500/70 bg-emerald-950/20 dark:bg-emerald-950/20'
          : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-emerald-500/45'
      }`}
    >
      <div className="p-3 space-y-1.5">
        {/* Line 1: Optional 44x44px sibling checkbox + Identity (left) + Stars (right) */}
        <div className="flex items-start gap-1">
          {onToggleSelect && (
            <label className="relative z-10 inline-flex items-center justify-center min-h-[44px] min-w-[44px] -ml-1.5 -mt-1.5 shrink-0 cursor-pointer">
              <input
                type="checkbox"
                checked={selected}
                onChange={() => onToggleSelect(p)}
                aria-label={`Select ${p.name}`}
                className="h-4 w-4 rounded-md border-slate-600 bg-slate-950 text-emerald-500 focus:ring-2 focus:ring-emerald-500 cursor-pointer"
              />
            </label>
          )}
          <button
            type="button"
            onClick={() => onSelect(p)}
            className="flex-1 min-w-0 min-h-[44px] text-left cursor-pointer space-y-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 rounded-lg"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0 flex items-center gap-1.5 flex-wrap">
                {shirtNumber !== null && (
                  <span className="font-mono type-meta font-bold text-slate-500 dark:text-slate-400">
                    #{shirtNumber}
                  </span>
                )}
                <span className="font-bold text-sm text-slate-900 dark:text-white truncate">
                  {p.name}
                </span>
                {p.isCaptain && (
                  <span
                    className="rounded-md bg-amber-500/15 border border-amber-500/40 px-1 py-0.5 type-label text-amber-700 dark:text-amber-300 shrink-0"
                    title="Club Captain"
                  >
                    C
                  </span>
                )}
                {p.isViceCaptain && !p.isCaptain && (
                  <span
                    className="rounded-md bg-sky-500/15 border border-sky-500/40 px-1 py-0.5 type-label text-sky-700 dark:text-sky-300 shrink-0"
                    title="Vice-Captain"
                  >
                    VC
                  </span>
                )}
                <span className="rounded-md bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 font-mono type-meta font-bold text-slate-700 dark:text-slate-200">
                  {p.position}
                </span>
                {p.age > 0 && (
                  <span className="type-meta font-mono text-slate-500 dark:text-slate-400">
                    {formatAge(p.age)}y
                  </span>
                )}
              </div>
              <div className="shrink-0 font-mono text-xs font-bold text-amber-600 dark:text-amber-400 tabular-nums">
                {formatStarRating(p.ability)}
                <span className="text-slate-600 dark:text-slate-400 font-normal">
                  /{formatStarRating(p.potential)}
                </span>
              </div>
            </div>

            {/* Line 2: IP/OOP role (inside tap button) */}
            {(p.ipRole || p.oopRole) && (
              <div className="type-meta text-slate-500 dark:text-slate-400 truncate">
                {p.ipRole}
                {p.oopRole ? ` / ${p.oopRole}` : ''}
              </div>
            )}
          </button>
        </div>

        {/* Priority-capped status pills (max 2 visible + "+N more" overflow popover) */}
        <div className="flex flex-wrap items-center justify-between gap-1.5 type-meta">
          <StatusPillOverflow
            pills={statusPills}
            maxVisible={STATUS_PILL_CAPS.card}
            popoverAriaLabel={`${p.name} status tags`}
            size="xs"
          />
        </div>

        {/* Line 3: Compact metrics (left) + 1-tap VS trigger (right) */}
        <div className="pt-1.5 border-t border-slate-200/70 dark:border-slate-800/70 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => onSelect(p)}
            className="flex-1 min-w-0 min-h-[44px] text-left flex flex-wrap items-center gap-x-2 gap-y-1 type-meta cursor-pointer"
          >
            {activeSortBadge && (
              <span
                className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 whitespace-nowrap ${getStatusBadgeClass(
                  'neutral',
                )}`}
              >
                <span className="type-label text-slate-500 dark:text-slate-400">
                  {activeSortBadge.label}
                </span>
                <span className="text-xs font-mono font-bold tabular-nums text-slate-800 dark:text-slate-100">
                  {activeSortBadge.value}
                </span>
              </span>
            )}
            {metricSummary ?? (
              <span className="font-mono type-meta text-slate-600 dark:text-slate-300 tabular-nums truncate">
                {formatWeeklyWage(p.wagePw, currencySymbol)} · {seasonSummary}
              </span>
            )}
          </button>

          {onFindSimilar && (
            <button
              type="button"
              onClick={() => onFindSimilar(p)}
              aria-label={`Find similar replacements for ${p.name}`}
              title={`Find similar replacements for ${p.name}`}
              className="shrink-0 inline-flex items-center justify-center gap-1 min-h-[44px] desktop-shell:min-h-[32px] px-3 desktop-shell:px-2 rounded-lg border border-emerald-500/45 bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-700 dark:text-emerald-300 type-meta font-semibold cursor-pointer transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
            >
              <Search aria-hidden="true" className="w-3 h-3 shrink-0" />
              <span>Find Similar</span>
            </button>
          )}

          {onCompare && (
            <button
              type="button"
              onClick={() => onCompare(p)}
              aria-label={`VS — Compare ${p.name}`}
              title={`Compare ${p.name} head-to-head`}
              className="shrink-0 inline-flex items-center justify-center gap-1 min-h-[44px] min-w-[44px] px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800/70 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 type-meta font-bold cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
            >
              <ArrowLeftRight aria-hidden="true" className="w-3 h-3 shrink-0" />
              <span>VS</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

export const MobilePlayerCard = React.memo(MobilePlayerCardBase, areMobilePlayerCardPropsEqual);
MobilePlayerCard.displayName = 'MobilePlayerCard';
