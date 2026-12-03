/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * R145: Pure Shortlist quick-search filters and "Near Misses" finder.
 * Inspired by small-club FM27 scouting workflows (strictly read-only, zero raw CA/PA,
 * zero invented defaults). Surfaces Free Agents, Expiring <=12m targets, and closest
 * near-miss candidates with the exact filter each candidate missed on.
 */

import type { RecruitmentTarget } from '../types/fmSave';
import { isScoutTargetTracked } from '../services/fmStorage';
import type {
  ShortlistRecommendationTier,
  ShortlistTargetAdvice,
} from './shortlistAdviceEngine';
import type { ShortlistAgentQuoteMap } from './shortlistAgentQuotes';
import type { PositionBucketCode } from './transferAudit';

export type ShortlistFilterKey =
  | 'ALL'
  | 'ACTIONABLE'
  | 'FREE_AGENT'
  | 'EXPIRING_12M'
  | ShortlistRecommendationTier
  | 'LOAN'
  | 'PINNED';

export type ShortlistRelaxAction =
  | { kind: 'clear_pos'; label: string }
  | { kind: 'clear_tier'; label: string }
  | { kind: 'clear_search'; label: string };

export interface ShortlistNearMiss {
  item: ShortlistTargetAdvice;
  missedReasons: string[];
  relaxAction: ShortlistRelaxAction | null;
  hasSecondaryPositionCover: boolean;
  closenessScore: number;
}

export interface FindShortlistNearMissesOptions {
  allItems: ShortlistTargetAdvice[];
  matchedItems: ShortlistTargetAdvice[];
  tierFilter: ShortlistFilterKey;
  posFilter: string;
  search: string;
  trackedTargets: RecruitmentTarget[];
  agentQuotes?: ShortlistAgentQuoteMap;
  limit?: number;
}

const ADJACENT_BUCKETS: Record<PositionBucketCode, PositionBucketCode[]> = {
  GK: [],
  RB: ['LB', 'CB', 'W'],
  LB: ['RB', 'CB', 'W'],
  CB: ['RB', 'LB', 'DM'],
  DM: ['CM', 'CB'],
  CM: ['DM', 'AM'],
  AM: ['CM', 'W', 'ST'],
  W: ['AM', 'ST', 'RB', 'LB'],
  ST: ['W', 'AM'],
};

const BUCKET_RATING_KEYS: Record<PositionBucketCode, string[]> = {
  GK: ['gk'],
  RB: ['dr', 'wbr'],
  LB: ['dl', 'wbl'],
  CB: ['dc'],
  DM: ['dm'],
  CM: ['mc'],
  AM: ['amc'],
  W: ['aml', 'amr', 'ml', 'mr'],
  ST: ['st'],
};

const BUCKET_POSITION_PATTERNS: Record<PositionBucketCode, RegExp> = {
  GK: /\bGK\b/i,
  RB: /\b(DR|RB|WBR|RWB)\b/i,
  LB: /\b(DL|LB|WBL|LWB)\b/i,
  CB: /\b(DC|CB)\b/i,
  DM: /\bDM\b/i,
  CM: /\b(MC|CM)\b/i,
  AM: /\b(AMC|AM)\b/i,
  W: /\b(AML|AMR|ML|MR|LW|RW|W)\b/i,
  ST: /\b(ST|STC|CF)\b/i,
};

export function isShortlistFreeAgent(item: ShortlistTargetAdvice): boolean {
  return (
    item.target.isFreeAgent === true ||
    item.budget.dealRoute === 'free_agent'
  );
}

export function isShortlistExpiring12m(item: ShortlistTargetAdvice): boolean {
  if (isShortlistFreeAgent(item)) return false;
  if (item.budget.dealRoute === 'pre_contract') return true;
  const months = item.target.contractExpiryMonths;
  return Number.isFinite(months) && months > 0 && months <= 12;
}

