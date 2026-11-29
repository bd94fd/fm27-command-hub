/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Pure mobile-glanceable Multi-Save Season Story Highlights selector (R76).
 * Distils two save snapshots into Cash Trend, Form/Position Swing, and
 * Biggest Player Riser/Faller using shared formatSignedClubMoney.
 */

import { formatSignedClubMoney } from './clubFinances';

export interface SeasonStoryPlayerPoint {
  name: string;
  rating: number | null;
}

export interface SeasonStorySnapshot {
  dateLabel: string;
  balanceAmount: number | null;
  leaguePosition?: number | null;
  ppg?: number | null;
  players: readonly SeasonStoryPlayerPoint[];
}

export interface SeasonStoryHighlights {
  spanLabel: string;
  cashTrendLabel: string | null;
  positionSwingLabel: string | null;
  ppgSwingLabel: string | null;
  topRiserLabel: string | null;
  topFallerLabel: string | null;
}

/** Builds a compact 3-line season story comparing an earlier and later save snapshot. */
export function buildSeasonStoryHighlights(
  earlier: SeasonStorySnapshot | null | undefined,
  later: SeasonStorySnapshot | null | undefined,
  currencySymbol = '£',
): SeasonStoryHighlights | null {
  if (!earlier || !later) return null;

  const spanLabel = `${earlier.dateLabel} → ${later.dateLabel}`;

  let cashTrendLabel: string | null = null;
  if (
    typeof earlier.balanceAmount === 'number' &&
    Number.isFinite(earlier.balanceAmount) &&
    typeof later.balanceAmount === 'number' &&
    Number.isFinite(later.balanceAmount)
  ) {
    const delta = Math.round(later.balanceAmount - earlier.balanceAmount);
    cashTrendLabel = `${formatSignedClubMoney(delta, currencySymbol)} cash`;
  }

  let positionSwingLabel: string | null = null;
  if (
    typeof earlier.leaguePosition === 'number' &&
    earlier.leaguePosition > 0 &&
    typeof later.leaguePosition === 'number' &&
    later.leaguePosition > 0
  ) {
    const climb = earlier.leaguePosition - later.leaguePosition;
    const sign = climb > 0 ? `+${climb}` : `${climb}`;
    positionSwingLabel =
      climb === 0
        ? `Held #${later.leaguePosition}`
        : `#${earlier.leaguePosition} → #${later.leaguePosition} (${sign})`;
  }

  let ppgSwingLabel: string | null = null;
  if (
    typeof earlier.ppg === 'number' &&
    Number.isFinite(earlier.ppg) &&
    typeof later.ppg === 'number' &&
    Number.isFinite(later.ppg)
  ) {
    const diff = later.ppg - earlier.ppg;
    const sign = diff >= 0 ? '+' : '';
    ppgSwingLabel = `PPG ${earlier.ppg.toFixed(2)} → ${later.ppg.toFixed(2)} (${sign}${diff.toFixed(2)})`;
  }

  const prevByName = new Map<string, number>();
  for (const p of earlier.players) {
    if (typeof p.rating === 'number' && Number.isFinite(p.rating) && p.rating > 0) {
      prevByName.set(p.name, p.rating);
    }
  }

  let bestRiser: { name: string; delta: number } | null = null;
  let worstFaller: { name: string; delta: number } | null = null;

  for (const p of later.players) {
    if (typeof p.rating !== 'number' || !Number.isFinite(p.rating) || p.rating <= 0) continue;
    const prev = prevByName.get(p.name);
    if (prev === undefined) continue;
    const delta = Number((p.rating - prev).toFixed(2));
    if (delta > 0 && (!bestRiser || delta > bestRiser.delta)) {
      bestRiser = { name: p.name, delta };
    }
    if (delta < 0 && (!worstFaller || delta < worstFaller.delta)) {
      worstFaller = { name: p.name, delta };
    }
  }

  return {
    spanLabel,
    cashTrendLabel,
    positionSwingLabel,
    ppgSwingLabel,
    topRiserLabel: bestRiser ? `${bestRiser.name} (+${bestRiser.delta.toFixed(2)})` : null,
    topFallerLabel: worstFaller ? `${worstFaller.name} (${worstFaller.delta.toFixed(2)})` : null,
  };
}
