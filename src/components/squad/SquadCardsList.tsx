import React from 'react';
import type { PlayerRecord } from '../../types/fm27';
import type {
  ClubGovernanceState,
  DivisionBenchmarks,
  LastMatchTacticBlueprint,
} from '../../types/fmSave';
import type { TransferActionVerdict } from '../../utils/transferAudit';
import { evaluateSquadPlayerCard } from '../../utils/cardIntelligenceEngine';
import { resolveCompleteCardColumns } from '../../utils/mobilePitchLayout';
import {
  EnrichedSquadRow,
  formatAge,
  formatCompactCurrency,
  SQUAD_COLUMNS,
  SquadColumnId,
  SquadSortKey,
  SquadViewPresetId,
} from '../../utils/squadViewHelpers';
import { formatActiveSortBadge } from '../../utils/squadSortCatalog';
import { renderColumnValue } from './squadBadges';
import { CompareTrayToggle } from '../CompareTrayToggle';
import { MobilePlayerCard } from '../mobile/MobilePlayerCard';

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
}

export const SquadCardsList: React.FC<SquadCardsListProps> = ({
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
}) => {
  const completeColumns = resolveCompleteCardColumns(
    cardMetricColumns,
    activePresetId
  );

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
      {visibleRows.map((row) => {
        const p = row.player;
        const isSurplus =
          p.status === 'Surplus' ||
          /surplus/i.test(p.contractDetails?.promisedPlayingTime || '');
        const marketValueText =
          p.marketValueCapped || p.marketValueState === 'capped'
            ? 'Not for sale'
            : formatCompactCurrency(p.marketValue);
        const showAppsFooter = !completeColumns.includes('apps');
        const showGoalsFooter = !completeColumns.includes('goalsXg');
        const showValueFooter = !completeColumns.includes('value');
        const showExpiryFooter = !completeColumns.includes('expiry');
        const cardEval = evaluateSquadPlayerCard(p, players, {
          divisionBenchmarks,
          activeTactic: lastMatchTactic,
          governance,
          transferVerdict: transferVerdictById.get(p.id) ?? null,
        });
        const activeSortBadge = formatActiveSortBadge(row, sortBy);

        return (
          <React.Fragment key={p.id}>
            <div className="sm:hidden">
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
                onSelect={(player) => onSelectPlayer?.(player)}
                onCompare={onComparePlayer}
              />
            </div>

          <div
            className="hidden sm:block rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 hover:border-emerald-500/50 dark:hover:bg-slate-800/70 transition overflow-hidden"
          >
            <button
              type="button"
              onClick={() => onSelectPlayer?.(p)}
              className="w-full min-h-[44px] text-left p-3 sm:p-3.5 cursor-pointer"
            >
              {/* Top line: Shirt #, Name, Pos, Age, Stars */}
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex items-center gap-1.5 flex-wrap">
                  {row.shirtNumber !== null && (
                    <span className="font-mono text-micro font-bold text-slate-400">
                      #{row.shirtNumber}
                    </span>
                  )}
                  <span className="font-bold text-sm text-slate-900 dark:text-slate-100 truncate">
                    {p.name}
                  </span>
                  <span className="rounded-md bg-slate-200/80 dark:bg-slate-800 px-1.5 py-0.5 font-mono text-2xs font-bold text-slate-700 dark:text-slate-200">
                    {p.position}
                  </span>
                  {p.age > 0 && (
                    <span className="text-micro font-mono text-slate-400">
                      {formatAge(p.age)}y
                    </span>
                  )}
                </div>
                <div className="shrink-0 font-mono text-xs font-bold text-amber-500 tabular-nums">
                  {(p.ability || 0).toFixed(1)}★
                  <span className="text-slate-600 dark:text-slate-400 font-normal">
                    /{(p.potential || 0).toFixed(1)}★
                  </span>
                </div>
              </div>

              {/* Line 2: Roles + Single Clear Verdict Badge + Status Pills */}
              {(() => {
                const cardEval = evaluateSquadPlayerCard(p, players, {
                  divisionBenchmarks,
                  activeTactic: lastMatchTactic,
                  governance,
                  transferVerdict: transferVerdictById.get(p.id) ?? null,
                });
                const tonePill =
                  cardEval.tone === 'emerald'
                    ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                    : cardEval.tone === 'sky'
                      ? 'bg-sky-500/15 border-sky-500/40 text-sky-300'
                      : cardEval.tone === 'amber'
                        ? 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                        : cardEval.tone === 'rose'
                          ? 'bg-rose-500/15 border-rose-500/40 text-rose-300'
                          : 'bg-slate-800 border-slate-700 text-slate-300';
                const toneText =
                  cardEval.tone === 'emerald'
                    ? 'text-emerald-400'
                    : cardEval.tone === 'sky'
                      ? 'text-sky-300'
                      : cardEval.tone === 'amber'
                        ? 'text-amber-300'
                        : cardEval.tone === 'rose'
                          ? 'text-rose-400'
                          : 'text-slate-300';
                return (
                  <>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-micro">
                      <span
                        className={`rounded-md border px-1.5 py-0.5 text-2xs font-bold shrink-0 ${tonePill}`}
                      >
                        {cardEval.verdictLabel}
                      </span>
                      {(p.ipRole || p.oopRole) && (
                        <span className="text-slate-500 dark:text-slate-400 truncate max-w-full">
                          {p.ipRole}
                          {p.oopRole ? ` / ${p.oopRole}` : ''}
                        </span>
                      )}
                      {row.isBanned && (
                        <span
                          title={row.activeBanTooltip || 'Suspended'}
                          className="rounded-md bg-rose-500/20 border border-rose-500/45 px-1.5 py-0.5 text-2xs font-bold text-rose-300"
                        >
                          BANNED ({row.activeBanMatches}m)
                        </span>
                      )}
                      {!row.isBanned && row.hasOtherCompBan && (
                        <span
                          title={row.activeBanTooltip || 'Other-competition ban only — eligible next match'}
                          className="rounded-md bg-amber-500/15 border border-amber-500/45 px-1.5 py-0.5 text-2xs font-bold text-amber-300"
                        >
                          CUP BAN ({row.activeBanMatches}m)
                        </span>
                      )}
                      {row.isInjured && (
                        <span className="rounded-md bg-amber-500/20 border border-amber-500/45 px-1.5 py-0.5 text-2xs font-bold text-amber-300">
                          INJURED
                        </span>
                      )}
                      {isSurplus && (
                        <span className="rounded-md bg-rose-500/15 border border-rose-500/40 px-1.5 py-0.5 text-2xs font-bold text-rose-300">
                          SURPLUS
                        </span>
                      )}
                      {p.onLoan && (
                        <span className="rounded-md bg-indigo-500/20 border border-indigo-500/45 px-1.5 py-0.5 text-2xs font-semibold text-indigo-300">
                          LOAN
                        </span>
                      )}
                      {p.onTrial && (
                        <span className="rounded-md bg-cyan-500/20 border border-cyan-500/45 px-1.5 py-0.5 text-2xs font-semibold text-cyan-300">
                          TRIAL
                        </span>
                      )}
                      {row.optYears > 0 && (
                        <span className="rounded-md bg-sky-500/15 border border-sky-500/40 px-1.5 py-0.5 text-2xs font-semibold text-sky-300">
                          +{row.optYears}y Opt
                        </span>
                      )}
                      {cardEval.promiseTag && (
                        <span className="font-mono text-2xs text-amber-300 shrink-0">
                          {cardEval.promiseTag}
                        </span>
                      )}
                    </div>

                    {row.cleanNote && (
                      <div className="hidden sm:block mt-1 text-micro text-slate-400 truncate">
                        {row.cleanNote}
                      </div>
                    )}

                    {/* Full rationale stays visible on sm+ desktop */}
                    <div className="hidden sm:flex mt-2 items-start justify-between gap-2 text-micro pt-1.5 border-t border-slate-200/70 dark:border-slate-800/70">
                      <span className="truncate text-slate-600 dark:text-slate-300 leading-snug">
                        <strong className={toneText}>{cardEval.verdictLabel}</strong>
                        <span className="text-slate-500"> · </span>
                        <span className="text-slate-500 dark:text-slate-400">
                          {cardEval.inlineRationale}
                        </span>
                      </span>
                    </div>
                  </>
                );
              })()}

              {/* Line 3 (Mobile < sm): Balanced unboxed inline stat strip (zero nested mini-KPI boxes, zero Manage Load clipping) */}
              <div className="sm:hidden mt-1.5 pt-1.5 border-t border-slate-200/60 dark:border-slate-800/70 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-micro">
                {(() => {
                  const activeSortBadge = formatActiveSortBadge(row, sortBy);
                  return activeSortBadge ? (
                    <span className="inline-flex items-center gap-1 rounded-md border border-emerald-500/40 bg-emerald-500/15 px-1.5 py-0.5 whitespace-nowrap">
                      <span className="text-2xs uppercase text-emerald-700 dark:text-emerald-300 font-semibold">
                        {activeSortBadge.label}
                      </span>
                      <span className="text-xs font-mono font-bold tabular-nums text-emerald-900 dark:text-emerald-200">
                        {activeSortBadge.value}
                      </span>
                    </span>
                  ) : null;
                })()}
                {completeColumns.map((colId) => {
                  const meta = SQUAD_COLUMNS[colId];
                  return (
                    <span
                      key={colId}
                      className="inline-flex items-center gap-1 whitespace-nowrap"
                    >
                      <span className="text-2xs uppercase text-slate-500 dark:text-slate-400">
                        {meta.shortLabel}
                      </span>
                      <span className="text-xs">{renderColumnValue(row, colId)}</span>
                    </span>
                  );
                })}
                {showExpiryFooter && row.expiryYear && (
                  <span className="font-mono text-2xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
                    Exp <strong className="text-slate-700 dark:text-slate-200">{row.expiryYear}</strong>
                  </span>
                )}
              </div>

              {/* Desktop 4-KPI Preset Metric Grid (sm+) */}
              <div className="hidden sm:grid sm:grid-cols-4 mt-2.5 pt-2 border-t border-slate-200/70 dark:border-slate-800/80 gap-1.5">
                {completeColumns.map((colId) => {
                  const meta = SQUAD_COLUMNS[colId];
                  return (
                    <div
                      key={colId}
                      className="rounded-lg border border-slate-200/80 dark:border-slate-800/90 bg-white/75 dark:bg-slate-900/70 px-2 py-1.5 min-w-0"
                    >
                      <div className="text-2xs uppercase tracking-wider text-slate-500 dark:text-slate-400 truncate">
                        {meta.shortLabel}
                      </div>
                      <div className="mt-0.5 text-xs">
                        {renderColumnValue(row, colId)}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Desktop Season & Contract Context Strip (sm+) */}
              {(showAppsFooter || showGoalsFooter || showValueFooter || showExpiryFooter) && (
                <div className="hidden sm:flex mt-2 flex-wrap items-center gap-x-2.5 gap-y-1 text-2xs font-mono text-slate-500 dark:text-slate-400">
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
            <div className="hidden sm:flex items-center justify-end px-3 pb-2 -mt-1">
              <CompareTrayToggle player={p} />
            </div>
          </div>
          </React.Fragment>
        );
      })}
    </div>
  );
};
