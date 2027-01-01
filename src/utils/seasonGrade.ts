/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Zero-dependency leaf helper for 0–100 to S–F season/manager grade mapping.
 * Kept dependency-free so `seasonRecapAwards.ts` and `managerReportCard.ts`
 * can share one canonical grade mapper without crossing bundle boundaries.
 */

export type SeasonGradeLetter = 'S' | 'A' | 'B' | 'C' | 'D' | 'F';

export function mapScoreToSeasonGrade(score: number): SeasonGradeLetter {
  const clamped = Math.max(0, Math.min(100, Math.round(score)));
  if (clamped >= 88) return 'S';
  if (clamped >= 78) return 'A';
  if (clamped >= 68) return 'B';
  if (clamped >= 56) return 'C';
  if (clamped >= 44) return 'D';
  return 'F';
}
