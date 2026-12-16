import React from 'react';
import type { EnrichedSquadRow, SquadColumnId } from '../../utils/squadViewHelpers';
import { formatAge } from '../../utils/squadViewHelpers';
import {
  DEFAULT_CURRENCY_SYMBOL,
  MISSING_VALUE,
  formatCappedMarketValueLabel,
  formatCompactCurrency,
  formatStarRating,
  formatWeeklyWage,
  type CurrencySymbol,
} from '../../utils/formatting';
import { readValidAttribute } from '../../utils/attributeValidity';
import {
  getAvailabilityTone,
  getDurabilityTone,
  getRenewalRiskTone,
  getStatusBadgeClass,
  getStatusTextClass,
} from '../../design/statusTokens';

export function durabilityBadgeClass(tier: EnrichedSquadRow['durability']['tier']): string {
  return getStatusBadgeClass(getDurabilityTone(tier));
}

export function renewalBadgeClass(risk: EnrichedSquadRow['contract']['renewalRisk']): string {
  return getStatusBadgeClass(getRenewalRiskTone(risk));
}

export function physicalTierClass(tier: EnrichedSquadRow['physical']['tier']): string {
  switch (tier) {
    case 'Elite':
      return 'text-emerald-400';
    case 'Strong':
      return 'text-sky-400';
    case 'Average':
      return 'text-slate-300';
    case 'Below Par':
      return 'text-amber-400';
    case 'Unrated':
      return 'text-slate-400';
  }
}

