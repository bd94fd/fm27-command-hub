/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * R145 / R305: Pure Shortlist quick-search filters, multi-criteria numeric range,
 * dual-phase IP/OOP role fit, composable 47-attribute rules, and "Near Misses" finder.
 * Strictly read-only, zero raw CA/PA, zero invented defaults.
 */

import type { PlayerRecord } from '../types/fm27';
import type { ContractDetails, RecruitmentTarget } from '../types/fmSave';
import { isScoutTargetTracked } from '../services/fmStorage';
import { readStrictTargetAttribute } from './attributeValidity';
import { computeTouchlineAttributeFit } from './dualPhaseRoleEngine';
import type { RoleWeightOverridesMap } from './roleAttributeFit';
import {
  evaluateTargetEligibility,
  formatPassportFilterLabel,
  matchesPassportFilter,
  normalizePassportFilter,
  type FifaEligibilityContext,
  type ShortlistPassportFilter,
} from './fifaEligibility';
import { resolveTargetContractExpiryMonths } from './contractExpiryHelper';
import { parseFmPositionSet, type CanonicalFmPositionCode } from './fmPositionParser';
import {
  DEFAULT_CURRENCY_SYMBOL,
  formatClubMoney,
  formatWeeklyWage,
  type CurrencySymbol,
} from './formatting';
import {
  getAttributeFilterLabel,
  hasActiveNumericRange,
  isFiniteFilterNumber,
  matchesNumericRange,
  readPlayerAttributeValue,
  resolveTouchlineRoleDefinition,
  scorePlayerRoleFit,
  type AttributeFilterRule,
  type NumericRangeFilter,
  type PlayerAttributeFilterKey,
  type RoleMatchMode,
} from './playerFilterPredicates';
import { classifyExactPositionSlot } from './recruitmentHelpers';
import { isShortlistLoanCandidate } from './shortlistBidRealism';
import { resolveTargetExpectedWagePw } from './targetWagePrecedence';
import { readValidMarketValue, readValidTransferValue } from './valuationGuards';
import {
  mapExactSlotToBucketCode,
  type ShortlistRecommendationTier,
  type ShortlistTargetAdvice,
} from './shortlistAdviceEngine';
import {
  getShortlistUnavailableReason,
  isShortlistTargetUnavailableOrDismissed,
  type ShortlistAgentQuoteMap,
  type ShortlistUnavailableReason,
} from './shortlistAgentQuotes';
import type { PositionBucketCode } from './transferAudit';

export {
  getShortlistUnavailableReason,
  isShortlistTargetUnavailableOrDismissed,
  type FifaEligibilityContext,
  type ShortlistPassportFilter,
  type ShortlistUnavailableReason,
};

export type ShortlistFilterKey =
  | 'ALL'
  | 'ACTIONABLE'
  | 'PROVEN_PERFORMERS'
  | 'FREE_AGENT'
  | 'BOSMAN_6M'
  | 'EXPIRING_12M'
  | ShortlistRecommendationTier
  | 'LOAN'
  | 'PINNED';

export type ShortlistPreferredFootFilter = 'ALL' | 'Left' | 'Right' | 'Either';

export type ShortlistSigningRealismFilter = 'ALL' | 'LIKELY' | 'LIKELY_OR_POSSIBLE' | 'UNLIKELY';

export type ShortlistLoanRealismFilter =
  'ALL' | 'REALISTIC' | 'REALISTIC_OR_STRETCH' | 'HIDE_UNAVAILABLE';

export interface ShortlistNumericRangeFilters {
  age?: NumericRangeFilter;
  wage?: NumericRangeFilter;
  fee?: NumericRangeFilter;
  expiryMonths?: NumericRangeFilter;
  heightCm?: NumericRangeFilter;
  releaseClause?: NumericRangeFilter;
  minutes?: NumericRangeFilter;
  averageRating?: NumericRangeFilter;
}

export interface ShortlistAdvancedFilters {
  ranges: ShortlistNumericRangeFilters;
  ipRole: string;
  oopRole: string;
  roleMatchMode: RoleMatchMode;
  roleFitMinPct: number;
  attributeRules: AttributeFilterRule[];
  preferredFoot?: ShortlistPreferredFootFilter;
  nationality?: string;
  passportFilter?: ShortlistPassportFilter;
  hideForeignU18?: boolean;
  hideAgreedFutureTransfers?: boolean;
  hasReleaseClause?: boolean;
  signingRealism?: ShortlistSigningRealismFilter;
  loanRealism?: ShortlistLoanRealismFilter;
}

const RANGE_KEYS: ReadonlyArray<keyof ShortlistNumericRangeFilters> = [
  'age',
  'wage',
  'fee',
  'expiryMonths',
  'heightCm',
  'releaseClause',
  'minutes',
  'averageRating',
];

const EMPTY_RANGE: NumericRangeFilter = { min: null, max: null };

export const EMPTY_SHORTLIST_NUMERIC_RANGES: ShortlistNumericRangeFilters = {
  age: EMPTY_RANGE,
  wage: EMPTY_RANGE,
  fee: EMPTY_RANGE,
  expiryMonths: EMPTY_RANGE,
  heightCm: EMPTY_RANGE,
  releaseClause: EMPTY_RANGE,
  minutes: EMPTY_RANGE,
  averageRating: EMPTY_RANGE,
};

export const EMPTY_SHORTLIST_ADVANCED_FILTERS: ShortlistAdvancedFilters = {
  ranges: EMPTY_SHORTLIST_NUMERIC_RANGES,
  ipRole: 'ALL',
  oopRole: 'ALL',
  roleMatchMode: 'fit',
  roleFitMinPct: 75,
  attributeRules: [],
  preferredFoot: 'ALL',
  nationality: '',
  passportFilter: 'ALL',
  hideForeignU18: false,
  hideAgreedFutureTransfers: false,
  hasReleaseClause: false,
  signingRealism: 'ALL',
  loanRealism: 'ALL',
};

export type ShortlistRelaxAction =
  | { kind: 'clear_pos'; label: string }
  | { kind: 'clear_tier'; label: string }
  | { kind: 'clear_search'; label: string }
  | { kind: 'clear_range'; field: keyof ShortlistNumericRangeFilters; label: string }
  | { kind: 'clear_ip_role'; label: string }
  | { kind: 'clear_oop_role'; label: string }
  | { kind: 'clear_preferred_foot'; label: string }
  | { kind: 'clear_nationality'; label: string }
  | { kind: 'clear_passport_filter'; label: string }
  | { kind: 'clear_hide_foreign_u18'; label: string }
  | { kind: 'clear_hide_agreed_transfers'; label: string }
  | { kind: 'clear_has_release_clause'; label: string }
  | { kind: 'clear_signing_realism'; label: string }
  | { kind: 'clear_loan_realism'; label: string }
  | { kind: 'clear_attribute_rule'; ruleId: string; label: string };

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
  trackedTargetKeys?: ReadonlySet<string>;
  agentQuotes?: ShortlistAgentQuoteMap;
  advancedFilters?: ShortlistAdvancedFilters;
  ipRoleFitByKey?: ReadonlyMap<string, number>;
  oopRoleFitByKey?: ReadonlyMap<string, number>;
  eligibilityContext?: FifaEligibilityContext;
  currencySymbol?: CurrencySymbol;
  limit?: number;
}

export interface ShortlistRoleFitMaps {
  ipRoleFitByKey: Map<string, number>;
  oopRoleFitByKey: Map<string, number>;
}

