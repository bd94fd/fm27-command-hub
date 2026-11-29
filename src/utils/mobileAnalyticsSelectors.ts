/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Pure selectors for Wave 9 mobile-first football analytics visuals (R85-R89).
 * Zero fake data, zero raw CA/PA, strict TypeScript, and shared formatters only.
 */

export type AnalyticsDeckTabId =
  | 'radar'
  | 'scatter'
  | 'xg'
  | 'depth';

export interface AnalyticsDeckTabOption {
  id: AnalyticsDeckTabId;
  label: string;
  shortLabel: string;
}

export const ANALYTICS_DECK_TABS: readonly AnalyticsDeckTabOption[] = [
  { id: 'radar', label: 'Radar & Pizza', shortLabel: 'Radar' },
  { id: 'scatter', label: 'Scatter Explorer', shortLabel: 'Scatter' },
  { id: 'xg', label: 'xG Momentum', shortLabel: 'xG Trend' },
  { id: 'depth', label: 'Depth & Planner', shortLabel: 'Depth' },
];

export function resolveInitialAnalyticsDeckTab(
  hasMatches: boolean
): AnalyticsDeckTabId {
  void hasMatches;
  return 'radar';
}