export function renderColumnValue(
  row: EnrichedSquadRow,
  colId: SquadColumnId,
  currencySymbol: CurrencySymbol = DEFAULT_CURRENCY_SYMBOL,
): React.ReactNode {
  const p = row.player;
  const attrs = p.attributes;

  switch (colId) {
    case 'pos':
      return (
        <span className="inline-block rounded-md bg-slate-200/80 dark:bg-slate-800 px-1.5 py-0.5 font-mono text-micro font-semibold text-slate-800 dark:text-slate-200">
          {p.position || MISSING_VALUE}
        </span>
      );
    case 'age':
      return (
        <span className="font-mono tabular-nums text-slate-700 dark:text-slate-200">
          {formatAge(p.age)}
        </span>
      );
    case 'stars':
      return (
        <span className="font-mono font-bold tabular-nums text-amber-500 whitespace-nowrap">
          {formatStarRating(p.ability)} <span className="font-normal text-slate-400">/</span>{' '}
          {formatStarRating(p.potential)}
        </span>
      );
    case 'roles': {
      const fullRole = `${p.ipRole || MISSING_VALUE}${p.oopRole ? ` / ${p.oopRole}` : ''}`;
      return (
        <span
          title={fullRole}
          className="text-slate-600 dark:text-slate-300 truncate max-w-[200px] lg:max-w-72 inline-block align-bottom"
        >
          {fullRole}
        </span>
      );
    }
    case 'durability':
      return (
        <span
          title={row.durability.headline}
          className={`inline-flex items-center rounded-md border px-1.5 py-0.5 text-2xs font-semibold whitespace-nowrap ${durabilityBadgeClass(
            row.durability.tier,
          )}`}
        >
          {row.durability.tier}
        </span>
      );
    case 'dna':
      return (
        <span
          title={`Best DNA archetype: ${row.dnaArchetype}`}
          className={`font-mono font-bold tabular-nums ${
            row.dnaFitPct >= 75
              ? 'text-emerald-400'
              : row.dnaFitPct >= 60
                ? 'text-sky-400'
                : 'text-slate-400'
          }`}
        >
          {row.dnaFitPct}%
        </span>
      );
    case 'availability':
      if (row.isBanned) {
        return (
          <span
            aria-label={`Suspended for ${row.activeBanMatches} matches`}
            title={row.activeBanTooltip || 'Suspended'}
            className={`inline-flex rounded-md border px-1.5 py-0.5 text-2xs font-bold ${getStatusBadgeClass(
              getAvailabilityTone('banned'),
            )}`}
          >
            Banned ({row.activeBanMatches}m)
          </span>
        );
      }
      if (row.hasOtherCompBan) {
        return (
          <span
            aria-label={
              row.activeBanTooltip || 'Other-competition ban only — eligible for next match'
            }
            title={row.activeBanTooltip || 'Other-competition ban only — eligible for next match'}
            className={`inline-flex rounded-md border px-1.5 py-0.5 text-2xs font-bold whitespace-nowrap ${getStatusBadgeClass(
              getAvailabilityTone('cup-ban'),
            )}`}
          >
            {row.otherCompBanLabel || 'Cup Ban'} ({row.activeBanMatches}m)
          </span>
        );
      }
      if (row.isInjured) {
        return (
          <span
            aria-label="Currently injured"
            className={`inline-flex rounded-md border px-1.5 py-0.5 text-2xs font-bold ${getStatusBadgeClass(
              getAvailabilityTone('injured'),
            )}`}
          >
            Injured
          </span>
        );
      }
      if (p.onLoan) {
        return (
          <span
            aria-label="On loan"
            className={`inline-flex rounded-md border px-1.5 py-0.5 text-2xs font-semibold ${getStatusBadgeClass(
              getAvailabilityTone('loan'),
            )}`}
          >
            On Loan
          </span>
        );
      }
      if (p.onTrial) {
        return (
          <span
            aria-label="On trial"
            className={`inline-flex rounded-md border px-1.5 py-0.5 text-2xs font-semibold ${getStatusBadgeClass(
              getAvailabilityTone('trial'),
            )}`}
          >
            On Trial
          </span>
        );
      }
      return (
        <span className={`font-medium ${getStatusTextClass(getAvailabilityTone('available'))}`}>
          Available
        </span>
      );
    case 'staminaFit':
      return (
        <span className="font-mono tabular-nums text-slate-700 dark:text-slate-200 whitespace-nowrap">
          {row.durability.stamina ?? MISSING_VALUE} /{' '}
          {row.durability.naturalFitness !== null ? row.durability.naturalFitness : MISSING_VALUE}
        </span>
      );
    case 'badges': {
      const badges = p.scoutBadges || [];
      if (badges.length === 0) return <span className="text-slate-500">{MISSING_VALUE}</span>;
      return (
        <div className="flex flex-wrap gap-1 max-w-[190px]">
          {badges.slice(0, 2).map((b) => (
            <span
              key={b}
              className={`rounded-md px-1.5 py-0.5 text-2xs font-medium whitespace-nowrap border ${
                b === 'Injury-Prone'
                  ? 'bg-rose-500/15 text-rose-300 border-rose-500/35'
                  : 'bg-slate-800 text-slate-300 border-slate-700'
              }`}
            >
              {b}
            </span>
          ))}
        </div>
      );
    }
    case 'foot':
      return (
        <span className="text-slate-600 dark:text-slate-300 whitespace-nowrap">
          {p.preferredFoot || MISSING_VALUE}
        </span>
      );
    case 'condSharp': {
      const cond =
        typeof p.condition === 'number' && Number.isFinite(p.condition)
          ? `${Math.round(p.condition)}%`
          : MISSING_VALUE;
      const sharp =
        typeof p.sharpness === 'number' && Number.isFinite(p.sharpness)
          ? `${Math.round(p.sharpness)}%`
          : MISSING_VALUE;
      if (cond === MISSING_VALUE && sharp === MISSING_VALUE)
        return <span className="text-slate-500">{MISSING_VALUE}</span>;
      return (
        <span className="font-mono tabular-nums text-slate-700 dark:text-slate-200 whitespace-nowrap">
          {cond} / {sharp}
        </span>
      );
    }
    case 'morale':
      return (
        <span className="text-slate-600 dark:text-slate-300 whitespace-nowrap">
          {p.morale || MISSING_VALUE}
        </span>
      );
    case 'apps':
      return (
        <span className="font-mono tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
          {row.hasPlayed ? `${p.apps} (${p.minutes}m)` : MISSING_VALUE}
        </span>
      );
    case 'rating':
      return (
        <span className="font-mono font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
          {typeof p.rating === 'number' && p.rating > 0 ? p.rating.toFixed(2) : MISSING_VALUE}
        </span>
      );
    case 'goalsXg':
      return (
        <span className="font-mono tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
          {row.hasPlayed ? `${p.goals ?? 0} (${(p.xG ?? 0).toFixed(2)})` : MISSING_VALUE}
        </span>
      );
    case 'assistsXa':
      return (
        <span className="font-mono tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
          {row.hasPlayed ? `${p.assists ?? 0} (${(p.xA ?? 0).toFixed(2)})` : MISSING_VALUE}
        </span>
      );
    case 'prPasses':
      return (
        <span className="font-mono tabular-nums text-slate-700 dark:text-slate-300">
          {row.hasPlayed && (p.prPassesPer90 ?? 0) > 0
            ? (p.prPassesPer90 ?? 0).toFixed(2)
            : MISSING_VALUE}
        </span>
      );
    case 'duels':
      return (
        <span className="font-mono tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
          {row.hasPlayed && ((p.hdrPct ?? 0) > 0 || (p.tckPct ?? 0) > 0)
            ? `${p.hdrPct ?? 0}% / ${p.tckPct ?? 0}%`
            : MISSING_VALUE}
        </span>
      );
    case 'last5': {
      const avg = p.last5Form?.averageRating;
      if (!avg || avg <= 0) return <span className="text-slate-500">{MISSING_VALUE}</span>;
      const arrow =
        p.last5Form?.trend === 'improving' ? '↗' : p.last5Form?.trend === 'declining' ? '↘' : '→';
      return (
        <span className="font-mono tabular-nums text-slate-200 whitespace-nowrap">
          {avg.toFixed(2)} {arrow}
        </span>
      );
    }
    case 'engine':
      return (
        <span
          className={`font-mono font-bold tabular-nums whitespace-nowrap ${physicalTierClass(
            row.physical.tier,
          )}`}
        >
          {row.physical.score !== null ? `${row.physical.score}/100` : MISSING_VALUE}{' '}
          <span className="text-2xs font-sans font-semibold">{row.physical.tier}</span>
        </span>
      );
    case 'physCore':
      return (
        <span className="font-mono tabular-nums text-slate-800 dark:text-slate-100 whitespace-nowrap">
          {readValidAttribute(attrs?.pace) ?? MISSING_VALUE}/
          {readValidAttribute(attrs?.acceleration) ?? MISSING_VALUE}/
          {readValidAttribute(attrs?.stamina) ?? MISSING_VALUE}/
          {readValidAttribute(attrs?.jumpingReach) ?? MISSING_VALUE}
        </span>
      );
    case 'speedJump':
      return (
        <span
          title="Speed Index / Aerial Index (0–100 from Pace, Acceleration, Jumping Reach & Heading)"
          className="font-mono tabular-nums text-emerald-600 dark:text-emerald-400 whitespace-nowrap"
        >
          Spd {row.physical.speedIndex ?? MISSING_VALUE} · Air{' '}
          {row.physical.aerialIndex ?? MISSING_VALUE}
        </span>
      );
    case 'heightFoot':
      return (
        <span className="font-mono tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
          {p.heightCm ? `${p.heightCm}cm` : MISSING_VALUE} ·{' '}
          {p.preferredFoot ? p.preferredFoot.slice(0, 1) : MISSING_VALUE}
        </span>
      );
    case 'mentalKey':
      return (
        <span className="font-mono tabular-nums text-slate-800 dark:text-slate-100 whitespace-nowrap">
          {readValidAttribute(attrs?.determination) ?? MISSING_VALUE}/
          {readValidAttribute(attrs?.workRate) ?? MISSING_VALUE}/
          {readValidAttribute(attrs?.decisions) ?? MISSING_VALUE}/
          {readValidAttribute(attrs?.offTheBall) ?? MISSING_VALUE}
        </span>
      );
    case 'techKey':
      if (row.isGoalkeeper) {
        return (
          <span
            title="GK: Reflexes / Handling / Command / Aerial Reach"
            className="font-mono tabular-nums text-sky-300 whitespace-nowrap"
          >
            GK {readValidAttribute(attrs?.reflexes) ?? MISSING_VALUE}/
            {readValidAttribute(attrs?.handling) ?? MISSING_VALUE}/
            {readValidAttribute(attrs?.commandOfArea) ?? MISSING_VALUE}/
            {readValidAttribute(attrs?.aerialReach) ?? MISSING_VALUE}
          </span>
        );
      }
      return (
        <span
          title="Passing / First Touch / Finishing / Tackling"
          className="font-mono tabular-nums text-slate-800 dark:text-slate-100 whitespace-nowrap"
        >
          {readValidAttribute(attrs?.passing) ?? MISSING_VALUE}/
          {readValidAttribute(attrs?.firstTouch) ?? MISSING_VALUE}/
          {readValidAttribute(attrs?.finishing) ?? MISSING_VALUE}/
          {readValidAttribute(attrs?.tackling) ?? MISSING_VALUE}
        </span>
      );
    case 'wage':
      return (
        <span className="font-mono tabular-nums text-slate-700 dark:text-slate-200 whitespace-nowrap">
          {formatWeeklyWage(p.wagePw, currencySymbol)}
        </span>
      );
    case 'expiry':
      return (
        <span className="font-mono tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
          {row.expiryYear || MISSING_VALUE}
          {row.optYears > 0 ? (
            <span className="ml-1 text-2xs text-sky-400">+{row.optYears}y</span>
          ) : null}
        </span>
      );
    case 'renewalRisk':
      return (
        <span
          className={`inline-flex items-center rounded-md border px-1.5 py-0.5 text-2xs font-semibold whitespace-nowrap ${renewalBadgeClass(
            row.contract.renewalRisk,
          )}`}
        >
          {row.contract.renewalRisk}
        </span>
      );
    case 'value':
      if (p.marketValueCapped || p.marketValueState === 'capped') {
        return (
          <span
            className="font-mono text-micro text-amber-600 dark:text-amber-300 whitespace-nowrap"
            title={formatCappedMarketValueLabel(currencySymbol, 'tooltip')}
          >
            Not for sale
          </span>
        );
      }
      return (
        <span className="font-mono tabular-nums text-slate-700 dark:text-slate-200 whitespace-nowrap">
          {formatCompactCurrency(p.marketValue, currencySymbol)}
        </span>
      );
    case 'status':
      return (
        <span className="text-slate-600 dark:text-slate-300 whitespace-nowrap">{p.status}</span>
      );
    case 'devStage':
      return (
        <span className="text-slate-600 dark:text-slate-300 whitespace-nowrap">
          {row.development.stage === 'High-Upside Prospect' ? 'Prospect' : row.development.stage}
        </span>
      );
  }
}