export type ShortlistRoleFitFilters = Pick<
  ShortlistAdvancedFilters,
  'roleMatchMode' | 'ipRole' | 'oopRole'
>;

export function getShortlistItemFitKey(item: ShortlistTargetAdvice): string {
  return item.target.uid !== 0 ? String(item.target.uid) : item.target.name;
}

export function readShortlistAge(item: ShortlistTargetAdvice): number | null {
  const age = item.target.age;
  return isFiniteFilterNumber(age) && age > 0 ? age : null;
}

export function readShortlistWagePw(item: ShortlistTargetAdvice): number | null {
  if (isFiniteFilterNumber(item.budget.expectedWagePw) && item.budget.expectedWagePw > 0) {
    return item.budget.expectedWagePw;
  }
  return resolveTargetExpectedWagePw(item.target);
}

export function readShortlistEstimatedFee(item: ShortlistTargetAdvice): number | null {
  if (item.budget.dealRoute === 'free_agent' || item.target.isFreeAgent) return 0;
  if (isFiniteFilterNumber(item.budget.estimatedFee) && item.budget.estimatedFee >= 0) {
    return item.budget.estimatedFee;
  }
  const validTransferVal = readValidTransferValue(item.target);
  if (validTransferVal !== null) {
    return validTransferVal;
  }
  return null;
}

export function readShortlistExpiryMonths(item: ShortlistTargetAdvice): number | null {
  if (isShortlistFreeAgent(item)) return 0;
  return resolveTargetContractExpiryMonths(item.target);
}

export function readShortlistPreferredFoot(
  item: ShortlistTargetAdvice,
): 'Left' | 'Right' | 'Either' | null {
  const foot = item.target.preferredFoot;
  if (foot === 'Left' || foot === 'Right' || foot === 'Either') return foot;
  return null;
}

export function readShortlistHeightCm(item: ShortlistTargetAdvice): number | null {
  const height = item.target.heightCm;
  return isFiniteFilterNumber(height) && height > 0 ? height : null;
}

export function readShortlistNationality(item: ShortlistTargetAdvice): string | null {
  const raw = typeof item.target.nationality === 'string' ? item.target.nationality.trim() : '';
  return raw.length > 0 ? raw : null;
}

export function readMinReleaseClause(contractDetails?: ContractDetails | null): number | null {
  const clauses = (contractDetails?.releaseClauses || [])
    .filter(
      (rc) =>
        isFiniteFilterNumber(rc.amount) &&
        rc.amount > 0 &&
        /minimum|release|relegation/i.test(rc.type || ''),
    )
    .map((rc) => rc.amount)
    .sort((a, b) => a - b);
  return clauses.length > 0 ? clauses[0] : null;
}

export function readShortlistReleaseClause(item: ShortlistTargetAdvice): number | null {
  return readMinReleaseClause(item.target.contractDetails);
}

export function readShortlistMinutes(item: ShortlistTargetAdvice): number | null {
  const mins = item.target.seasonStats?.minutes;
  return isFiniteFilterNumber(mins) && mins >= 0 ? mins : null;
}

export function readShortlistAverageRating(item: ShortlistTargetAdvice): number | null {
  const rating = item.target.seasonStats?.averageRating;
  return isFiniteFilterNumber(rating) && rating > 0 ? rating : null;
}

export function isShortlistProvenPerformer(item: ShortlistTargetAdvice): boolean {
  const mins = readShortlistMinutes(item);
  const rating = readShortlistAverageRating(item);
  return mins !== null && mins >= 900 && rating !== null && rating >= 7.0;
}

function normalizeSigningRealismFilter(
  realism?: ShortlistSigningRealismFilter,
): ShortlistSigningRealismFilter {
  if (realism === 'LIKELY' || realism === 'LIKELY_OR_POSSIBLE' || realism === 'UNLIKELY') {
    return realism;
  }
  return 'ALL';
}

function matchesSigningRealismFilter(
  item: ShortlistTargetAdvice,
  filter?: ShortlistSigningRealismFilter,
): boolean {
  const normalized = normalizeSigningRealismFilter(filter);
  if (normalized === 'ALL') return true;
  const verdict = item.willingness?.verdict ?? 'Unknown';
  if (normalized === 'LIKELY') return verdict === 'Likely';
  if (normalized === 'LIKELY_OR_POSSIBLE') return verdict === 'Likely' || verdict === 'Possible';
  return verdict === 'Unlikely';
}

function formatSigningRealismFilterLabel(filter: ShortlistSigningRealismFilter): string {
  if (filter === 'LIKELY') return 'Likely';
  if (filter === 'LIKELY_OR_POSSIBLE') return 'Likely + Possible';
  if (filter === 'UNLIKELY') return 'Unlikely';
  return 'All';
}

function normalizeLoanRealismFilter(
  realism?: ShortlistLoanRealismFilter,
): ShortlistLoanRealismFilter {
  if (
    realism === 'REALISTIC' ||
    realism === 'REALISTIC_OR_STRETCH' ||
    realism === 'HIDE_UNAVAILABLE'
  ) {
    return realism;
  }
  return 'ALL';
}

function matchesLoanRealismFilter(
  item: ShortlistTargetAdvice,
  filter?: ShortlistLoanRealismFilter,
): boolean {
  const normalized = normalizeLoanRealismFilter(filter);
  if (normalized === 'ALL') return true;
  const verdict = item.loanRealism?.verdict ?? null;
  if (verdict === null) return false;
  if (normalized === 'REALISTIC') return verdict === 'Realistic';
  if (normalized === 'REALISTIC_OR_STRETCH') {
    return verdict === 'Realistic' || verdict === 'Stretch';
  }
  return verdict !== 'Unavailable';
}

function formatLoanRealismFilterLabel(filter: ShortlistLoanRealismFilter): string {
  if (filter === 'REALISTIC') return 'Realistic Only';
  if (filter === 'REALISTIC_OR_STRETCH') return 'Realistic + Stretch';
  if (filter === 'HIDE_UNAVAILABLE') return 'Hide Unavailable';
  return 'All';
}

function normalizePreferredFootFilter(
  foot?: ShortlistPreferredFootFilter,
): ShortlistPreferredFootFilter {
  if (foot === 'Left' || foot === 'Right' || foot === 'Either') return foot;
  return 'ALL';
}

function matchesPreferredFoot(
  actual: 'Left' | 'Right' | 'Either' | null,
  filter?: ShortlistPreferredFootFilter,
): boolean {
  const normalized = normalizePreferredFootFilter(filter);
  if (normalized === 'ALL') return true;
  if (actual === null) return false;
  return actual === normalized;
}

function normalizeNationalityFilter(nationality?: string): string {
  return typeof nationality === 'string' ? nationality.trim().toLowerCase() : '';
}

function matchesNationalityFilter(
  actual: string | null,
  normalizedFilter: string,
  secondary?: string | null,
): boolean {
  if (!normalizedFilter) return true;
  if (actual && actual.toLowerCase().includes(normalizedFilter)) return true;
  if (secondary && secondary.trim().toLowerCase().includes(normalizedFilter)) return true;
  return false;
}

/**
 * Reads an attribute value from a shortlisted target without inventing defaults.
 * Imported scouting views omit missing attributes cleanly (returning null) instead
 * of falling back to syntheticPlayer's padded defaults.
 */
