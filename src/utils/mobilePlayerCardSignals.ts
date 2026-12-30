/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Pure selector for the compact symbol/tag rail on MobilePlayerCard (R136).
 * Strictly capped at 3 high-signal badges ordered by manager urgency, with
 * accessible labels, trialist isolation, and zero raw CA/PA.
 */

import type { PlayerRecord } from '../types/fm27';
import { parseAppearanceCount } from './attributeValidity';

export type PlayerCardSignalTone = 'rose' | 'amber' | 'emerald' | 'sky';

export interface PlayerCardSignal {
  readonly id:
    | 'banned'
    | 'cup-ban'
    | 'injured'
    | 'trial'
    | 'contract-critical'
    | 'contract-warning'
    | 'sharpness'
    | 'form-hot'
    | 'form-cold'
    | 'loan'
    | 'surplus';
  readonly shortLabel: string;
  readonly ariaLabel: string;
  readonly tone: PlayerCardSignalTone;
}

export interface PlayerCardSignalInput {
  player: PlayerRecord;
  isBanned?: boolean;
  activeBanMatches?: number;
  hasOtherCompBan?: boolean;
  isInjured?: boolean;
  monthsLeft?: number | null;
  isSurplus?: boolean;
}

export const MAX_MOBILE_CARD_SIGNALS = 3;

/**
 * Computes all applicable status/signal pills ordered by manager urgency:
 * Availability -> Trial / Contract -> Sharpness -> Form -> Status.
 */
export function buildAllPlayerCardSignals({
  player,
  isBanned = false,
  activeBanMatches = 0,
  hasOtherCompBan = false,
  isInjured = false,
  monthsLeft = null,
  isSurplus = false,
}: PlayerCardSignalInput): PlayerCardSignal[] {
  const signals: PlayerCardSignal[] = [];

  // 1. Availability (highest urgency)
  if (isBanned) {
    signals.push({
      id: 'banned',
      shortLabel: activeBanMatches > 0 ? `Ban ${activeBanMatches}m` : 'Banned',
      ariaLabel:
        activeBanMatches > 0
          ? `Suspended for ${activeBanMatches} matches`
          : 'Suspended for next match',
      tone: 'rose',
    });
  } else if (hasOtherCompBan) {
    signals.push({
      id: 'cup-ban',
      shortLabel: activeBanMatches > 0 ? `Cup ${activeBanMatches}m` : 'Cup Ban',
      ariaLabel: 'Suspended in another competition only — eligible next match',
      tone: 'amber',
    });
  }

  if (isInjured || player.status === 'Injured') {
    signals.push({
      id: 'injured',
      shortLabel: 'Inj',
      ariaLabel: 'Currently injured',
      tone: 'rose',
    });
  }

  // 2. Trialist isolation vs contract expiry urgency
  if (player.onTrial) {
    signals.push({
      id: 'trial',
      shortLabel: 'Trial',
      ariaLabel: 'On trial — not permanently contracted',
      tone: 'sky',
    });
  } else if (typeof monthsLeft === 'number' && Number.isFinite(monthsLeft)) {
    if (monthsLeft <= 6) {
      signals.push({
        id: 'contract-critical',
        shortLabel: `${Math.max(0, Math.round(monthsLeft))}m`,
        ariaLabel: `Contract expiring in ${Math.max(0, Math.round(monthsLeft))} months`,
        tone: 'rose',
      });
    } else if (monthsLeft <= 12) {
      signals.push({
        id: 'contract-warning',
        shortLabel: `${Math.round(monthsLeft)}m`,
        ariaLabel: `Contract expiring in ${Math.round(monthsLeft)} months`,
        tone: 'amber',
      });
    }
  }

  // 3. Match sharpness warning
  if (typeof player.sharpness === 'number' && player.sharpness > 0 && player.sharpness < 70) {
    signals.push({
      id: 'sharpness',
      shortLabel: `${Math.round(player.sharpness)}%`,
      ariaLabel: `Low match sharpness (${Math.round(player.sharpness)}%)`,
      tone: 'amber',
    });
  }

  // 4. Form momentum (requires >= 3 appearances)
  const numericApps = parseAppearanceCount(player.apps);
  if (
    numericApps >= 3 &&
    typeof player.rating === 'number' &&
    Number.isFinite(player.rating) &&
    player.rating > 0
  ) {
    if (player.rating >= 7.2) {
      signals.push({
        id: 'form-hot',
        shortLabel: `▲ ${player.rating.toFixed(2)}`,
        ariaLabel: `Hot form (${player.rating.toFixed(2)} average rating)`,
        tone: 'emerald',
      });
    } else if (player.rating <= 6.55) {
      signals.push({
        id: 'form-cold',
        shortLabel: `▼ ${player.rating.toFixed(2)}`,
        ariaLabel: `Cold form (${player.rating.toFixed(2)} average rating)`,
        tone: 'amber',
      });
    }
  }

  // 5. Secondary status tags if room remains
  if (player.onLoan) {
    signals.push({
      id: 'loan',
      shortLabel: 'Loan',
      ariaLabel: 'On loan',
      tone: 'sky',
    });
  } else if (isSurplus) {
    signals.push({
      id: 'surplus',
      shortLabel: 'Surplus',
      ariaLabel: 'Surplus to requirements',
      tone: 'rose',
    });
  }

  return signals;
}

/**
 * Computes up to 3 compact status/signal pills for MobilePlayerCard ordered by
 * manager urgency: Availability -> Trial / Contract -> Sharpness -> Form -> Status.
 */
export function buildPlayerCardSignals(
  input: PlayerCardSignalInput,
  options?: { maxSignals?: number },
): PlayerCardSignal[] {
  const limit = options?.maxSignals ?? MAX_MOBILE_CARD_SIGNALS;
  return buildAllPlayerCardSignals(input).slice(0, limit);
}