export function matchesShortlistTierFilter(
  item: ShortlistTargetAdvice,
  tierFilter: ShortlistFilterKey,
  trackedTargets: RecruitmentTarget[]
): boolean {
  if (tierFilter === 'ALL') return true;
  if (tierFilter === 'ACTIONABLE') return item.isActionable;
  if (tierFilter === 'FREE_AGENT') return isShortlistFreeAgent(item);
  if (tierFilter === 'EXPIRING_12M') return isShortlistExpiring12m(item);
  if (tierFilter === 'LOAN') return item.budget.dealRoute === 'loan_option';
  if (tierFilter === 'PINNED') {
    return isScoutTargetTracked(trackedTargets, item.target);
  }
  return item.tier === tierFilter;
}

export function matchesShortlistSearch(
  item: ShortlistTargetAdvice,
  search: string
): boolean {
  const q = search.trim().toLowerCase();
  if (!q) return true;
  const hay = `${item.target.name} ${item.target.primaryPosition} ${item.target.currentClub || ''} ${item.character.personalityLabel} ${item.headline}`.toLowerCase();
  return hay.includes(q);
}

export function countShortlistQuickFilters(items: ShortlistTargetAdvice[]): {
  freeAgents: number;
  expiring12m: number;
} {
  let freeAgents = 0;
  let expiring12m = 0;
  for (const item of items) {
    if (isShortlistFreeAgent(item)) {
      freeAgents += 1;
    } else if (isShortlistExpiring12m(item)) {
      expiring12m += 1;
    }
  }
  return { freeAgents, expiring12m };
}

function hasSecondaryCoverForBucket(
  target: RecruitmentTarget,
  posFilter: string
): boolean {
  if (!(posFilter in BUCKET_RATING_KEYS)) return false;
  const bucket = posFilter as PositionBucketCode;
  const ratings = target.positionRatings;
  if (ratings) {
    for (const key of BUCKET_RATING_KEYS[bucket]) {
      const val = ratings[key] ?? ratings[key.toUpperCase()];
      if (typeof val === 'number' && val >= 12) return true;
    }
  }
  const secondary = target.secondaryPositions ?? [];
  const pattern = BUCKET_POSITION_PATTERNS[bucket];
  for (const pos of secondary) {
    if (pattern.test(pos)) return true;
  }
  return false;
}

function describeMissedTierFilter(
  item: ShortlistTargetAdvice,
  tierFilter: ShortlistFilterKey
): string {
  switch (tierFilter) {
    case 'ACTIONABLE':
      return item.budget.dealRoute === 'not_for_sale'
        ? 'Availability: Not For Sale'
        : `Budget Gate: ${item.tierLabel}`;
    case 'FREE_AGENT': {
      const club = item.target.currentClub || 'another club';
      const months = item.target.contractExpiryMonths;
      if (Number.isFinite(months) && months > 0) {
        return `Contract: ${months}m left at ${club}`;
      }
      return `Under contract at ${club}`;
    }
    case 'EXPIRING_12M': {
      if (isShortlistFreeAgent(item)) {
        return 'Already a Free Agent';
      }
      const months = item.target.contractExpiryMonths;
      if (Number.isFinite(months) && months > 12) {
        return `Contract: ${months}m left (filter: ≤12m)`;
      }
      return 'Contract expiry unknown in save';
    }
    case 'LOAN':
      return `Deal route: ${item.budget.feeLabel} (not loan)`;
    case 'direct_xi_upgrade':
      return `Tier: ${item.tierLabel} (not Direct XI)`;
    case 'PINNED':
      return 'Not pinned yet';
    default:
      return `Tier: ${item.tierLabel}`;
  }
}

function hasPartialSearchOverlap(
  item: ShortlistTargetAdvice,
  search: string
): boolean {
  const tokens = search
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter((t) => t.length >= 2);
  if (tokens.length === 0) return false;
  const hay = `${item.target.name} ${item.target.primaryPosition} ${item.target.currentClub || ''} ${item.character.personalityLabel} ${item.headline}`.toLowerCase();
  return tokens.some((tok) => hay.includes(tok));
}

