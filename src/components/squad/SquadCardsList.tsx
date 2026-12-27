import React, { useCallback, useMemo } from 'react';
import { WindowVirtualizer } from 'virtua';
import { useIsMobileViewport } from '../../hooks/useIsMobileViewport';
import type { PlayerRecord } from '../../types/fm27';
import type {
  ClubGovernanceState,
  DivisionBenchmarks,
  LastMatchTacticBlueprint,
} from '../../types/fmSave';
import type { TransferActionVerdict } from '../../utils/transferAudit';
import {
  type CardIntelligenceSummary,
  computeMedianSeniorSquadWage,
  evaluateSquadPlayerCard,
} from '../../utils/cardIntelligenceEngine';
import { resolveCompleteCardColumns } from '../../utils/squadCardColumns';
import {
  EnrichedSquadRow,
  SQUAD_COLUMNS,
  SquadColumnId,
  SquadSortKey,
  SquadViewPresetId,
} from '../../utils/squadViewHelpers';
import { formatActiveSortBadge } from '../../utils/squadSortCatalog';
import { formatAge } from '../../utils/displayValue';
import { formatCompactCurrency, formatStarRating } from '../../utils/formatting';
import { renderColumnValue } from './squadBadges';
import { useCurrency } from '../../context/CurrencyContext';
import { CompareTrayToggle } from '../CompareTrayToggle';
import { MobilePlayerCard } from '../mobile/MobilePlayerCard';
import { StatusPillOverflow } from '../StatusPillOverflow';
import {
  STATUS_PILL_CAPS,
  STATUS_PRIORITY,
  getAvailabilityTone,
  getStatusTextClass,
  mapLegacyColorToSemanticTone,
  type PrioritizedStatusPill,
} from '../../design/statusTokens';

interface SquadCardsListProps {
  visibleRows: EnrichedSquadRow[];
  players: PlayerRecord[];
  onSelectPlayer?: (player: PlayerRecord) => void;
  onComparePlayer?: (player: PlayerRecord) => void;
  divisionBenchmarks: DivisionBenchmarks | null;
  lastMatchTactic: LastMatchTacticBlueprint | null;
  governance: ClubGovernanceState | null;
  transferVerdictById: Map<string, TransferActionVerdict>;
  cardMetricColumns: SquadColumnId[];
  activePresetId?: SquadViewPresetId;
  sortBy?: SquadSortKey;
  selectedIds?: ReadonlySet<string>;
  onToggleSelect?: (id: string) => void;
}

