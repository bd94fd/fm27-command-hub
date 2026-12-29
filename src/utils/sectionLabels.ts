/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Readable names for locations, used by the palette's recent list.
 */

import { defaultPanelForTab } from './navigationUrl';

export const FM_IMPORT_ACCEPT = '.fm,.json,image/*,.csv,.html,.htm,.rtf,.txt';

export const TECHNICAL_DETAILS_LABEL = 'Technical details';

export type ImportCoverage = 'none' | 'squad_view' | 'full_save';

export function resolveImportCoverage(options: {
  hasHydratedFmSave: boolean;
  playerCount: number;
  isDemoMode?: boolean;
}): ImportCoverage {
  if (options.hasHydratedFmSave) return 'full_save';
  if (options.isDemoMode) return 'none';
  if (options.playerCount > 0) return 'squad_view';
  return 'none';
}

export const CANONICAL_LABELS = {
  hub: 'Hub',
  tactics: 'Tactics',
  matches: 'Matches',
  squad: 'Squad',
  transfers: 'Transfers',
  analyst: 'Analyst',
  league: 'League',
  staff: 'Staff',
  finances: 'Finances',
  journey: 'Journey',
  diagnostics: 'Diagnostics',
  knowledgeBase: 'FM27 KB',
} as const;

/** The one action offered by an empty state. It opens the Hub, where the file is chosen. */
export const EMPTY_STATE_ACTION = `Open ${CANONICAL_LABELS.hub} to import`;

export const TAB_LABELS: Record<string, string> = {
  sync: CANONICAL_LABELS.hub,
  squad: CANONICAL_LABELS.squad,
  tactics: CANONICAL_LABELS.tactics,
  recruitment: CANONICAL_LABELS.transfers,
  matches: CANONICAL_LABELS.matches,
  staff: CANONICAL_LABELS.staff,
};

export const PANEL_LABELS: Record<string, string> = {
  analyst: CANONICAL_LABELS.analyst,
  league: CANONICAL_LABELS.league,
  finances: CANONICAL_LABELS.finances,
  journey: CANONICAL_LABELS.journey,
  quality: CANONICAL_LABELS.diagnostics,
  pitch: 'Pitch XI',
  prep: 'Match Prep',
  setpieces: 'Set Pieces',
  playbook: CANONICAL_LABELS.knowledgeBase,
  decisions: 'Contracts & Loans',
  shortlist: 'Shortlist',
  audit: 'Depth Audit',
  raids: 'Relegated Raids',
  table: 'Squad List',
  analytics: 'Analytics',
  compare: 'Compare',
  training: 'Training',
  progression: 'Progression',
  medical: 'Medical',
  matches: 'Match Log',
  trends: 'Trends & xG',
  directory: 'Directory',
  matrix: 'Matrix',
  chart: 'Org Chart',
  jobs: 'Job Market',
  targets: 'Hire Targets',
};

/** `Tactics · Match Prep`, or just the tab name for a default panel. */
export function sectionLabel(tab: string, panel?: string | null): string {
  const base = TAB_LABELS[tab] ?? 'Command Hub';
  if (!panel || panel === defaultPanelForTab(tab)) return base;
  const extra = PANEL_LABELS[panel];
  return extra ? `${base} · ${extra}` : base;
}

/** In-app href for a location, always starting at `?` so storage can validate it. */
export function sectionHref(tab: string, panel?: string | null): string {
  const params = new URLSearchParams();
  params.set('tab', tab);
  if (panel && panel !== defaultPanelForTab(tab)) params.set('panel', panel);
  return `?${params.toString()}`;
}
