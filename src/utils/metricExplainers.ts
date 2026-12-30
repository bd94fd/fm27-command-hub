/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Single source of truth for R130 plain-English metric explainers and the
 * Analyst reasoning level guide. Shared across tappable `?` popovers, the
 * Analyst level picker, and the Knowledge Base "How Ratings & Scores Work"
 * reference card. Zero raw CA/PA, zero fake data.
 */

import type { VerificationTier } from '../data/fm27KnowledgeBase';
import { getStatusBadgeClass, type SemanticTone } from '../design/statusTokens';
import { getTopMetaWeights, META_SCORE_PROVENANCE } from './metaScoreMetadata';

export type AnalystLevelId = 'fast_lite' | 'deep_high' | 'max_xhigh';

export const VERIFICATION_TIER_META: Readonly<
  Record<
    VerificationTier,
    {
      readonly label: string;
      readonly shortLabel: string;
      readonly tone: SemanticTone;
      readonly badgeClass: string;
    }
  >
> = {
  'developer-primary': {
    label: 'Developer Primary',
    shortLabel: 'Developer Primary',
    tone: 'positive',
    badgeClass: getStatusBadgeClass('positive'),
  },
  'reproducible-test': {
    label: 'Reproducible Test',
    shortLabel: 'Reproducible Test',
    tone: 'info',
    badgeClass: getStatusBadgeClass('info'),
  },
  'community-benchmark': {
    label: 'Community Benchmark',
    shortLabel: 'Community Benchmark',
    tone: 'info',
    badgeClass: getStatusBadgeClass('info'),
  },
  'personal-heuristic': {
    label: 'Personal Heuristic',
    shortLabel: 'Personal Heuristic',
    tone: 'warning',
    badgeClass: getStatusBadgeClass('warning'),
  },
};

function formatNaturalList(items: readonly string[]): string {
  if (items.length <= 1) return items[0] ?? '';
  return `${items.slice(0, -1).join(', ')}, and ${items[items.length - 1]}`;
}

const TOP_OUTFIELD_META_LIST = formatNaturalList(
  getTopMetaWeights(false, 5).map((entry) => entry.label),
);

export interface AnalystLevelOption {
  id: AnalystLevelId;
  label: string;
  speedLabel: string;
  shortSummary: string;
  detail: string;
  recommended?: boolean;
}

export const ANALYST_LEVEL_OPTIONS: readonly AnalystLevelOption[] = [
  {
    id: 'fast_lite',
    label: 'Fast Co-Pilot',
    speedLabel: '~6s',
    shortSummary: 'Quick checks, match facts & rapid follow-ups',
    detail:
      'Fastest reply (about 6 seconds). Best for quick lineup checks, player stat lookups, or short matchday questions.',
  },
  {
    id: 'deep_high',
    label: 'Deep Analyst',
    speedLabel: '~15–30s',
    shortSummary: 'Full tactical, squad & transfer reasoning',
    detail:
      'Balanced default (about 15 to 30 seconds). Connects your squad, tactics, match trends, and finances for match plans and transfer calls.',
    recommended: true,
  },
  {
    id: 'max_xhigh',
    label: 'Max Synthesis',
    speedLabel: '~35–45s',
    shortSummary: 'Deep multi-angle squad & window audits',
    detail:
      'Most thorough (about 35 to 45 seconds). Best for player-by-player squad re-evaluations, transfer window rebuilds, and multi-season reviews.',
  },
];

export function getAnalystLevelOption(mode: AnalystLevelId): AnalystLevelOption {
  return ANALYST_LEVEL_OPTIONS.find((opt) => opt.id === mode) ?? ANALYST_LEVEL_OPTIONS[1];
}

export type MetricExplainerId =
  | 'meta_score'
  | 'club_dna_fit'
  | 'role_fit_vs_stars'
  | 'durability'
  | 'xg_xa_pressures'
  | 'cash_runway'
  | 'three_tier_depth';

