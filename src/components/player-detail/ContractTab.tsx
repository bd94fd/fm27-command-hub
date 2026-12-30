/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCurrency } from '../../context/CurrencyContext';
import { DataTable } from '../DataTable';
import { PrimaryButton } from '../ui/PrimaryButton';
import { SectionHeading } from '../ui/SectionHeading';
import { StatusBadge } from '../ui/StatusBadge';
import { formatContractExpiry } from '../../utils/displayValue';
import {
  MISSING_VALUE,
  formatAnnualMoney,
  formatCompactAnnualMoney,
  formatExactMoney,
  formatExactWeeklyWage,
  formatMarketValue,
  formatStarRating,
  formatWeeklyWage,
} from '../../utils/formatting';
import {
  formatContractClauseSummary,
  getPlaybookContractNotes,
  partitionContractClausesAndBonuses,
} from '../../utils/recruitmentHelpers';
import type { PlayerCardAnalysis } from '../../utils/playerCardAnalysis';
import type { PlayerRecord } from '../../types/fm27';
import { captureEvent } from '../../utils/telemetry';

export interface ContractTabProps {
  player: PlayerRecord;
  analysis: PlayerCardAnalysis;
  onRequestFullSync?: () => void;
}

export function ContractTab({ player, analysis, onRequestFullSync }: ContractTabProps) {
  const { currencySymbol } = useCurrency();
  const seasonHistory = player.seasonHistory || [];
  const handleRequestFullSync = onRequestFullSync
    ? () => {
        captureEvent('full_sync_cta_clicked', { source: 'player_contract_tab' });
        onRequestFullSync();
      }
    : undefined;
  return (
    <div className="space-y-4">
      {analysis.seasonProduction.mode === 'fast_sync_missing' && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-xs text-amber-200 flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0 flex-1">
            <strong>Fast Sync mode active:</strong> Player goals, assists, xG and match ratings were
            skipped for speed. Run <strong>Full Sync</strong> in the <strong>Hub</strong> tab to
            populate all player match stats.
          </div>
          {handleRequestFullSync && (
            <PrimaryButton size="sm" onClick={handleRequestFullSync} className="shrink-0">
              Run Full Sync
            </PrimaryButton>
          )}
        </div>
      )}
      {analysis.seasonProduction.mode === 'preseason_no_matches' && (
        <div className="rounded-xl border border-sky-500/35 bg-sky-950/25 px-4 py-3 text-xs text-sky-200">
          <strong>Pre-season snapshot (0 competitive matches played):</strong> Season stats will
          populate automatically after your first competitive match in this save.
        </div>
      )}
      {analysis.seasonProduction.mode === 'stats_unavailable' && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-xs text-amber-200 flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0 flex-1">
            <strong>Season match stats unavailable in this snapshot:</strong> Full Sync ran, but
            per-player season stats were not populated (incomplete save data from this import).
            Re-import in the <strong>Hub</strong> tab or check <strong>Data &amp; Save</strong> in
            Hub.
          </div>
          {handleRequestFullSync && (
            <PrimaryButton size="sm" onClick={handleRequestFullSync} className="shrink-0">
              Run Full Sync
            </PrimaryButton>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="rounded-xl border border-slate-800 surface-recessed p-4 space-y-2 text-xs">
          <div className="flex items-center justify-between gap-2 mb-1">
            <SectionHeading level={3} scale="card" className="text-slate-400">
              Season Production
            </SectionHeading>
            {analysis.seasonProduction.hasPlayed && player.statsSource && (
              <span className="rounded-md bg-slate-800 px-2 py-0.5 type-meta text-slate-300">
                {player.statsSource}
              </span>
            )}
          </div>

          {!analysis.seasonProduction.hasPlayed ? (
            <p className="text-xs text-slate-400 py-3">
              {analysis.seasonProduction.mode === 'fast_sync_missing'
                ? 'Awaiting Full Sync to populate appearances, goals, assists and ratings.'
                : analysis.seasonProduction.mode === 'stats_unavailable'
                  ? 'Season stats were not populated for this snapshot.'
                  : 'No competitive appearances recorded yet this season.'}
            </p>
          ) : (
            <>
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-slate-400">Apps / Minutes:</span>
                <span className="font-mono text-slate-200 text-right shrink-0 tabular-nums">
                  {player.apps} ({player.minutes}m)
                </span>
              </div>
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-slate-400">Avg Rating:</span>
                <span className="font-mono text-emerald-300 font-semibold text-right shrink-0 tabular-nums">
                  {player.rating !== null && player.rating > 0
                    ? player.rating.toFixed(2)
                    : MISSING_VALUE}
                </span>
              </div>
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-slate-400">Goals (xG / 90):</span>
                <span className="font-mono text-slate-200 text-right shrink-0 tabular-nums">
                  {player.goals ?? 0} ({(player.xG ?? 0).toFixed(2)} ·{' '}
                  {(player.xGPer90 ?? 0).toFixed(2)}/90)
                </span>
              </div>
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-slate-400">Assists (xA / 90):</span>
                <span className="font-mono text-slate-200 text-right shrink-0 tabular-nums">
                  {player.assists ?? 0} ({(player.xA ?? 0).toFixed(2)} ·{' '}
                  {(player.xAPer90 ?? 0).toFixed(2)}/90)
                </span>
              </div>
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-slate-400">Drb / Prog.P / Int (/90):</span>
                <span className="font-mono text-slate-200 text-right shrink-0 tabular-nums">
                  {player.drbPer90 > 0 ? player.drbPer90.toFixed(2) : MISSING_VALUE} /{' '}
                  {player.prPassesPer90 > 0 ? player.prPassesPer90.toFixed(2) : MISSING_VALUE} /{' '}
                  {player.intPer90 > 0 ? player.intPer90.toFixed(2) : MISSING_VALUE}
                </span>
              </div>
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-slate-400">Tackling / Aerial %:</span>
                <span className="font-mono text-slate-200 text-right shrink-0 tabular-nums">
                  {player.tckPct > 0 ? `${player.tckPct}%` : MISSING_VALUE} /{' '}
                  {player.hdrPct > 0 ? `${player.hdrPct}%` : MISSING_VALUE}
                </span>
              </div>
              {(analysis.seasonProduction.finishingNote ||
                analysis.seasonProduction.creationNote) && (
                <div className="pt-2 border-t border-slate-800 space-y-1 type-meta text-emerald-300">
                  {analysis.seasonProduction.finishingNote && (
                    <div>• {analysis.seasonProduction.finishingNote}</div>
                  )}
                  {analysis.seasonProduction.creationNote && (
                    <div>• {analysis.seasonProduction.creationNote}</div>
                  )}
                </div>
              )}
            </>
          )}
        </div>

        <div className="rounded-xl border border-slate-800 surface-recessed p-4 space-y-2 text-xs">
          <SectionHeading level={3} scale="card" className="text-slate-400 mb-2">
            Contract &amp; Squad Standing
          </SectionHeading>
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-slate-400">Hub Squad Role:</span>
            <span className="font-semibold text-slate-200 text-right">
              {player.onTrial ? 'On Trial' : player.status}
            </span>
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-slate-400">Contract Promise:</span>
            <span className="font-semibold text-sky-300 text-right">
              {analysis.contractStanding.promisedPlayingTime || MISSING_VALUE}
            </span>
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-slate-400">Weekly / Annual:</span>
            <span
              title={
                player.wagePw > 0 &&
                analysis.contractStanding.annualWage !== null &&
                analysis.contractStanding.annualWage > 0
                  ? `Exact: ${formatExactWeeklyWage(player.wagePw, currencySymbol)} (${formatAnnualMoney(analysis.contractStanding.annualWage, currencySymbol)})`
                  : undefined
              }
              className="font-mono text-slate-200 text-right tabular-nums"
            >
              {formatWeeklyWage(player.wagePw, currencySymbol)} (
              {formatCompactAnnualMoney(analysis.contractStanding.annualWage, currencySymbol)})
            </span>
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-slate-400">
              {player.onTrial ? 'Trial Ends:' : 'Contract Expires:'}
            </span>
            <span className="font-mono text-amber-300 text-right tabular-nums">
              {formatContractExpiry(player.expires)}
              {!player.onTrial && analysis.contractStanding.monthsRemaining !== null
                ? ` (${analysis.contractStanding.monthsRemaining}m left)`
                : ''}
            </span>
          </div>
          {player.onLoan && player.loanDetails && (
            <>
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-slate-400">Parent Club:</span>
                <span className="font-semibold text-sky-300 text-right">
                  {player.loanDetails.parentClub || MISSING_VALUE}
                </span>
              </div>
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-slate-400">Loan Ends:</span>
                <span className="font-mono text-sky-300 text-right tabular-nums">
                  {formatContractExpiry(player.loanDetails.loanEnd)}
                  {typeof player.loanDetails.loanMonthsLeft === 'number'
                    ? ` (${player.loanDetails.loanMonthsLeft}m left)`
                    : ''}
                </span>
              </div>
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-slate-400">Wage Share:</span>
                <span className="font-mono text-slate-200 text-right tabular-nums">
                  {typeof player.loanDetails.wageSharePct === 'number'
                    ? `${Math.round(player.loanDetails.wageSharePct)}%`
                    : MISSING_VALUE}
                </span>
              </div>
            </>
          )}
          {typeof player.marketValue === 'number' && player.marketValue >= 0 && (
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-slate-400">Market Value:</span>
              <span className="font-mono text-emerald-300 text-right tabular-nums">
                {formatMarketValue(player.marketValue, {
                  capped: Boolean(player.marketValueCapped || player.marketValueState === 'capped'),
                  currencySymbol,
                })}
              </span>
            </div>
          )}
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-slate-400">Ability / Potential:</span>
            <span
              className="font-mono text-amber-300 text-right tabular-nums"
              title={
                player.potentialUncertain
                  ? 'Potential is stored as a dynamic youth range in this FM27 save rather than a fixed ceiling.'
                  : undefined
              }
            >
              {formatStarRating(player.ability)} / {formatStarRating(player.potential)}
              {player.potentialUncertain ? ' (Ranged)' : ''}
            </span>
          </div>
          {analysis.contractStanding.promiseMismatch && (
            <div className="mt-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-2 type-meta text-amber-200">
              {analysis.contractStanding.promiseMismatch}
            </div>
          )}
        </div>
      </div>

      {/* Contract Clauses, Match Bonuses & Promised Playing Time */}
      {(() => {
        const partitioned = partitionContractClausesAndBonuses(player.contractDetails);
        const contractNotes = getPlaybookContractNotes(player, currencySymbol);
        const hasAnyBonus = Boolean(
          partitioned.bonuses.appearanceFee ||
          partitioned.bonuses.goalBonus ||
          partitioned.bonuses.assistBonus ||
          partitioned.bonuses.cleanSheetBonus ||
          partitioned.bonuses.unusedSubFee ||
          typeof partitioned.loanWageContributionPct === 'number',
        );

        return (
          <div className="rounded-xl border border-slate-800 surface-recessed p-4 space-y-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <SectionHeading level={3} scale="card" className="text-slate-400">
                Contract Clauses &amp; Match Bonuses
              </SectionHeading>
              {player.contractDetails?.promisedPlayingTime && (
                <StatusBadge tone="info" size="sm" wrap>
                  Promised: {player.contractDetails.promisedPlayingTime}
                </StatusBadge>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-3">
                <div className="type-label text-slate-400">Optional Club Extension</div>
                <div className="mt-0.5 font-mono font-semibold text-slate-100">
                  {player.contractDetails?.optionalExtensionYears
                    ? `+${player.contractDetails.optionalExtensionYears} year${player.contractDetails.optionalExtensionYears === 1 ? '' : 's'} (Club Option)`
                    : MISSING_VALUE}
                </div>
              </div>
              <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-3">
                <div className="type-label text-slate-400">Release Clauses</div>
                {partitioned.releaseClauses.length > 0 ? (
                  <div className="mt-0.5 space-y-0.5">
                    {partitioned.releaseClauses.map((rc, idx) => (
                      <div key={`${rc.type}-${idx}`} className="font-mono text-amber-300">
                        {rc.type}: {formatExactMoney(rc.amount, currencySymbol)}
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="mt-0.5 text-slate-400">No release clauses</div>
                )}
              </div>
              <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-3">
                <div className="type-label text-slate-400">Match Bonuses</div>
                <div className="mt-0.5 space-y-0.5 font-mono text-slate-200">
                  {partitioned.bonuses.appearanceFee ? (
                    <div>
                      Appearance Fee:{' '}
                      {formatExactMoney(partitioned.bonuses.appearanceFee, currencySymbol)}
                    </div>
                  ) : null}
                  {partitioned.bonuses.goalBonus ? (
                    <div>
                      Goal Bonus: {formatExactMoney(partitioned.bonuses.goalBonus, currencySymbol)}
                    </div>
                  ) : null}
                  {partitioned.bonuses.assistBonus ? (
                    <div>
                      Assist Bonus:{' '}
                      {formatExactMoney(partitioned.bonuses.assistBonus, currencySymbol)}
                    </div>
                  ) : null}
                  {partitioned.bonuses.cleanSheetBonus ? (
                    <div>
                      Clean Sheet Bonus:{' '}
                      {formatExactMoney(partitioned.bonuses.cleanSheetBonus, currencySymbol)}
                    </div>
                  ) : null}
                  {partitioned.bonuses.unusedSubFee ? (
                    <div className="text-amber-300">
                      Unused Sub Fee:{' '}
                      {formatExactMoney(partitioned.bonuses.unusedSubFee, currencySymbol)}
                    </div>
                  ) : null}
                  {typeof partitioned.loanWageContributionPct === 'number' ? (
                    <div className="text-sky-300">
                      Loan Wage Split: {partitioned.loanWageContributionPct}%
                    </div>
                  ) : null}
                  {!hasAnyBonus && <span className="font-sans text-slate-400">Standard terms</span>}
                </div>
              </div>
            </div>

            {partitioned.otherClauses.length > 0 && (
              <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-3 space-y-1.5">
                <div className="type-label text-slate-400">
                  Wage, Extension &amp; Sell-On Clauses
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {partitioned.otherClauses.map((clause, idx) => (
                    <StatusBadge
                      key={`${clause.category}-${clause.label}-${idx}`}
                      tone={
                        clause.category === 'wage_rise' || clause.category === 'sell_on'
                          ? 'warning'
                          : clause.category === 'extension'
                            ? 'info'
                            : 'neutral'
                      }
                      size="sm"
                      wrap
                      className="font-mono"
                    >
                      {formatContractClauseSummary(clause, currencySymbol)}
                    </StatusBadge>
                  ))}
                </div>
              </div>
            )}

            {contractNotes.length > 0 && (
              <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 space-y-1 text-amber-200">
                <div className="type-label font-bold text-amber-300">Contract Notes</div>
                <ul className="list-disc pl-4 space-y-0.5 type-meta">
                  {contractNotes.map((note, idx) => (
                    <li key={idx}>{note}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        );
      })()}

      {/* Career Season History */}
      {seasonHistory.length > 0 && (
        <div className="rounded-xl border border-slate-800 surface-recessed p-4 space-y-2">
          <SectionHeading level={3} scale="card" className="text-slate-400">
            Career Season History ({seasonHistory.length} Seasons)
          </SectionHeading>
          {/* Mobile cards (< sm) — zero horizontal scrolling at 360px */}
          <div className="space-y-1.5 sm:hidden">
            {seasonHistory.map((h, i) => (
              <div
                key={`m-${h.season}-${h.club}-${i}`}
                className="rounded-lg border border-slate-800/80 bg-slate-900/70 px-3 py-2 flex items-center justify-between gap-2 text-xs"
              >
                <div className="min-w-0">
                  <div className="font-mono font-semibold text-white">
                    {h.season}{' '}
                    <span className="font-sans font-normal text-slate-300">· {h.club}</span>
                  </div>
                  <div className="type-meta font-mono text-slate-400 tabular-nums">
                    {h.apps} apps · {h.goals}G · {h.assists}A
                  </div>
                </div>
                <StatusBadge
                  tone="positive"
                  size="sm"
                  className="font-mono font-bold tabular-nums shrink-0"
                >
                  {h.avgRating.toFixed(2)}
                </StatusBadge>
              </div>
            ))}
          </div>
          {/* Desktop table (sm:+) */}
          <DataTable
            label="Career season history"
            dense
            containerClassName="hidden sm:block overflow-x-auto overflow-y-auto max-h-72 rounded-lg border border-slate-800"
            tableClassName="w-full text-xs text-left text-slate-300 border-collapse"
            rows={seasonHistory}
            getRowKey={(h, i) => `${h.season}-${h.club}-${i}`}
            columns={[
              {
                id: 'season',
                header: 'Season',
                align: 'left',
                rowHeader: true,
                numeric: true,
                cellClassName: 'text-white whitespace-nowrap',
                render: (h) => <span className="font-medium">{h.season}</span>,
              },
              {
                id: 'club',
                header: 'Club',
                align: 'left',
                render: (h) => h.club,
              },
              {
                id: 'apps',
                header: 'Apps',
                align: 'right',
                numeric: true,
                render: (h) => h.apps,
              },
              {
                id: 'goals',
                header: 'Goals',
                align: 'right',
                numeric: true,
                render: (h) => h.goals,
              },
              {
                id: 'assists',
                header: 'Assists',
                align: 'right',
                numeric: true,
                render: (h) => h.assists,
              },
              {
                id: 'avgRating',
                header: 'Avg Rating',
                align: 'right',
                numeric: true,
                cellClassName: 'font-semibold text-emerald-300',
                render: (h) => h.avgRating.toFixed(2),
              },
            ]}
          />
        </div>
      )}
    </div>
  );
}