export function findShortlistNearMisses(
  options: FindShortlistNearMissesOptions
): ShortlistNearMiss[] {
  const {
    allItems,
    matchedItems,
    tierFilter,
    posFilter,
    search,
    trackedTargets,
    agentQuotes = {},
    limit = 3,
  } = options;

  const trimmedSearch = search.trim();
  const hasTier = tierFilter !== 'ALL';
  const hasPos = posFilter !== 'ALL';
  const hasSearch = trimmedSearch.length > 0;
  const activeFilterCount =
    (hasTier ? 1 : 0) + (hasPos ? 1 : 0) + (hasSearch ? 1 : 0);

  if (activeFilterCount === 0 || matchedItems.length > 2) {
    return [];
  }

  const matchedIds = new Set(
    matchedItems.map((m) => String(m.target.uid || m.target.name))
  );

  const candidates: Array<ShortlistNearMiss & { missedCount: number }> = [];

  for (const item of allItems) {
    const key = String(item.target.uid || item.target.name);
    if (matchedIds.has(key)) continue;

    // Respect R142 Agent Quotes: never push targets who already said Not Interested.
    const quote = agentQuotes[String(item.target.uid)];
    if (quote?.interest === 'not_interested') continue;

    const missedReasons: string[] = [];
    let relaxAction: ShortlistRelaxAction | null = null;
    let hasSecondaryPositionCover = false;
    let proximityBonus = 0;

    if (hasTier && !matchesShortlistTierFilter(item, tierFilter, trackedTargets)) {
      missedReasons.push(describeMissedTierFilter(item, tierFilter));
      relaxAction = { kind: 'clear_tier', label: 'Show All Tiers' };
      if (
        tierFilter === 'EXPIRING_12M' &&
        !isShortlistFreeAgent(item) &&
        Number.isFinite(item.target.contractExpiryMonths) &&
        item.target.contractExpiryMonths > 12 &&
        item.target.contractExpiryMonths <= 24
      ) {
        proximityBonus += 18;
      } else if (
        tierFilter === 'FREE_AGENT' &&
        isShortlistExpiring12m(item)
      ) {
        proximityBonus += 18;
      } else if (
        tierFilter === 'direct_xi_upgrade' &&
        (item.tier === 'fills_gap_now' || item.tier === 'cheaper_squad_upgrade')
      ) {
        proximityBonus += 16;
      }
    }

    if (hasPos && item.bucketCode !== posFilter) {
      hasSecondaryPositionCover = hasSecondaryCoverForBucket(
        item.target,
        posFilter
      );
      if (hasSecondaryPositionCover) {
        missedReasons.push(
          `Position: ${item.bucketCode} (can cover ${posFilter})`
        );
        proximityBonus += 25;
      } else {
        missedReasons.push(`Position: ${item.bucketCode} (filter: ${posFilter})`);
        const adj = ADJACENT_BUCKETS[item.bucketCode] ?? [];
        if (adj.includes(posFilter as PositionBucketCode)) {
          proximityBonus += 10;
        }
      }
      relaxAction = { kind: 'clear_pos', label: 'All Pos' };
    }

    if (hasSearch && !matchesShortlistSearch(item, trimmedSearch)) {
      if (activeFilterCount === 1 && !hasPartialSearchOverlap(item, trimmedSearch)) {
        // Avoid dumping unrelated players when only a text search returned 0 hits.
        continue;
      }
      missedReasons.push(`Search: no match for "${trimmedSearch}"`);
      relaxAction = { kind: 'clear_search', label: 'Clear Search' };
    }

    if (missedReasons.length === 0) continue;

    // Strict near-miss rule: require missing exactly 1 active filter.
    if (missedReasons.length > 1) continue;

    const closenessScore =
      proximityBonus +
      (item.isActionable ? 15 : 0) +
      Math.round(item.priorityScore * 0.4) +
      Math.round(item.ipRoleFitPct * 0.2);

    candidates.push({
      item,
      missedReasons,
      relaxAction,
      hasSecondaryPositionCover,
      closenessScore,
      missedCount: missedReasons.length,
    });
  }

  candidates.sort((a, b) => {
    if (a.missedCount !== b.missedCount) return a.missedCount - b.missedCount;
    if (a.hasSecondaryPositionCover !== b.hasSecondaryPositionCover) {
      return a.hasSecondaryPositionCover ? -1 : 1;
    }
    if (a.closenessScore !== b.closenessScore) {
      return b.closenessScore - a.closenessScore;
    }
    return b.item.ipRoleFitPct - a.item.ipRoleFitPct;
  });

  return candidates.slice(0, limit).map(({ missedCount: _m, ...rest }) => rest);
}