export const SquadCardsList: React.FC<SquadCardsListProps> = React.memo(
  ({
    visibleRows,
    players,
    onSelectPlayer,
    onComparePlayer,
    divisionBenchmarks,
    lastMatchTactic,
    governance,
    transferVerdictById,
    cardMetricColumns,
    activePresetId = 'overview',
    sortBy = 'position',
    selectedIds,
    onToggleSelect,
  }) => {
    const isMobileViewport = useIsMobileViewport('compact');
    const { currencySymbol } = useCurrency();
    const completeColumns = resolveCompleteCardColumns(cardMetricColumns, activePresetId);

    const cardEvalById = useMemo(() => {
      const cache = new Map<string, CardIntelligenceSummary>();
      const medianSquadWage = computeMedianSeniorSquadWage(players);
      return {
        get(player: PlayerRecord): CardIntelligenceSummary {
          const cached = cache.get(player.id);
          if (cached) return cached;
          const evaluated = evaluateSquadPlayerCard(player, players, {
            divisionBenchmarks,
            activeTactic: lastMatchTactic,
            governance,
            transferVerdict: transferVerdictById.get(player.id) ?? null,
            includePizza: false,
            medianSquadWage,
          });
          cache.set(player.id, evaluated);
          return evaluated;
        },
      };
    }, [players, divisionBenchmarks, lastMatchTactic, governance, transferVerdictById]);

    const handleSelectPlayer = useCallback(
      (player: PlayerRecord) => {
        onSelectPlayer?.(player);
      },
      [onSelectPlayer],
    );

    const handleToggleSelectPlayer = useCallback(
      (player: PlayerRecord) => {
        onToggleSelect?.(player.id);
      },
      [onToggleSelect],
    );

    const activeSortBadgeById = useMemo(() => {
      const map = new Map<string, { label: string; value: string } | null>();
      for (const row of visibleRows) {
        map.set(row.player.id, formatActiveSortBadge(row, sortBy, currencySymbol));
      }
      return map;
    }, [visibleRows, sortBy, currencySymbol]);

    if (isMobileViewport) {
      return (
        <div className="min-w-0">
          <WindowVirtualizer>
            {visibleRows.map((row) => {
              const p = row.player;
              const isSurplus =
                p.status === 'Surplus' ||
                /surplus/i.test(p.contractDetails?.promisedPlayingTime || '');
              const cardEval = cardEvalById.get(p);
              const activeSortBadge = activeSortBadgeById.get(p.id) ?? null;

              return (
                <div key={p.id} className="pb-3">
                  <MobilePlayerCard
                    player={p}
                    shirtNumber={row.shirtNumber}
                    verdictLabel={cardEval.verdictLabel}
                    verdictTone={cardEval.tone}
                    isBanned={row.isBanned}
                    activeBanMatches={row.activeBanMatches}
                    hasOtherCompBan={row.hasOtherCompBan}
                    isInjured={row.isInjured}
                    monthsLeft={p.contractExpiryMonths ?? null}
                    isSurplus={isSurplus}
                    activeSortBadge={activeSortBadge}
                    onSelect={handleSelectPlayer}
                    onCompare={onComparePlayer}
                    selected={Boolean(selectedIds?.has(p.id))}
                    onToggleSelect={onToggleSelect ? handleToggleSelectPlayer : undefined}
                  />
                </div>
              );
            })}
          </WindowVirtualizer>
        </div>
      );
    }

    return (
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {visibleRows.map((row) => {
          const p = row.player;
          const isSurplus =
            p.status === 'Surplus' || /surplus/i.test(p.contractDetails?.promisedPlayingTime || '');
          const marketValueText =
            p.marketValueCapped || p.marketValueState === 'capped'
              ? 'Not for sale'
              : formatCompactCurrency(p.marketValue, currencySymbol);
          const showAppsFooter = !completeColumns.includes('apps');
          const showGoalsFooter = !completeColumns.includes('goalsXg');
          const showValueFooter = !completeColumns.includes('value');
          const showExpiryFooter = !completeColumns.includes('expiry');
          const cardEval = cardEvalById.get(p);
          const verdictSemanticTone = mapLegacyColorToSemanticTone(cardEval.tone);
          const toneText = getStatusTextClass(verdictSemanticTone);

          const cardStatusPills: PrioritizedStatusPill[] = [];
          if (row.isBanned) {
            cardStatusPills.push({
              id: 'banned',
              label: `BANNED (${row.activeBanMatches}m)`,
              ariaLabel: `Suspended for ${row.activeBanMatches} matches`,
              title: row.activeBanTooltip || 'Suspended',
              tone: getAvailabilityTone('banned'),
              priority: STATUS_PRIORITY.availabilityCritical,
            });
          } else if (row.hasOtherCompBan) {
            cardStatusPills.push({
              id: 'cup-ban',
              label: `CUP BAN (${row.activeBanMatches}m)`,
              ariaLabel: row.activeBanTooltip || 'Other-competition ban only — eligible next match',
              title: row.activeBanTooltip || 'Other-competition ban only — eligible next match',
              tone: getAvailabilityTone('cup-ban'),
              priority: STATUS_PRIORITY.availabilityWarning,
            });
          }
          if (row.isInjured) {
            cardStatusPills.push({
              id: 'injured',
              label: 'INJURED',
              ariaLabel: 'Currently injured',
              tone: getAvailabilityTone('injured'),
              priority: STATUS_PRIORITY.availabilityCritical + 1,
            });
          }
          cardStatusPills.push({
            id: 'verdict',
            label: cardEval.verdictLabel,
            ariaLabel: cardEval.verdictLabel,
            tone: verdictSemanticTone,
            priority: STATUS_PRIORITY.verdictOrFit,
          });
          if (isSurplus) {
            cardStatusPills.push({
              id: 'surplus',
              label: 'SURPLUS',
              ariaLabel: 'Surplus to requirements',
              tone: getAvailabilityTone('surplus'),
              priority: STATUS_PRIORITY.verdictOrFit + 1,
            });
          }
          if (p.onLoan) {
            cardStatusPills.push({
              id: 'loan',
              label: 'LOAN',
              ariaLabel: 'On loan',
              tone: getAvailabilityTone('loan'),
              priority: STATUS_PRIORITY.availabilityInfo,
            });
          }
          if (p.onTrial) {
            cardStatusPills.push({
              id: 'trial',
              label: 'TRIAL',
              ariaLabel: 'On trial',
              tone: getAvailabilityTone('trial'),
              priority: STATUS_PRIORITY.availabilityInfo + 1,
            });
          }
          if (row.optYears > 0) {
            cardStatusPills.push({
              id: 'opt-years',
              label: `+${row.optYears}y Opt`,
              ariaLabel: `Club contract extension option of ${row.optYears} year${row.optYears === 1 ? '' : 's'}`,
              tone: 'info',
              priority: STATUS_PRIORITY.secondaryMeta,
            });
          }
          if (cardEval.promiseTag) {
            cardStatusPills.push({
              id: 'promise',
              label: cardEval.promiseTag,
              ariaLabel: `Active promise: ${cardEval.promiseTag}`,
              tone: 'warning',
              priority: STATUS_PRIORITY.secondaryMeta + 1,
            });
          }

          const isCardSelected = Boolean(selectedIds?.has(p.id));

          return (
            <div
              key={p.id}
              className={`rounded-xl border transition overflow-hidden ${
                isCardSelected
                  ? 'border-emerald-500/70 bg-emerald-950/20 dark:bg-emerald-950/20'
                  : 'border-slate-200 dark:border-slate-800 surface-recessed hover:border-emerald-500/50 dark:hover:bg-slate-800/70'
              }`}
            >
              <div className="flex items-start">
                {onToggleSelect && (
                  <label className="relative z-10 inline-flex items-center justify-center min-h-[44px] min-w-[44px] desktop-shell:min-h-[36px] desktop-shell:min-w-[36px] ml-1.5 mt-1.5 shrink-0 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={isCardSelected}
                      onChange={() => onToggleSelect(p.id)}
                      aria-label={`Select ${p.name}`}
                      className="h-4 w-4 rounded-md border-slate-600 surface-recessed text-emerald-500 focus:ring-2 focus:ring-emerald-500 cursor-pointer"
                    />
                  </label>
                )}
                <button
                  type="button"
                  onClick={() => onSelectPlayer?.(p)}
                  className="flex-1 min-w-0 min-h-[44px] text-left px-3 pt-3 pb-1.5 sm:px-4 sm:pt-4 sm:pb-1.5 cursor-pointer"
                >
                  {/* Top line: Shirt #, Name, Pos, Age, Stars */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex items-center gap-1.5 flex-wrap">
                      {row.shirtNumber !== null && (
                        <span className="font-mono type-meta font-bold text-slate-400">
                          #{row.shirtNumber}
                        </span>
                      )}
                      <span className="font-bold text-sm text-slate-900 dark:text-slate-100 truncate">
                        {p.name}
                      </span>
                      <span className="rounded-md bg-slate-200/80 dark:bg-slate-800 px-1.5 py-0.5 font-mono type-meta font-bold text-slate-700 dark:text-slate-200">
                        {p.position}
                      </span>
                      {p.age > 0 && (
                        <span className="type-meta font-mono text-slate-400">
                          {formatAge(p.age)}y
                        </span>
                      )}
                    </div>
                    <div className="shrink-0 font-mono text-xs font-bold text-amber-500 tabular-nums">
                      {formatStarRating(p.ability)}
                      <span className="text-slate-600 dark:text-slate-400 font-normal">
                        /{formatStarRating(p.potential)}
                      </span>
                    </div>
                  </div>

                  {(p.ipRole || p.oopRole) && (
                    <div className="mt-1 type-meta text-slate-500 dark:text-slate-400 truncate max-w-full">
                      {p.ipRole}
                      {p.oopRole ? ` / ${p.oopRole}` : ''}
                    </div>
                  )}
                </button>
              </div>

              {/* Line 2: Priority-capped status pills (max 2 visible + "+N more" overflow) */}
              <div className="px-3 pb-2 sm:px-4 sm:pb-3 space-y-1.5">
                <StatusPillOverflow
                  pills={cardStatusPills}
                  maxVisible={STATUS_PILL_CAPS.card}
                  popoverAriaLabel={`${p.name} status tags`}
                  size="xs"
                />

                {row.cleanNote && (
                  <div className="hidden sm:block type-meta text-slate-400 truncate">
                    {row.cleanNote}
                  </div>
                )}

                {/* Full rationale stays visible on sm+ desktop */}
                <div className="hidden sm:flex items-start justify-between gap-2 type-meta pt-1.5 border-t border-slate-200/70 dark:border-slate-800/70">
                  <span className="truncate text-slate-600 dark:text-slate-300 leading-snug">
                    <strong className={toneText}>{cardEval.verdictLabel}</strong>
                    <span className="text-slate-500"> · </span>
                    <span className="text-slate-500 dark:text-slate-400">
                      {cardEval.inlineRationale}
                    </span>
                  </span>
                </div>
              </div>

              <button
                type="button"
                onClick={() => onSelectPlayer?.(p)}
                className="w-full text-left px-3 pb-3 sm:px-4 sm:pb-4 cursor-pointer"
              >
                {/* Desktop 4-KPI Preset Metric Grid (sm+) */}
                <div className="hidden sm:grid sm:grid-cols-4 mt-2.5 pt-2 border-t border-slate-200/70 dark:border-slate-800/80 gap-1.5">
                  {completeColumns.map((colId) => {
                    const meta = SQUAD_COLUMNS[colId];
                    return (
                      <div
                        key={colId}
                        className="rounded-lg border border-slate-200/80 dark:border-slate-800/90 bg-white/75 dark:bg-slate-900/70 px-2 py-1.5 min-w-0"
                      >
                        <div className="type-label uppercase tracking-wider text-slate-500 dark:text-slate-400 truncate">
                          {meta.shortLabel}
                        </div>
                        <div className="mt-0.5 text-sm sm:text-base leading-tight">
                          {renderColumnValue(row, colId, currencySymbol)}
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Desktop Season & Contract Context Strip (sm+) */}
                {(showAppsFooter || showGoalsFooter || showValueFooter || showExpiryFooter) && (
                  <div className="hidden sm:flex mt-2 flex-wrap items-center gap-x-3 gap-y-1 type-meta font-mono text-slate-500 dark:text-slate-400">
                    {showAppsFooter && (
                      <span>
                        Apps{' '}
                        <strong className="text-slate-700 dark:text-slate-200">
                          {p.apps || 0}
                        </strong>{' '}
                        ({p.minutes || 0}m)
                      </span>
                    )}
                    {showGoalsFooter && (p.goals > 0 || p.assists > 0) && (
                      <span>
                        G/A{' '}
                        <strong className="text-slate-700 dark:text-slate-200">
                          {p.goals}/{p.assists}
                        </strong>
                      </span>
                    )}
                    {showValueFooter && (
                      <span>
                        Val{' '}
                        <strong className="text-slate-700 dark:text-slate-200">
                          {marketValueText}
                        </strong>
                      </span>
                    )}
                    {showExpiryFooter && row.expiryYear && (
                      <span>
                        Exp{' '}
                        <strong className="text-slate-700 dark:text-slate-200">
                          {row.expiryYear}
                        </strong>
                      </span>
                    )}
                  </div>
                )}
              </button>
              <div className="flex items-center justify-end px-3 pb-2 -mt-1">
                <CompareTrayToggle player={p} />
              </div>
            </div>
          );
        })}
      </div>
    );
  },
);
