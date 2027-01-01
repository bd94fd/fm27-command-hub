/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared Tailwind class helpers for Season Recap score bars and rating text
 * across `SeasonRecapAwardsCard` and `SeasonPlayerSpotlightPanel`.
 */

import type { SeasonGradeLetter } from './seasonRecapAwards';

export function getScoreBarColor(grade: SeasonGradeLetter): string {
  if (grade === 'S' || grade === 'A') return 'bg-emerald-400';
  if (grade === 'B') return 'bg-sky-400';
  if (grade === 'C') return 'bg-amber-400';
  return 'bg-rose-400';
}

export function getRatingTextClass(rating: number | null): string {
  if (rating === null) return 'text-slate-400';
  if (rating >= 7.15) return 'text-emerald-300';
  if (rating >= 6.85) return 'text-slate-100';
  return 'text-slate-400';
}