export interface MetricExplainerEntry {
  id: MetricExplainerId;
  title: string;
  short: string;
  howToRead: string;
  verificationTier?: VerificationTier;
  patchNote?: string;
}

export const METRIC_EXPLAINER_ORDER: readonly MetricExplainerId[] = [
  'meta_score',
  'club_dna_fit',
  'role_fit_vs_stars',
  'durability',
  'xg_xa_pressures',
  'cash_runway',
  'three_tier_depth',
] as const;

export const METRIC_EXPLAINERS: Readonly<Record<MetricExplainerId, MetricExplainerEntry>> = {
  meta_score: {
    id: 'meta_score',
    title: 'Meta Score',
    short: `Scores how well a player’s visible attributes match FM-Arena community weights (led by ${TOP_OUTFIELD_META_LIST}). Projected Pot estimates a player’s ceiling from their remaining star potential and age.`,
    howToRead:
      'Stays the same whatever tactic you pick. Treat it as a community benchmark alongside Role Fit and real form — never as a hidden ability number.',
    verificationTier: META_SCORE_PROVENANCE.metaWeights.verificationTier,
    patchNote: `${META_SCORE_PROVENANCE.metaWeights.patchStatus} · Pot: ${META_SCORE_PROVENANCE.projectedPotential.tierLabel}`,
  },
  club_dna_fit: {
    id: 'club_dna_fit',
    title: 'Club DNA Fit %',
    short:
      'Measures how closely a player fits your club’s four core playing pillars: physical intensity, technical security, tactical discipline, and aerial strength.',
    howToRead:
      '75%+ fits your core identity straight away; 60–74% works well in rotation; below 60% usually needs specific role cover.',
  },
  role_fit_vs_stars: {
    id: 'role_fit_vs_stars',
    title: 'Role Fit % vs Star Rating',
    short:
      'Role Fit % scores a player’s visible attributes for one specific FM27 In-Possession or Out-of-Possession role. Star Rating compares their overall standing against your current squad.',
    howToRead:
      'A 2.5★ player with 80% Role Fit often outperforms a 3.5★ player used out of role. Check both together when choosing starters or signings.',
  },
  durability: {
    id: 'durability',
    title: 'Durability',
    short:
      'Combines Stamina, Natural Fitness, and injury record to show how reliably a player handles back-to-back high-intensity matches.',
    howToRead:
      'Ironman and Reliable can start twice a week; Manage Load needs 62m/75m sub management; Fragile needs careful rotation.',
  },
  xg_xa_pressures: {
    id: 'xg_xa_pressures',
    title: 'xG, xA & Pressures',
    short:
      'Expected Goals (xG) and Expected Assists (xA) measure chance quality created; Pressures per 90 and % Won show how often an outfielder closes opponents down and forces a turnover.',
    howToRead:
      'Goals above xG signals clinical finishing; high Pressures with high % Won highlights who genuinely drives your press.',
  },
  cash_runway: {
    id: 'cash_runway',
    title: 'Cash Runway',
    short:
      'Estimates how many months your current bank balance will last at your recent monthly cash burn rate.',
    howToRead:
      'Shows Safe when cash is growing or comfortably positive, and Warning or Critical when monthly losses could drain your bank balance before season end.',
  },
  three_tier_depth: {
    id: 'three_tier_depth',
    title: '3-Tier Depth',
    short:
      'Checks every position for three layers: a First Choice starter, a reliable Backup, and a U22 Development prospect coming through.',
    howToRead:
      'Strong means all three layers are covered; Thin means one injury leaves you short; Gap flags a missing starter or backup.',
  },
};

export function getMetricExplainer(id: MetricExplainerId): MetricExplainerEntry {
  return METRIC_EXPLAINERS[id];
}

export function shouldAutoOpenRatingsGuide(query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return false;
  return /\b(rating|ratings|score|scores|meta|dna|role fit|star|stars|durability|runway|xg|xa|pressure|pressures|depth|analyst level|fast|deep|max)\b/.test(
    q,
  );
}