export function readShortlistTargetAttribute(
  item: ShortlistTargetAdvice,
  key: PlayerAttributeFilterKey,
): number | null {
  const attrKey = key.startsWith('attr_') ? key.slice(5) : key;
  const direct = readStrictTargetAttribute(item.target.attributes, attrKey);
  if (direct !== null) return direct;
  if (item.target.shortlistOrigin === 'scouting_view_import') {
    return null;
  }
  return readStrictTargetAttribute(item.syntheticPlayer?.attributes, attrKey);
}

export function countActiveShortlistAdvancedFilters(filters?: ShortlistAdvancedFilters): number {
  if (!filters) return 0;
  let count = 0;
  for (const key of RANGE_KEYS) {
    if (hasActiveNumericRange(filters.ranges[key])) count += 1;
  }
  if (normalizePreferredFootFilter(filters.preferredFoot) !== 'ALL') count += 1;
  if (normalizeNationalityFilter(filters.nationality).length > 0) count += 1;
  if (normalizePassportFilter(filters.passportFilter) !== 'ALL') count += 1;
  if (filters.hideForeignU18 === true) count += 1;
  if (filters.hideAgreedFutureTransfers === true) count += 1;
  if (filters.hasReleaseClause === true) count += 1;
  if (normalizeSigningRealismFilter(filters.signingRealism) !== 'ALL') count += 1;
  if (normalizeLoanRealismFilter(filters.loanRealism) !== 'ALL') count += 1;
  if (filters.ipRole && filters.ipRole !== 'ALL') count += 1;
  if (filters.oopRole && filters.oopRole !== 'ALL') count += 1;
  for (const rule of filters.attributeRules) {
    if (hasActiveNumericRange(rule)) count += 1;
  }
  return count;
}

export function computeShortlistRoleFitMaps(
  items: readonly ShortlistTargetAdvice[],
  customPlayers: readonly PlayerRecord[],
  filters: ShortlistRoleFitFilters,
  customRoleWeights?: RoleWeightOverridesMap | null,
): ShortlistRoleFitMaps {
  const ipRoleFitByKey = new Map<string, number>();
  const oopRoleFitByKey = new Map<string, number>();
  if (filters.roleMatchMode !== 'fit') {
    return { ipRoleFitByKey, oopRoleFitByKey };
  }
  const activeIp = filters.ipRole && filters.ipRole !== 'ALL' ? filters.ipRole.trim() : '';
  const activeOop = filters.oopRole && filters.oopRole !== 'ALL' ? filters.oopRole.trim() : '';
  if (!activeIp && !activeOop) {
    return { ipRoleFitByKey, oopRoleFitByKey };
  }

  const ipRoleDef = activeIp ? resolveTouchlineRoleDefinition(activeIp, 'in') : undefined;
  const oopRoleDef = activeOop ? resolveTouchlineRoleDefinition(activeOop, 'out') : undefined;
  if (!ipRoleDef && !oopRoleDef) {
    return { ipRoleFitByKey, oopRoleFitByKey };
  }

  const recordFits = (key: string, attrs: PlayerRecord['attributes']) => {
    if (ipRoleDef) {
      const fit = computeTouchlineAttributeFit(ipRoleDef, attrs, customRoleWeights);
      if (fit !== null && Number.isFinite(fit)) ipRoleFitByKey.set(key, fit);
    }
    if (oopRoleDef) {
      const fit = computeTouchlineAttributeFit(oopRoleDef, attrs, customRoleWeights);
      if (fit !== null && Number.isFinite(fit)) oopRoleFitByKey.set(key, fit);
    }
  };

  for (const item of items) {
    recordFits(getShortlistItemFitKey(item), item.syntheticPlayer.attributes);
  }
  for (const player of customPlayers) {
    recordFits(`player:${player.id}`, player.attributes);
  }

  return { ipRoleFitByKey, oopRoleFitByKey };
}

function getTargetRoleFit(
  item: ShortlistTargetAdvice,
  roleName: string,
  phase: 'in' | 'out',
  fitMap?: ReadonlyMap<string, number>,
): number | null {
  const key = getShortlistItemFitKey(item);
  if (fitMap && fitMap.has(key)) {
    return fitMap.get(key) ?? null;
  }
  return scorePlayerRoleFit(item.syntheticPlayer, roleName, phase);
}

const SHORTLIST_RANGE_READERS: ReadonlyArray<
  readonly [keyof ShortlistNumericRangeFilters, (item: ShortlistTargetAdvice) => number | null]
> = [
  ['age', readShortlistAge],
  ['wage', readShortlistWagePw],
  ['fee', readShortlistEstimatedFee],
  ['expiryMonths', readShortlistExpiryMonths],
  ['heightCm', readShortlistHeightCm],
  ['minutes', readShortlistMinutes],
  ['averageRating', readShortlistAverageRating],
];

function matchesRoleOption(
  activeRole: string,
  roleMatchMode: RoleMatchMode,
  minFit: number,
  bestRole: string,
  getFit: () => number | null,
): boolean {
  if (!activeRole) return true;
  if (roleMatchMode === 'fit') {
    const fit = getFit();
    return fit !== null && fit >= minFit;
  }
  return bestRole.trim().toLowerCase() === activeRole.toLowerCase();
}

export function matchesShortlistAdvancedFilters(
  item: ShortlistTargetAdvice,
  filters?: ShortlistAdvancedFilters,
  fitMaps?: Partial<ShortlistRoleFitMaps>,
  eligibilityContext?: FifaEligibilityContext,
): boolean {
  if (!filters) return true;
  const { ranges } = filters;

  for (const [key, readVal] of SHORTLIST_RANGE_READERS) {
    const range = ranges[key];
    if (hasActiveNumericRange(range) && !matchesNumericRange(readVal(item), range)) {
      return false;
    }
  }
  const activeReleaseClauseRange = hasActiveNumericRange(ranges.releaseClause);
  if (filters.hasReleaseClause === true || activeReleaseClauseRange) {
    const clause = readShortlistReleaseClause(item);
    if (filters.hasReleaseClause === true && clause === null) {
      return false;
    }
    if (activeReleaseClauseRange && !matchesNumericRange(clause, ranges.releaseClause)) {
      return false;
    }
  }
  if (!matchesPreferredFoot(readShortlistPreferredFoot(item), filters.preferredFoot)) {
    return false;
  }
  const activeNationality = normalizeNationalityFilter(filters.nationality);
  if (
    activeNationality &&
    !matchesNationalityFilter(
      readShortlistNationality(item),
      activeNationality,
      item.target.secondNationality,
    )
  ) {
    return false;
  }
  const activePassportFilter = normalizePassportFilter(filters.passportFilter);
  if (activePassportFilter !== 'ALL' || filters.hideForeignU18 === true) {
    const eligibility = evaluateTargetEligibility(item.target, eligibilityContext);
    if (
      activePassportFilter !== 'ALL' &&
      !matchesPassportFilter(eligibility, activePassportFilter)
    ) {
      return false;
    }
    if (filters.hideForeignU18 === true && eligibility.isBlockedForeignU18) {
      return false;
    }
  }
  if (filters.hideAgreedFutureTransfers === true && item.target.hasAgreedFutureTransfer === true) {
    return false;
  }
  if (!matchesSigningRealismFilter(item, filters.signingRealism)) {
    return false;
  }
  if (!matchesLoanRealismFilter(item, filters.loanRealism)) {
    return false;
  }

  const activeIp = filters.ipRole && filters.ipRole !== 'ALL' ? filters.ipRole.trim() : '';
  const activeOop = filters.oopRole && filters.oopRole !== 'ALL' ? filters.oopRole.trim() : '';
  const minFit = isFiniteFilterNumber(filters.roleFitMinPct) ? filters.roleFitMinPct : 75;

  if (
    !matchesRoleOption(activeIp, filters.roleMatchMode, minFit, item.bestIpRole, () =>
      getTargetRoleFit(item, activeIp, 'in', fitMaps?.ipRoleFitByKey),
    ) ||
    !matchesRoleOption(activeOop, filters.roleMatchMode, minFit, item.bestOopRole, () =>
      getTargetRoleFit(item, activeOop, 'out', fitMaps?.oopRoleFitByKey),
    )
  ) {
    return false;
  }

  for (const rule of filters.attributeRules) {
    if (!hasActiveNumericRange(rule)) continue;
    const val = readShortlistTargetAttribute(item, rule.key);
    if (!matchesNumericRange(val, rule)) return false;
  }

  return true;
}

const CUSTOM_PLAYER_RANGE_READERS: ReadonlyArray<
  readonly [keyof ShortlistNumericRangeFilters, (p: PlayerRecord) => number | null]
> = [
  ['age', (p) => (isFiniteFilterNumber(p.age) && p.age > 0 ? p.age : null)],
  ['wage', (p) => (isFiniteFilterNumber(p.wagePw) && p.wagePw > 0 ? p.wagePw : null)],
  ['fee', (p) => readValidMarketValue(p)],
  [
    'expiryMonths',
    (p) =>
      isFiniteFilterNumber(p.contractExpiryMonths) && p.contractExpiryMonths > 0
        ? p.contractExpiryMonths
        : null,
  ],
  ['heightCm', (p) => (isFiniteFilterNumber(p.heightCm) && p.heightCm > 0 ? p.heightCm : null)],
  ['minutes', (p) => (isFiniteFilterNumber(p.minutes) && p.minutes >= 0 ? p.minutes : null)],
  ['averageRating', (p) => (isFiniteFilterNumber(p.rating) && p.rating > 0 ? p.rating : null)],
];

export function matchesCustomPlayerFilters(
  player: PlayerRecord,
  options: {
    posFilter: string;
    search: string;
    normalizedSearch?: string;
    advancedFilters?: ShortlistAdvancedFilters;
    fitMaps?: Partial<ShortlistRoleFitMaps>;
  },
): boolean {
  const { posFilter, search, advancedFilters, fitMaps } = options;
  const query =
    options.normalizedSearch !== undefined
      ? options.normalizedSearch
      : normalizeShortlistSearchQuery(search);

  if (posFilter !== 'ALL') {
    const bucket = mapExactSlotToBucketCode(classifyExactPositionSlot(player.position));
    if (bucket !== posFilter) return false;
  }

  if (query) {
    const haystack = [
      player.name,
      player.position,
      player.ipRole,
      player.oopRole,
      player.personality,
      player.nation,
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    if (!haystack.includes(query)) return false;
  }

  if (!advancedFilters) return true;
  const { ranges } = advancedFilters;

  for (const [key, readVal] of CUSTOM_PLAYER_RANGE_READERS) {
    const range = ranges[key];
    if (hasActiveNumericRange(range) && !matchesNumericRange(readVal(player), range)) {
      return false;
    }
  }

  const activeReleaseClauseRange = hasActiveNumericRange(ranges.releaseClause);
  if (advancedFilters.hasReleaseClause === true || activeReleaseClauseRange) {
    const clause = readMinReleaseClause(player.contractDetails);
    if (advancedFilters.hasReleaseClause === true && clause === null) {
      return false;
    }
    if (activeReleaseClauseRange && !matchesNumericRange(clause, ranges.releaseClause)) {
      return false;
    }
  }

  const playerFoot =
    player.preferredFoot === 'Left' ||
    player.preferredFoot === 'Right' ||
    player.preferredFoot === 'Either'
      ? player.preferredFoot
      : null;
  if (!matchesPreferredFoot(playerFoot, advancedFilters.preferredFoot)) {
    return false;
  }

  const activeNationality = normalizeNationalityFilter(advancedFilters.nationality);
  if (activeNationality) {
    const playerNation = typeof player.nation === 'string' ? player.nation.trim() : '';
    if (!matchesNationalityFilter(playerNation || null, activeNationality)) {
      return false;
    }
  }

  const activeIp =
    advancedFilters.ipRole && advancedFilters.ipRole !== 'ALL' ? advancedFilters.ipRole.trim() : '';
  const activeOop =
    advancedFilters.oopRole && advancedFilters.oopRole !== 'ALL'
      ? advancedFilters.oopRole.trim()
      : '';
  const minFit = isFiniteFilterNumber(advancedFilters.roleFitMinPct)
    ? advancedFilters.roleFitMinPct
    : 75;

  if (
    !matchesRoleOption(activeIp, advancedFilters.roleMatchMode, minFit, player.ipRole || '', () => {
      const cached = fitMaps?.ipRoleFitByKey?.get(`player:${player.id}`);
      return cached !== undefined ? cached : scorePlayerRoleFit(player, activeIp, 'in');
    }) ||
    !matchesRoleOption(
      activeOop,
      advancedFilters.roleMatchMode,
      minFit,
      player.oopRole || '',
      () => {
        const cached = fitMaps?.oopRoleFitByKey?.get(`player:${player.id}`);
        return cached !== undefined ? cached : scorePlayerRoleFit(player, activeOop, 'out');
      },
    )
  ) {
    return false;
  }

  for (const rule of advancedFilters.attributeRules) {
    if (!hasActiveNumericRange(rule)) continue;
    const val = readPlayerAttributeValue(player.attributes, rule.key);
    if (!matchesNumericRange(val, rule)) return false;
  }

  return true;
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

const BUCKET_CANONICAL_CODES: Record<PositionBucketCode, readonly CanonicalFmPositionCode[]> = {
  GK: ['GK'],
  RB: ['DR', 'WBR'],
  LB: ['DL', 'WBL'],
  CB: ['DC'],
  DM: ['DM'],
  CM: ['MC'],
  AM: ['AMC'],
  W: ['AML', 'AMR', 'ML', 'MR'],
  ST: ['ST'],
};

export function isShortlistFreeAgent(item: ShortlistTargetAdvice): boolean {
  return item.target.isFreeAgent === true || item.budget.dealRoute === 'free_agent';
}

export function isShortlistBosman6m(item: ShortlistTargetAdvice): boolean {
  if (isShortlistFreeAgent(item)) return false;
  const months = resolveTargetContractExpiryMonths(item.target);
  return months !== null && months > 0 && months <= 6;
}

export function isShortlistExpiring12m(item: ShortlistTargetAdvice): boolean {
  if (isShortlistFreeAgent(item)) return false;
  if (item.budget.dealRoute === 'pre_contract') return true;
  const months = resolveTargetContractExpiryMonths(item.target);
  return months !== null && months > 0 && months <= 12;
}

export function buildTrackedTargetKeySet(
  targets: readonly Pick<RecruitmentTarget, 'uid' | 'name'>[],
): Set<string> {
  const keys = new Set<string>();
  for (const t of targets) {
    if (typeof t.uid === 'number' && t.uid > 0) {
      keys.add(`uid:${t.uid}`);
    }
    keys.add(`name:${t.name.trim().toLowerCase()}`);
  }
  return keys;
}

export function isScoutTargetTrackedInSet(
  trackedKeys: ReadonlySet<string>,
  target: Pick<RecruitmentTarget, 'uid' | 'name'>,
): boolean {
  if (typeof target.uid === 'number' && target.uid > 0 && trackedKeys.has(`uid:${target.uid}`)) {
    return true;
  }
  return trackedKeys.has(`name:${target.name.trim().toLowerCase()}`);
}

export interface HiddenSearchMatchSummary {
  totalHiddenMatches: number;
  agreedTransferMatches: number;
  unavailableOrDismissedMatches: number;
}

/**
 * Count shortlist items matching a non-empty search query that are currently hidden by
 * agreed-future-transfer or availability/dismissed filters so the results bar can offer
 * one-click search recovery ("Show them").
 */
export function countHiddenSearchMatches(
  allItems: readonly ShortlistTargetAdvice[],
  search: string,
  options: {
    hideAgreedFutureTransfers: boolean;
    hideUnavailableOrDismissed: boolean;
    isUnavailableOrDismissed: (item: ShortlistTargetAdvice) => boolean;
  },
): HiddenSearchMatchSummary {
  if (!options.hideAgreedFutureTransfers && !options.hideUnavailableOrDismissed) {
    return {
      totalHiddenMatches: 0,
      agreedTransferMatches: 0,
      unavailableOrDismissedMatches: 0,
    };
  }
  const normalized = normalizeShortlistSearchQuery(search);
  if (!normalized) {
    return {
      totalHiddenMatches: 0,
      agreedTransferMatches: 0,
      unavailableOrDismissedMatches: 0,
    };
  }
  let totalHiddenMatches = 0;
  let agreedTransferMatches = 0;
  let unavailableOrDismissedMatches = 0;

  for (const item of allItems) {
    const hiddenByAgreed =
      options.hideAgreedFutureTransfers && item.target.hasAgreedFutureTransfer === true;
    const hiddenByAvailability =
      options.hideUnavailableOrDismissed && options.isUnavailableOrDismissed(item);
    if (!hiddenByAgreed && !hiddenByAvailability) continue;
    if (!matchesShortlistSearch(item, search, normalized)) continue;
    totalHiddenMatches += 1;
    if (hiddenByAgreed) agreedTransferMatches += 1;
    if (hiddenByAvailability) unavailableOrDismissedMatches += 1;
  }

  return {
    totalHiddenMatches,
    agreedTransferMatches,
    unavailableOrDismissedMatches,
  };
}

export function normalizeShortlistSearchQuery(search: string): string {
  return search.trim().toLowerCase();
}

const SHORTLIST_SEARCH_HAYSTACK_CACHE = new WeakMap<ShortlistTargetAdvice, string>();

export function buildShortlistSearchHaystack(item: ShortlistTargetAdvice): string {
  const cached = SHORTLIST_SEARCH_HAYSTACK_CACHE.get(item);
  if (cached !== undefined) return cached;
  const haystack =
    `${item.target.name} ${item.target.primaryPosition} ${item.target.currentClub || ''} ${item.target.nationality || ''} ${item.target.secondNationality || ''} ${item.character.personalityLabel} ${item.headline}`.toLowerCase();
  SHORTLIST_SEARCH_HAYSTACK_CACHE.set(item, haystack);
  return haystack;
}

export function matchesShortlistTierFilter(
  item: ShortlistTargetAdvice,
  tierFilter: ShortlistFilterKey,
  trackedTargets: RecruitmentTarget[],
  trackedTargetKeys?: ReadonlySet<string>,
): boolean {
  if (tierFilter === 'ALL') return true;
  if (tierFilter === 'ACTIONABLE') return item.isActionable;
  if (tierFilter === 'PROVEN_PERFORMERS') return isShortlistProvenPerformer(item);
  if (tierFilter === 'FREE_AGENT') return isShortlistFreeAgent(item);
  if (tierFilter === 'BOSMAN_6M') return isShortlistBosman6m(item);
  if (tierFilter === 'EXPIRING_12M') return isShortlistExpiring12m(item);
  if (tierFilter === 'LOAN') return isShortlistLoanCandidate(item);
  if (tierFilter === 'PINNED') {
    return trackedTargetKeys
      ? isScoutTargetTrackedInSet(trackedTargetKeys, item.target)
      : isScoutTargetTracked(trackedTargets, item.target);
  }
  return item.tier === tierFilter;
}

export function matchesShortlistSearch(
  item: ShortlistTargetAdvice,
  search: string,
  preNormalizedQuery?: string,
): boolean {
  const q =
    preNormalizedQuery !== undefined ? preNormalizedQuery : normalizeShortlistSearchQuery(search);
  if (!q) return true;
  return buildShortlistSearchHaystack(item).includes(q);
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

export function countShortlistProvenPerformers(items: ShortlistTargetAdvice[]): number {
  let count = 0;
  for (const item of items) {
    const ss = item.target.seasonStats;
    if (ss && ss.minutes >= 900 && ss.averageRating !== null && ss.averageRating >= 7.0) {
      count += 1;
    }
  }
  return count;
}

export function countShortlistBosman6m(items: ShortlistTargetAdvice[]): number {
  let bosman6m = 0;
  for (const item of items) {
    if (!isShortlistFreeAgent(item) && isShortlistBosman6m(item)) {
      bosman6m += 1;
    }
  }
  return bosman6m;
}

function hasSecondaryCoverForBucket(target: RecruitmentTarget, posFilter: string): boolean {
  if (!(posFilter in BUCKET_CANONICAL_CODES)) return false;
  const bucketCodes = BUCKET_CANONICAL_CODES[posFilter as PositionBucketCode];
  const ratings = target.positionRatings;
  if (ratings) {
    for (const code of bucketCodes) {
      const val = ratings[code.toLowerCase()] ?? ratings[code];
      if (typeof val === 'number' && val >= 12) return true;
    }
  }
  for (const pos of target.secondaryPositions ?? []) {
    const parsed = parseFmPositionSet(pos);
    for (const code of bucketCodes) {
      if (parsed.has(code)) return true;
    }
  }
  return false;
}

function describeMissedTierFilter(
  item: ShortlistTargetAdvice,
  tierFilter: ShortlistFilterKey,
): string {
  switch (tierFilter) {
    case 'ACTIONABLE':
      return item.budget.dealRoute === 'not_for_sale'
        ? 'Availability: Not For Sale'
        : `Budget Gate: ${item.tierLabel}`;
    case 'PROVEN_PERFORMERS': {
      const mins = readShortlistMinutes(item);
      const rating = readShortlistAverageRating(item);
      if (mins === null || rating === null) {
        return 'Season Stats: unavailable (needs ≥900m & ≥7.00 rating)';
      }
      return `Season Output: ${mins.toLocaleString()}m, ${rating.toFixed(2)} avg (needs ≥900m & ≥7.00)`;
    }
    case 'FREE_AGENT': {
      const club = item.target.currentClub || 'another club';
      const months = resolveTargetContractExpiryMonths(item.target);
      if (months !== null && months > 0) {
        return `Contract: ${months}m left at ${club}`;
      }
      return `Under contract at ${club}`;
    }
    case 'BOSMAN_6M':
    case 'EXPIRING_12M': {
      if (isShortlistFreeAgent(item)) return 'Already a Free Agent';
      const limit = tierFilter === 'BOSMAN_6M' ? 6 : 12;
      const months = resolveTargetContractExpiryMonths(item.target);
      if (months !== null && months > limit) {
        return `Contract: ${months}m left (filter: ≤${limit}m)`;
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

function hasPartialSearchOverlapInHaystack(haystack: string, tokens: readonly string[]): boolean {
  if (tokens.length === 0) return false;
  return tokens.some((tok) => haystack.includes(tok));
}

function formatRangeBoundSummary(
  range: NumericRangeFilter,
  formatVal: (val: number) => string,
): string {
  const hasMin = isFiniteFilterNumber(range.min);
  const hasMax = isFiniteFilterNumber(range.max);
  if (hasMin && hasMax) return `${formatVal(range.min!)}–${formatVal(range.max!)}`;
  if (hasMin) return `≥${formatVal(range.min!)}`;
  if (hasMax) return `≤${formatVal(range.max!)}`;
  return '';
}

function describeRangeMiss(
  fieldLabel: string,
  actual: number | null,
  range: NumericRangeFilter,
  formatVal: (val: number) => string,
): string {
  const boundText = formatRangeBoundSummary(range, formatVal);
  if (actual === null) {
    return `${fieldLabel}: unset (filter: ${boundText})`;
  }
  return `${fieldLabel}: ${formatVal(actual)} (filter: ${boundText})`;
}

function computeRangeProximityBonus(
  actual: number | null,
  range: NumericRangeFilter,
  nearDelta: number,
): number {
  if (actual === null) return 0;
  if (isFiniteFilterNumber(range.min) && actual < range.min) {
    return range.min - actual <= nearDelta ? 18 : 4;
  }
  if (isFiniteFilterNumber(range.max) && actual > range.max) {
    return actual - range.max <= nearDelta ? 18 : 4;
  }
  return 0;
}

export function findShortlistNearMisses(
  options: FindShortlistNearMissesOptions,
): ShortlistNearMiss[] {
  const {
    allItems,
    matchedItems,
    tierFilter,
    posFilter,
    search,
    trackedTargets,
    trackedTargetKeys,
    agentQuotes = {},
    advancedFilters,
    ipRoleFitByKey,
    oopRoleFitByKey,
    currencySymbol = DEFAULT_CURRENCY_SYMBOL,
    limit = 3,
  } = options;

  const trimmedSearch = search.trim();
  const normalizedSearch = trimmedSearch.toLowerCase();
  const hasTier = tierFilter !== 'ALL';
  const hasPos = posFilter !== 'ALL';
  const hasSearch = normalizedSearch.length > 0;
  const activeAdvancedCount = countActiveShortlistAdvancedFilters(advancedFilters);
  const activeFilterCount =
    (hasTier ? 1 : 0) + (hasPos ? 1 : 0) + (hasSearch ? 1 : 0) + activeAdvancedCount;

  if (activeFilterCount === 0 || matchedItems.length > 2) {
    return [];
  }

  const resolvedTrackedKeys =
    hasTier && tierFilter === 'PINNED'
      ? (trackedTargetKeys ?? buildTrackedTargetKeySet(trackedTargets))
      : trackedTargetKeys;
  const searchTokens =
    hasSearch && activeFilterCount === 1
      ? normalizedSearch.split(/\s+/).filter((t) => t.length >= 2)
      : [];

  const matchedIds = new Set(matchedItems.map((m) => String(m.target.uid || m.target.name)));

  const ranges = advancedFilters?.ranges;
  const activeIp =
    advancedFilters?.ipRole && advancedFilters.ipRole !== 'ALL'
      ? advancedFilters.ipRole.trim()
      : '';
  const activeOop =
    advancedFilters?.oopRole && advancedFilters.oopRole !== 'ALL'
      ? advancedFilters.oopRole.trim()
      : '';
  const roleMatchMode: RoleMatchMode = advancedFilters?.roleMatchMode ?? 'fit';
  const roleFitMinPct = isFiniteFilterNumber(advancedFilters?.roleFitMinPct)
    ? advancedFilters!.roleFitMinPct
    : 75;
  const activePreferredFoot = normalizePreferredFootFilter(advancedFilters?.preferredFoot);
  const trimmedNationality =
    typeof advancedFilters?.nationality === 'string' ? advancedFilters.nationality.trim() : '';
  const activeNationality = trimmedNationality.toLowerCase();
  const activePassportFilter = normalizePassportFilter(advancedFilters?.passportFilter);
  const hideForeignU18 = advancedFilters?.hideForeignU18 === true;
  const hideAgreedFutureTransfers = advancedFilters?.hideAgreedFutureTransfers === true;
  const requireReleaseClause = advancedFilters?.hasReleaseClause === true;
  const activeSigningRealism = normalizeSigningRealismFilter(advancedFilters?.signingRealism);
  const activeLoanRealism = normalizeLoanRealismFilter(advancedFilters?.loanRealism);
  const activeAttributeRules = (advancedFilters?.attributeRules ?? []).filter((rule) =>
    hasActiveNumericRange(rule),
  );

  const candidates: Array<ShortlistNearMiss & { missedCount: number }> = [];

  for (const item of allItems) {
    const key = String(item.target.uid || item.target.name);
    if (matchedIds.has(key)) continue;

    // Respect R142/R367: never push unavailable, not-for-sale, unwilling, or dismissed targets.
    const quote = agentQuotes[String(item.target.uid)];
    if (isShortlistTargetUnavailableOrDismissed(item.target, quote)) continue;

    const missedReasons: string[] = [];
    let relaxAction: ShortlistRelaxAction | null = null;
    let hasSecondaryPositionCover = false;
    let proximityBonus = 0;

    if (
      hasTier &&
      !matchesShortlistTierFilter(item, tierFilter, trackedTargets, resolvedTrackedKeys)
    ) {
      missedReasons.push(describeMissedTierFilter(item, tierFilter));
      relaxAction = { kind: 'clear_tier', label: 'Show All Tiers' };
      if (
        tierFilter === 'BOSMAN_6M' &&
        !isShortlistFreeAgent(item) &&
        Number.isFinite(item.target.contractExpiryMonths) &&
        item.target.contractExpiryMonths > 6 &&
        item.target.contractExpiryMonths <= 12
      ) {
        proximityBonus += 18;
      } else if (
        tierFilter === 'EXPIRING_12M' &&
        !isShortlistFreeAgent(item) &&
        Number.isFinite(item.target.contractExpiryMonths) &&
        item.target.contractExpiryMonths > 12 &&
        item.target.contractExpiryMonths <= 24
      ) {
        proximityBonus += 18;
      } else if (tierFilter === 'FREE_AGENT' && isShortlistExpiring12m(item)) {
        proximityBonus += 18;
      } else if (
        tierFilter === 'direct_xi_upgrade' &&
        (item.tier === 'fills_gap_now' || item.tier === 'cheaper_squad_upgrade')
      ) {
        proximityBonus += 16;
      }
    }

    if (hasPos && item.bucketCode !== posFilter) {
      hasSecondaryPositionCover = hasSecondaryCoverForBucket(item.target, posFilter);
      if (hasSecondaryPositionCover) {
        missedReasons.push(`Position: ${item.bucketCode} (can cover ${posFilter})`);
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

    if (hasSearch) {
      const haystack = buildShortlistSearchHaystack(item);
      if (!haystack.includes(normalizedSearch)) {
        if (activeFilterCount === 1 && !hasPartialSearchOverlapInHaystack(haystack, searchTokens)) {
          // Avoid dumping unrelated players when only a text search returned 0 hits.
          continue;
        }
        missedReasons.push(`Search: no match for "${trimmedSearch}"`);
        relaxAction = { kind: 'clear_search', label: 'Clear Search' };
      }
    }

    if (ranges) {
      const checkRangeMiss = (
        field: keyof ShortlistNumericRangeFilters,
        fieldLabel: string,
        clearLabel: string,
        readVal: (t: ShortlistTargetAdvice) => number | null,
        formatVal: (v: number) => string,
        nearDelta: number | ((r: NumericRangeFilter) => number),
      ) => {
        const range = ranges[field];
        if (!hasActiveNumericRange(range)) return;
        const val = readVal(item);
        if (matchesNumericRange(val, range)) return;
        missedReasons.push(describeRangeMiss(fieldLabel, val, range!, formatVal));
        relaxAction = { kind: 'clear_range', field, label: clearLabel };
        const delta = typeof nearDelta === 'function' ? nearDelta(range!) : nearDelta;
        proximityBonus += computeRangeProximityBonus(val, range!, delta);
      };
      const feeDelta = (r: NumericRangeFilter) =>
        isFiniteFilterNumber(r.max) ? Math.max(250_000, Math.round(r.max * 0.25)) : 1_000_000;
      checkRangeMiss('age', 'Age', 'Clear Age', readShortlistAge, (v) => `${v}y`, 2);
      checkRangeMiss(
        'wage',
        'Wage',
        'Clear Wage',
        readShortlistWagePw,
        (v) => formatWeeklyWage(v, currencySymbol),
        (r) => (isFiniteFilterNumber(r.max) ? Math.max(1000, Math.round(r.max * 0.2)) : 2500),
      );
      checkRangeMiss(
        'fee',
        'Est. Fee',
        'Clear Fee',
        readShortlistEstimatedFee,
        (v) => (v === 0 ? `${currencySymbol}0` : formatClubMoney(v, currencySymbol)),
        feeDelta,
      );
      checkRangeMiss(
        'expiryMonths',
        'Expiry',
        'Clear Expiry',
        readShortlistExpiryMonths,
        (v) => `${v}m`,
        6,
      );
      checkRangeMiss(
        'heightCm',
        'Height',
        'Clear Height',
        readShortlistHeightCm,
        (v) => `${v}cm`,
        5,
      );
      checkRangeMiss(
        'releaseClause',
        'Release Clause',
        'Clear Release Clause',
        readShortlistReleaseClause,
        (v) => formatClubMoney(v, currencySymbol),
        feeDelta,
      );
      checkRangeMiss(
        'minutes',
        'Minutes',
        'Clear Minutes',
        readShortlistMinutes,
        (v) => `${v.toLocaleString()}m`,
        250,
      );
      checkRangeMiss(
        'averageRating',
        'Avg Rating',
        'Clear Avg Rating',
        readShortlistAverageRating,
        (v) => v.toFixed(2),
        0.25,
      );
    }

    if (activeSigningRealism !== 'ALL') {
      if (!matchesSigningRealismFilter(item, activeSigningRealism)) {
        const actualVerdict = item.willingness?.verdict ?? 'Unknown';
        missedReasons.push(
          `Signing Realism: ${actualVerdict} (filter: ${formatSigningRealismFilterLabel(activeSigningRealism)})`,
        );
        relaxAction = { kind: 'clear_signing_realism', label: 'Clear Signing Realism' };
        if (activeSigningRealism === 'LIKELY' && actualVerdict === 'Possible') {
          proximityBonus += 18;
        }
      }
    }

    if (activeLoanRealism !== 'ALL') {
      if (!matchesLoanRealismFilter(item, activeLoanRealism)) {
        const actualVerdict = item.loanRealism?.verdict ?? 'Unverified';
        missedReasons.push(
          `Loan Realism: ${actualVerdict} (filter: ${formatLoanRealismFilterLabel(activeLoanRealism)})`,
        );
        relaxAction = { kind: 'clear_loan_realism', label: 'Clear Loan Realism' };
        if (activeLoanRealism === 'REALISTIC' && actualVerdict === 'Stretch') {
          proximityBonus += 18;
        }
      }
    }

    if (activePreferredFoot !== 'ALL') {
      const foot = readShortlistPreferredFoot(item);
      if (!matchesPreferredFoot(foot, activePreferredFoot)) {
        missedReasons.push(
          foot === null
            ? `Preferred Foot: unset (filter: ${activePreferredFoot})`
            : `Preferred Foot: ${foot} (filter: ${activePreferredFoot})`,
        );
        relaxAction = { kind: 'clear_preferred_foot', label: 'Clear Foot' };
        if (foot === 'Either') proximityBonus += 18;
      }
    }

    if (activeNationality) {
      const nation = readShortlistNationality(item);
      if (!matchesNationalityFilter(nation, activeNationality, item.target.secondNationality)) {
        missedReasons.push(
          nation === null
            ? `Nationality: unset (filter: "${trimmedNationality}")`
            : `Nationality: ${nation} (filter: "${trimmedNationality}")`,
        );
        relaxAction = { kind: 'clear_nationality', label: 'Clear Nationality' };
      }
    }

    if (activePassportFilter !== 'ALL' || hideForeignU18) {
      const eligibility = evaluateTargetEligibility(item.target, options.eligibilityContext);
      if (
        activePassportFilter !== 'ALL' &&
        !matchesPassportFilter(eligibility, activePassportFilter)
      ) {
        missedReasons.push(
          `Passport: does not match ${formatPassportFilterLabel(activePassportFilter)}`,
        );
        relaxAction = { kind: 'clear_passport_filter', label: 'Clear Passport Filter' };
      }
      if (hideForeignU18 && eligibility.isBlockedForeignU18) {
        missedReasons.push(
          eligibility.eligibleFromLabel
            ? `Foreign U18: joins ${eligibility.eligibleFromLabel}`
            : 'Foreign U18: blocked until age 18',
        );
        relaxAction = { kind: 'clear_hide_foreign_u18', label: 'Show Foreign U18' };
      }
    }

    if (hideAgreedFutureTransfers && item.target.hasAgreedFutureTransfer === true) {
      const agreedClub = item.target.agreedTransferClub?.trim();
      const agreedDate = item.target.agreedTransferDate?.trim();
      const agreedDetail = agreedClub
        ? agreedDate
          ? `${agreedClub} (${agreedDate})`
          : agreedClub
        : agreedDate || 'future contract entry recorded';
      missedReasons.push(`Future Contract Entry: ${agreedDetail}`);
      relaxAction = {
        kind: 'clear_hide_agreed_transfers',
        label: 'Show Future Contract Entries',
      };
    }

    if (requireReleaseClause) {
      const clause = readShortlistReleaseClause(item);
      if (clause === null) {
        missedReasons.push('Release Clause: none recorded');
        relaxAction = { kind: 'clear_has_release_clause', label: 'Clear Clause Filter' };
      }
    }

    const checkRoleMiss = (
      activeRole: string,
      phase: 'in' | 'out',
      tag: 'IP' | 'OOP',
      bestRole: string,
      fitMap: ReadonlyMap<string, number> | undefined,
      kind: 'clear_ip_role' | 'clear_oop_role',
    ) => {
      if (!activeRole) return;
      if (roleMatchMode === 'fit') {
        const fit = getTargetRoleFit(item, activeRole, phase, fitMap);
        if (fit === null || fit < roleFitMinPct) {
          missedReasons.push(
            fit === null
              ? `${tag} Role (${activeRole}): unrated (filter: ≥${roleFitMinPct}%)`
              : `${tag} Role (${activeRole}): ${Math.round(fit)}% fit (filter: ≥${roleFitMinPct}%)`,
          );
          relaxAction = { kind, label: `Clear ${tag} Role` };
          if (fit !== null && roleFitMinPct - fit <= 8) proximityBonus += 20;
        }
      } else if (bestRole.trim().toLowerCase() !== activeRole.toLowerCase()) {
        missedReasons.push(`${tag} Role: ${bestRole} (filter: ${activeRole})`);
        relaxAction = { kind, label: `Clear ${tag} Role` };
      }
    };
    checkRoleMiss(activeIp, 'in', 'IP', item.bestIpRole, ipRoleFitByKey, 'clear_ip_role');
    checkRoleMiss(activeOop, 'out', 'OOP', item.bestOopRole, oopRoleFitByKey, 'clear_oop_role');

    for (const rule of activeAttributeRules) {
      const val = readShortlistTargetAttribute(item, rule.key);
      if (!matchesNumericRange(val, rule)) {
        const label = getAttributeFilterLabel(rule.key);
        missedReasons.push(describeRangeMiss(label, val, rule, (v) => String(v)));
        relaxAction = {
          kind: 'clear_attribute_rule',
          ruleId: rule.id,
          label: `Clear ${label}`,
        };
        proximityBonus += computeRangeProximityBonus(val, rule, 2);
      }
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

export interface ShortlistActiveFilterBadge {
  label: string;
  tone: 'sky' | 'emerald' | 'amber' | 'slate';
  relaxAction: ShortlistRelaxAction;
}

export interface BuildShortlistActiveFilterBadgesOptions {
  tierFilter?: ShortlistFilterKey;
  tierLabels?: Partial<Record<ShortlistFilterKey, string>>;
  posFilter: string;
  search: string;
  advancedFilters: ShortlistAdvancedFilters;
}

export function buildShortlistActiveFilterBadges(
  options: BuildShortlistActiveFilterBadgesOptions,
): ShortlistActiveFilterBadge[] {
  const { tierFilter, tierLabels, posFilter, search, advancedFilters } = options;
  const badges: ShortlistActiveFilterBadge[] = [];

  if (tierFilter && tierFilter !== 'ALL') {
    badges.push({
      label: tierLabels?.[tierFilter] ?? tierFilter,
      tone: tierFilter === 'LOAN' ? 'sky' : 'emerald',
      relaxAction: { kind: 'clear_tier', label: 'Show All Tiers' },
    });
  }

  if (posFilter !== 'ALL') {
    badges.push({
      label: posFilter,
      tone: 'slate',
      relaxAction: { kind: 'clear_pos', label: 'Show All Positions' },
    });
  }

  const { ranges } = advancedFilters;
  for (const [field, label] of [
    ['age', 'Age Range'],
    ['wage', 'Wage Range'],
    ['fee', 'Est. Fee Range'],
    ['expiryMonths', 'Expiry Range'],
    ['heightCm', 'Height Range'],
    ['releaseClause', 'Release Clause'],
    ['minutes', 'Minutes Range'],
    ['averageRating', 'Avg Rating Range'],
  ] as ReadonlyArray<readonly [keyof ShortlistNumericRangeFilters, string]>) {
    if (hasActiveNumericRange(ranges[field])) {
      badges.push({
        label,
        tone: 'sky',
        relaxAction: { kind: 'clear_range', field, label: `Clear ${label}` },
      });
    }
  }

  const signingRealism = normalizeSigningRealismFilter(advancedFilters.signingRealism);
  if (signingRealism !== 'ALL') {
    badges.push({
      label: `Realism: ${formatSigningRealismFilterLabel(signingRealism)}`,
      tone: 'emerald',
      relaxAction: { kind: 'clear_signing_realism', label: 'Clear Signing Realism' },
    });
  }

  const loanRealism = normalizeLoanRealismFilter(advancedFilters.loanRealism);
  if (loanRealism !== 'ALL') {
    badges.push({
      label: `Loan: ${formatLoanRealismFilterLabel(loanRealism)}`,
      tone: 'sky',
      relaxAction: { kind: 'clear_loan_realism', label: 'Clear Loan Realism' },
    });
  }

  const preferredFoot = normalizePreferredFootFilter(advancedFilters.preferredFoot);
  if (preferredFoot !== 'ALL') {
    badges.push({
      label: `Foot: ${preferredFoot}`,
      tone: 'sky',
      relaxAction: { kind: 'clear_preferred_foot', label: 'Clear Preferred Foot' },
    });
  }

  const trimmedNationality =
    typeof advancedFilters.nationality === 'string' ? advancedFilters.nationality.trim() : '';
  if (trimmedNationality) {
    badges.push({
      label: `Nation: ${trimmedNationality}`,
      tone: 'sky',
      relaxAction: { kind: 'clear_nationality', label: 'Clear Nationality' },
    });
  }

  const passportFilter = normalizePassportFilter(advancedFilters.passportFilter);
  if (passportFilter !== 'ALL') {
    badges.push({
      label: `Passport: ${formatPassportFilterLabel(passportFilter)}`,
      tone: 'emerald',
      relaxAction: { kind: 'clear_passport_filter', label: 'Clear Passport Filter' },
    });
  }

  if (advancedFilters.hideForeignU18 === true) {
    badges.push({
      label: 'Hide Foreign U18',
      tone: 'amber',
      relaxAction: { kind: 'clear_hide_foreign_u18', label: 'Show Foreign U18' },
    });
  }

  if (advancedFilters.hideAgreedFutureTransfers === true) {
    badges.push({
      label: 'Hide Future Contract Entries',
      tone: 'amber',
      relaxAction: {
        kind: 'clear_hide_agreed_transfers',
        label: 'Show Future Contract Entries',
      },
    });
  }

  if (advancedFilters.hasReleaseClause === true) {
    badges.push({
      label: 'Has Release Clause',
      tone: 'sky',
      relaxAction: {
        kind: 'clear_has_release_clause',
        label: 'Clear Release Clause Filter',
      },
    });
  }

  if (advancedFilters.ipRole && advancedFilters.ipRole !== 'ALL') {
    badges.push({
      label: `IP: ${advancedFilters.ipRole}`,
      tone: 'emerald',
      relaxAction: { kind: 'clear_ip_role', label: 'Clear IP Role' },
    });
  }

  if (advancedFilters.oopRole && advancedFilters.oopRole !== 'ALL') {
    badges.push({
      label: `OOP: ${advancedFilters.oopRole}`,
      tone: 'emerald',
      relaxAction: { kind: 'clear_oop_role', label: 'Clear OOP Role' },
    });
  }

  for (const rule of advancedFilters.attributeRules) {
    if (!hasActiveNumericRange(rule)) continue;
    const attrLabel = getAttributeFilterLabel(rule.key);
    const bound = formatRangeBoundSummary(rule, (v) => String(v));
    badges.push({
      label: bound ? `${attrLabel} ${bound}` : attrLabel,
      tone: 'amber',
      relaxAction: {
        kind: 'clear_attribute_rule',
        ruleId: rule.id,
        label: `Clear ${attrLabel}`,
      },
    });
  }

  const trimmedSearch = search.trim();
  if (trimmedSearch) {
    badges.push({
      label: `Search: "${trimmedSearch}"`,
      tone: 'amber',
      relaxAction: { kind: 'clear_search', label: 'Clear Search' },
    });
  }

  return badges;
}
