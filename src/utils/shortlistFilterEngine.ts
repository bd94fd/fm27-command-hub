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
import { readStrictTargetAttribute, readValidAttribute } from './attributeValidity';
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

export const EMPTY_SHORTLIST_NUMERIC_RANGES: ShortlistNumericRangeFilters = {
  age: { min: null, max: null },
  wage: { min: null, max: null },
  fee: { min: null, max: null },
  expiryMonths: { min: null, max: null },
  heightCm: { min: null, max: null },
  releaseClause: { min: null, max: null },
  minutes: { min: null, max: null },
  averageRating: { min: null, max: null },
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
 * Missing or invalid attributes return null across every shortlist origin.
 */
export function readShortlistTargetAttribute(
  item: ShortlistTargetAdvice,
  key: PlayerAttributeFilterKey,
): number | null {
  const attrKey = key.startsWith('attr_') ? key.slice(5) : key;
  return readStrictTargetAttribute(item.target.attributes, attrKey);
}

function hasAnyValidTargetAttribute(target: RecruitmentTarget): boolean {
  const attrs = target.attributes;
  if (!attrs) return false;
  for (const value of Object.values(attrs)) {
    if (readValidAttribute(value) !== null) return true;
  }
  return false;
}

export function countActiveShortlistAdvancedFilters(filters?: ShortlistAdvancedFilters): number {
  if (!filters) return 0;
  let count = 0;
  if (hasActiveNumericRange(filters.ranges.age)) count += 1;
  if (hasActiveNumericRange(filters.ranges.wage)) count += 1;
  if (hasActiveNumericRange(filters.ranges.fee)) count += 1;
  if (hasActiveNumericRange(filters.ranges.expiryMonths)) count += 1;
  if (hasActiveNumericRange(filters.ranges.heightCm)) count += 1;
  if (hasActiveNumericRange(filters.ranges.releaseClause)) count += 1;
  if (hasActiveNumericRange(filters.ranges.minutes)) count += 1;
  if (hasActiveNumericRange(filters.ranges.averageRating)) count += 1;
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

  for (const item of items) {
    if (!hasAnyValidTargetAttribute(item.target)) continue;
    const key = getShortlistItemFitKey(item);
    const attrs = item.syntheticPlayer.attributes;
    if (ipRoleDef) {
      const fit = computeTouchlineAttributeFit(ipRoleDef, attrs, customRoleWeights);
      if (fit !== null && Number.isFinite(fit)) ipRoleFitByKey.set(key, fit);
    }
    if (oopRoleDef) {
      const fit = computeTouchlineAttributeFit(oopRoleDef, attrs, customRoleWeights);
      if (fit !== null && Number.isFinite(fit)) oopRoleFitByKey.set(key, fit);
    }
  }

  for (const player of customPlayers) {
    const attrs = player.attributes;
    if (ipRoleDef) {
      const fit = computeTouchlineAttributeFit(ipRoleDef, attrs, customRoleWeights);
      if (fit !== null && Number.isFinite(fit)) ipRoleFitByKey.set(`player:${player.id}`, fit);
    }
    if (oopRoleDef) {
      const fit = computeTouchlineAttributeFit(oopRoleDef, attrs, customRoleWeights);
      if (fit !== null && Number.isFinite(fit)) oopRoleFitByKey.set(`player:${player.id}`, fit);
    }
  }

  return { ipRoleFitByKey, oopRoleFitByKey };
}

function getTargetRoleFit(
  item: ShortlistTargetAdvice,
  roleName: string,
  phase: 'in' | 'out',
  fitMap?: ReadonlyMap<string, number>,
): number | null {
  if (!hasAnyValidTargetAttribute(item.target)) {
    return null;
  }
  const key = getShortlistItemFitKey(item);
  if (fitMap && fitMap.has(key)) {
    return fitMap.get(key) ?? null;
  }
  return scorePlayerRoleFit(item.syntheticPlayer, roleName, phase);
}

export function matchesShortlistAdvancedFilters(
  item: ShortlistTargetAdvice,
  filters?: ShortlistAdvancedFilters,
  fitMaps?: Partial<ShortlistRoleFitMaps>,
  eligibilityContext?: FifaEligibilityContext,
): boolean {
  if (!filters) return true;
  const { ranges } = filters;

  if (
    hasActiveNumericRange(ranges.age) &&
    !matchesNumericRange(readShortlistAge(item), ranges.age)
  ) {
    return false;
  }
  if (
    hasActiveNumericRange(ranges.wage) &&
    !matchesNumericRange(readShortlistWagePw(item), ranges.wage)
  ) {
    return false;
  }
  if (
    hasActiveNumericRange(ranges.fee) &&
    !matchesNumericRange(readShortlistEstimatedFee(item), ranges.fee)
  ) {
    return false;
  }
  if (
    hasActiveNumericRange(ranges.expiryMonths) &&
    !matchesNumericRange(readShortlistExpiryMonths(item), ranges.expiryMonths)
  ) {
    return false;
  }
  if (
    hasActiveNumericRange(ranges.heightCm) &&
    !matchesNumericRange(readShortlistHeightCm(item), ranges.heightCm)
  ) {
    return false;
  }
  if (
    hasActiveNumericRange(ranges.minutes) &&
    !matchesNumericRange(readShortlistMinutes(item), ranges.minutes)
  ) {
    return false;
  }
  if (
    hasActiveNumericRange(ranges.averageRating) &&
    !matchesNumericRange(readShortlistAverageRating(item), ranges.averageRating)
  ) {
    return false;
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

  if (activeIp) {
    if (filters.roleMatchMode === 'fit') {
      const fit = getTargetRoleFit(item, activeIp, 'in', fitMaps?.ipRoleFitByKey);
      if (fit === null || fit < minFit) return false;
    } else if (item.bestIpRole.trim().toLowerCase() !== activeIp.toLowerCase()) {
      return false;
    }
  }

  if (activeOop) {
    if (filters.roleMatchMode === 'fit') {
      const fit = getTargetRoleFit(item, activeOop, 'out', fitMaps?.oopRoleFitByKey);
      if (fit === null || fit < minFit) return false;
    } else if (item.bestOopRole.trim().toLowerCase() !== activeOop.toLowerCase()) {
      return false;
    }
  }

  for (const rule of filters.attributeRules) {
    if (!hasActiveNumericRange(rule)) continue;
    const val = readShortlistTargetAttribute(item, rule.key);
    if (!matchesNumericRange(val, rule)) return false;
  }

  return true;
}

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

  const age = isFiniteFilterNumber(player.age) && player.age > 0 ? player.age : null;
  if (hasActiveNumericRange(ranges.age) && !matchesNumericRange(age, ranges.age)) {
    return false;
  }

  const wage = isFiniteFilterNumber(player.wagePw) && player.wagePw > 0 ? player.wagePw : null;
  if (hasActiveNumericRange(ranges.wage) && !matchesNumericRange(wage, ranges.wage)) {
    return false;
  }

  const fee = readValidMarketValue(player);
  if (hasActiveNumericRange(ranges.fee) && !matchesNumericRange(fee, ranges.fee)) {
    return false;
  }

  const expiryMonths =
    isFiniteFilterNumber(player.contractExpiryMonths) && player.contractExpiryMonths > 0
      ? player.contractExpiryMonths
      : null;
  if (
    hasActiveNumericRange(ranges.expiryMonths) &&
    !matchesNumericRange(expiryMonths, ranges.expiryMonths)
  ) {
    return false;
  }

  const heightCm =
    isFiniteFilterNumber(player.heightCm) && player.heightCm > 0 ? player.heightCm : null;
  if (hasActiveNumericRange(ranges.heightCm) && !matchesNumericRange(heightCm, ranges.heightCm)) {
    return false;
  }
  const playerMinutes =
    isFiniteFilterNumber(player.minutes) && player.minutes >= 0 ? player.minutes : null;
  if (
    hasActiveNumericRange(ranges.minutes) &&
    !matchesNumericRange(playerMinutes, ranges.minutes)
  ) {
    return false;
  }
  const playerRating =
    isFiniteFilterNumber(player.rating) && player.rating > 0 ? player.rating : null;
  if (
    hasActiveNumericRange(ranges.averageRating) &&
    !matchesNumericRange(playerRating, ranges.averageRating)
  ) {
    return false;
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

  if (activeIp) {
    if (advancedFilters.roleMatchMode === 'fit') {
      const cached = fitMaps?.ipRoleFitByKey?.get(`player:${player.id}`);
      const fit = cached !== undefined ? cached : scorePlayerRoleFit(player, activeIp, 'in');
      if (fit === null || fit < minFit) return false;
    } else if ((player.ipRole || '').trim().toLowerCase() !== activeIp.toLowerCase()) {
      return false;
    }
  }

  if (activeOop) {
    if (advancedFilters.roleMatchMode === 'fit') {
      const cached = fitMaps?.oopRoleFitByKey?.get(`player:${player.id}`);
      const fit = cached !== undefined ? cached : scorePlayerRoleFit(player, activeOop, 'out');
      if (fit === null || fit < minFit) return false;
    } else if ((player.oopRole || '').trim().toLowerCase() !== activeOop.toLowerCase()) {
      return false;
    }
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
  const bucketCodes = BUCKET_CANONICAL_CODES[bucket];
  for (const pos of secondary) {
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
    case 'BOSMAN_6M': {
      if (isShortlistFreeAgent(item)) {
        return 'Already a Free Agent';
      }
      const months = resolveTargetContractExpiryMonths(item.target);
      if (months !== null && months > 6) {
        return `Contract: ${months}m left (filter: ≤6m)`;
      }
      return 'Contract expiry unknown in save';
    }
    case 'EXPIRING_12M': {
      if (isShortlistFreeAgent(item)) {
        return 'Already a Free Agent';
      }
      const months = resolveTargetContractExpiryMonths(item.target);
      if (months !== null && months > 12) {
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

type NearMissKind =
  | 'tier'
  | 'pos'
  | 'age'
  | 'wage'
  | 'fee'
  | 'expiryMonths'
  | 'heightCm'
  | 'releaseClause'
  | 'minutes'
  | 'averageRating'
  | 'signing_realism'
  | 'loan_realism'
  | 'preferred_foot'
  | 'nationality'
  | 'future_transfer'
  | 'has_release_clause'
  | 'ip_role'
  | 'oop_role'
  | 'attribute_rule'
  | 'search'
  | 'passport'
  | 'foreign_u18';

function compareNearMissRank(a: ShortlistNearMiss, b: ShortlistNearMiss): number {
  if (a.hasSecondaryPositionCover !== b.hasSecondaryPositionCover) {
    return a.hasSecondaryPositionCover ? -1 : 1;
  }
  if (a.closenessScore !== b.closenessScore) {
    return b.closenessScore - a.closenessScore;
  }
  return b.item.ipRoleFitPct - a.item.ipRoleFitPct;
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

  if (limit <= 0) {
    return [];
  }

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
  const hasSingleSearchOnly = hasSearch && activeFilterCount === 1;
  const searchTokens = hasSingleSearchOnly
    ? normalizedSearch.split(/\s+/).filter((t) => t.length >= 2)
    : [];

  const matchedIds = new Set(matchedItems.map((m) => String(m.target.uid || m.target.name)));

  const ranges = advancedFilters?.ranges;
  const hasAgeRange = Boolean(ranges && hasActiveNumericRange(ranges.age));
  const hasWageRange = Boolean(ranges && hasActiveNumericRange(ranges.wage));
  const wageNear =
    hasWageRange && isFiniteFilterNumber(ranges!.wage?.max)
      ? Math.max(1000, Math.round(ranges!.wage!.max! * 0.2))
      : 2500;
  const hasFeeRange = Boolean(ranges && hasActiveNumericRange(ranges.fee));
  const feeNear =
    hasFeeRange && isFiniteFilterNumber(ranges!.fee?.max)
      ? Math.max(250_000, Math.round(ranges!.fee!.max! * 0.25))
      : 1_000_000;
  const hasExpiryRange = Boolean(ranges && hasActiveNumericRange(ranges.expiryMonths));
  const hasHeightRange = Boolean(ranges && hasActiveNumericRange(ranges.heightCm));
  const hasClauseRange = Boolean(ranges && hasActiveNumericRange(ranges.releaseClause));
  const clauseNear =
    hasClauseRange && isFiniteFilterNumber(ranges!.releaseClause?.max)
      ? Math.max(250_000, Math.round(ranges!.releaseClause!.max! * 0.25))
      : 1_000_000;
  const hasMinutesRange = Boolean(ranges && hasActiveNumericRange(ranges.minutes));
  const hasRatingRange = Boolean(ranges && hasActiveNumericRange(ranges.averageRating));

  const activeIp =
    advancedFilters?.ipRole && advancedFilters.ipRole !== 'ALL'
      ? advancedFilters.ipRole.trim()
      : '';
  const activeIpLower = activeIp.toLowerCase();
  const activeOop =
    advancedFilters?.oopRole && advancedFilters.oopRole !== 'ALL'
      ? advancedFilters.oopRole.trim()
      : '';
  const activeOopLower = activeOop.toLowerCase();
  const roleMatchMode: RoleMatchMode = advancedFilters?.roleMatchMode ?? 'fit';
  const roleFitMinPct = isFiniteFilterNumber(advancedFilters?.roleFitMinPct)
    ? advancedFilters!.roleFitMinPct
    : 75;
  const activePreferredFoot = normalizePreferredFootFilter(advancedFilters?.preferredFoot);
  const hasPreferredFoot = activePreferredFoot !== 'ALL';
  const trimmedNationality =
    typeof advancedFilters?.nationality === 'string' ? advancedFilters.nationality.trim() : '';
  const activeNationality = trimmedNationality.toLowerCase();
  const activePassportFilter = normalizePassportFilter(advancedFilters?.passportFilter);
  const hasPassport = activePassportFilter !== 'ALL';
  const hideForeignU18 = advancedFilters?.hideForeignU18 === true;
  const needsEligibility = hasPassport || hideForeignU18;
  const hideAgreedFutureTransfers = advancedFilters?.hideAgreedFutureTransfers === true;
  const requireReleaseClause = advancedFilters?.hasReleaseClause === true;
  const activeSigningRealism = normalizeSigningRealismFilter(advancedFilters?.signingRealism);
  const hasSigningRealism = activeSigningRealism !== 'ALL';
  const activeLoanRealism = normalizeLoanRealismFilter(advancedFilters?.loanRealism);
  const hasLoanRealism = activeLoanRealism !== 'ALL';
  const activeAttributeRules = (advancedFilters?.attributeRules ?? []).filter((rule) =>
    hasActiveNumericRange(rule),
  );
  const hasAttributeRules = activeAttributeRules.length > 0;

  const topCandidates: ShortlistNearMiss[] = [];

  for (let i = 0; i < allItems.length; i += 1) {
    const item = allItems[i]!;
    const key = String(item.target.uid || item.target.name);
    if (matchedIds.has(key)) continue;

    // Respect R142/R367: never push unavailable, not-for-sale, unwilling, or dismissed targets.
    const quote = agentQuotes[String(item.target.uid)];
    if (isShortlistTargetUnavailableOrDismissed(item.target, quote)) continue;

    let missCount = 0;
    let missKind: NearMissKind | null = null;
    let missNumeric: number | null = null;
    let missText: string | null = null;
    let missRule: (typeof activeAttributeRules)[number] | null = null;

    if (
      hasTier &&
      !matchesShortlistTierFilter(item, tierFilter, trackedTargets, resolvedTrackedKeys)
    ) {
      missCount = 1;
      missKind = 'tier';
    }

    if (hasPos && item.bucketCode !== posFilter) {
      missCount += 1;
      if (missCount > 1) continue;
      missKind = 'pos';
    }

    if (hasAgeRange) {
      const age = readShortlistAge(item);
      if (!matchesNumericRange(age, ranges!.age)) {
        missCount += 1;
        if (missCount > 1) continue;
        missKind = 'age';
        missNumeric = age;
      }
    }

    if (hasWageRange) {
      const wage = readShortlistWagePw(item);
      if (!matchesNumericRange(wage, ranges!.wage)) {
        missCount += 1;
        if (missCount > 1) continue;
        missKind = 'wage';
        missNumeric = wage;
      }
    }

    if (hasFeeRange) {
      const fee = readShortlistEstimatedFee(item);
      if (!matchesNumericRange(fee, ranges!.fee)) {
        missCount += 1;
        if (missCount > 1) continue;
        missKind = 'fee';
        missNumeric = fee;
      }
    }

    if (hasExpiryRange) {
      const months = readShortlistExpiryMonths(item);
      if (!matchesNumericRange(months, ranges!.expiryMonths)) {
        missCount += 1;
        if (missCount > 1) continue;
        missKind = 'expiryMonths';
        missNumeric = months;
      }
    }

    if (hasHeightRange) {
      const height = readShortlistHeightCm(item);
      if (!matchesNumericRange(height, ranges!.heightCm)) {
        missCount += 1;
        if (missCount > 1) continue;
        missKind = 'heightCm';
        missNumeric = height;
      }
    }

    if (hasClauseRange) {
      const clause = readShortlistReleaseClause(item);
      if (!matchesNumericRange(clause, ranges!.releaseClause)) {
        missCount += 1;
        if (missCount > 1) continue;
        missKind = 'releaseClause';
        missNumeric = clause;
      }
    }

    if (hasMinutesRange) {
      const mins = readShortlistMinutes(item);
      if (!matchesNumericRange(mins, ranges!.minutes)) {
        missCount += 1;
        if (missCount > 1) continue;
        missKind = 'minutes';
        missNumeric = mins;
      }
    }

    if (hasRatingRange) {
      const rating = readShortlistAverageRating(item);
      if (!matchesNumericRange(rating, ranges!.averageRating)) {
        missCount += 1;
        if (missCount > 1) continue;
        missKind = 'averageRating';
        missNumeric = rating;
      }
    }

    if (hasSigningRealism && !matchesSigningRealismFilter(item, activeSigningRealism)) {
      missCount += 1;
      if (missCount > 1) continue;
      missKind = 'signing_realism';
    }

    if (hasLoanRealism && !matchesLoanRealismFilter(item, activeLoanRealism)) {
      missCount += 1;
      if (missCount > 1) continue;
      missKind = 'loan_realism';
    }

    if (hasPreferredFoot) {
      const foot = readShortlistPreferredFoot(item);
      if (!matchesPreferredFoot(foot, activePreferredFoot)) {
        missCount += 1;
        if (missCount > 1) continue;
        missKind = 'preferred_foot';
        missText = foot;
      }
    }

    if (activeNationality) {
      const nation = readShortlistNationality(item);
      if (!matchesNationalityFilter(nation, activeNationality, item.target.secondNationality)) {
        missCount += 1;
        if (missCount > 1) continue;
        missKind = 'nationality';
        missText = nation;
      }
    }

    if (hideAgreedFutureTransfers && item.target.hasAgreedFutureTransfer === true) {
      missCount += 1;
      if (missCount > 1) continue;
      missKind = 'future_transfer';
    }

    if (requireReleaseClause) {
      const clause = readShortlistReleaseClause(item);
      if (clause === null) {
        missCount += 1;
        if (missCount > 1) continue;
        missKind = 'has_release_clause';
      }
    }

    if (activeIp) {
      if (roleMatchMode === 'fit') {
        const fit = getTargetRoleFit(item, activeIp, 'in', ipRoleFitByKey);
        if (fit === null || fit < roleFitMinPct) {
          missCount += 1;
          if (missCount > 1) continue;
          missKind = 'ip_role';
          missNumeric = fit;
        }
      } else if (item.bestIpRole.trim().toLowerCase() !== activeIpLower) {
        missCount += 1;
        if (missCount > 1) continue;
        missKind = 'ip_role';
      }
    }

    if (activeOop) {
      if (roleMatchMode === 'fit') {
        const fit = getTargetRoleFit(item, activeOop, 'out', oopRoleFitByKey);
        if (fit === null || fit < roleFitMinPct) {
          missCount += 1;
          if (missCount > 1) continue;
          missKind = 'oop_role';
          missNumeric = fit;
        }
      } else if (item.bestOopRole.trim().toLowerCase() !== activeOopLower) {
        missCount += 1;
        if (missCount > 1) continue;
        missKind = 'oop_role';
      }
    }

    if (hasAttributeRules) {
      let multiRuleMiss = false;
      for (let r = 0; r < activeAttributeRules.length; r += 1) {
        const rule = activeAttributeRules[r]!;
        const val = readShortlistTargetAttribute(item, rule.key);
        if (!matchesNumericRange(val, rule)) {
          missCount += 1;
          if (missCount > 1) {
            multiRuleMiss = true;
            break;
          }
          missKind = 'attribute_rule';
          missNumeric = val;
          missRule = rule;
        }
      }
      if (multiRuleMiss) continue;
    }

    if (hasSearch) {
      const haystack = buildShortlistSearchHaystack(item);
      if (!haystack.includes(normalizedSearch)) {
        if (hasSingleSearchOnly && !hasPartialSearchOverlapInHaystack(haystack, searchTokens)) {
          // Avoid dumping unrelated players when only a text search returned 0 hits.
          continue;
        }
        missCount += 1;
        if (missCount > 1) continue;
        missKind = 'search';
      }
    }

    if (needsEligibility) {
      const eligibility = evaluateTargetEligibility(item.target, options.eligibilityContext);
      if (hasPassport && !matchesPassportFilter(eligibility, activePassportFilter)) {
        missCount += 1;
        if (missCount > 1) continue;
        missKind = 'passport';
      }
      if (hideForeignU18 && eligibility.isBlockedForeignU18) {
        missCount += 1;
        if (missCount > 1) continue;
        missKind = 'foreign_u18';
        missText = eligibility.eligibleFromLabel ?? null;
      }
    }

    // Strict near-miss rule: require missing exactly 1 active filter.
    if (missCount !== 1 || missKind === null) continue;

    let hasSecondaryPositionCover = false;
    let proximityBonus = 0;

    switch (missKind) {
      case 'tier': {
        if (
          tierFilter === 'BOSMAN_6M' &&
          !isShortlistFreeAgent(item) &&
          Number.isFinite(item.target.contractExpiryMonths) &&
          item.target.contractExpiryMonths > 6 &&
          item.target.contractExpiryMonths <= 12
        ) {
          proximityBonus = 18;
        } else if (
          tierFilter === 'EXPIRING_12M' &&
          !isShortlistFreeAgent(item) &&
          Number.isFinite(item.target.contractExpiryMonths) &&
          item.target.contractExpiryMonths > 12 &&
          item.target.contractExpiryMonths <= 24
        ) {
          proximityBonus = 18;
        } else if (tierFilter === 'FREE_AGENT' && isShortlistExpiring12m(item)) {
          proximityBonus = 18;
        } else if (
          tierFilter === 'direct_xi_upgrade' &&
          (item.tier === 'fills_gap_now' || item.tier === 'cheaper_squad_upgrade')
        ) {
          proximityBonus = 16;
        }
        break;
      }
      case 'pos': {
        hasSecondaryPositionCover = hasSecondaryCoverForBucket(item.target, posFilter);
        if (hasSecondaryPositionCover) {
          proximityBonus = 25;
        } else {
          const adj = ADJACENT_BUCKETS[item.bucketCode] ?? [];
          if (adj.includes(posFilter as PositionBucketCode)) {
            proximityBonus = 10;
          }
        }
        break;
      }
      case 'age':
        proximityBonus = computeRangeProximityBonus(missNumeric, ranges!.age!, 2);
        break;
      case 'wage':
        proximityBonus = computeRangeProximityBonus(missNumeric, ranges!.wage!, wageNear);
        break;
      case 'fee':
        proximityBonus = computeRangeProximityBonus(missNumeric, ranges!.fee!, feeNear);
        break;
      case 'expiryMonths':
        proximityBonus = computeRangeProximityBonus(missNumeric, ranges!.expiryMonths!, 6);
        break;
      case 'heightCm':
        proximityBonus = computeRangeProximityBonus(missNumeric, ranges!.heightCm!, 5);
        break;
      case 'releaseClause':
        proximityBonus = computeRangeProximityBonus(
          missNumeric,
          ranges!.releaseClause!,
          clauseNear,
        );
        break;
      case 'minutes':
        proximityBonus = computeRangeProximityBonus(missNumeric, ranges!.minutes!, 250);
        break;
      case 'averageRating':
        proximityBonus = computeRangeProximityBonus(missNumeric, ranges!.averageRating!, 0.25);
        break;
      case 'signing_realism':
        if (
          activeSigningRealism === 'LIKELY' &&
          (item.willingness?.verdict ?? 'Unknown') === 'Possible'
        ) {
          proximityBonus = 18;
        }
        break;
      case 'loan_realism':
        if (
          activeLoanRealism === 'REALISTIC' &&
          (item.loanRealism?.verdict ?? 'Unverified') === 'Stretch'
        ) {
          proximityBonus = 18;
        }
        break;
      case 'preferred_foot':
        if (missText === 'Either') proximityBonus = 18;
        break;
      case 'ip_role':
      case 'oop_role':
        if (roleMatchMode === 'fit' && missNumeric !== null && roleFitMinPct - missNumeric <= 8) {
          proximityBonus = 20;
        }
        break;
      case 'attribute_rule':
        proximityBonus = computeRangeProximityBonus(missNumeric, missRule!, 2);
        break;
      default:
        break;
    }

    const closenessScore =
      proximityBonus +
      (item.isActionable ? 15 : 0) +
      Math.round(item.priorityScore * 0.4) +
      Math.round(item.ipRoleFitPct * 0.2);

    // Skip formatting if this candidate cannot enter the bounded top-limit list.
    if (topCandidates.length >= limit) {
      const worst = topCandidates[limit - 1]!;
      if (hasSecondaryPositionCover !== worst.hasSecondaryPositionCover) {
        if (!hasSecondaryPositionCover) continue;
      } else if (closenessScore !== worst.closenessScore) {
        if (closenessScore < worst.closenessScore) continue;
      } else if (item.ipRoleFitPct <= worst.item.ipRoleFitPct) {
        continue;
      }
    }

    let missedReason: string;
    let relaxAction: ShortlistRelaxAction;

    switch (missKind) {
      case 'tier':
        missedReason = describeMissedTierFilter(item, tierFilter);
        relaxAction = { kind: 'clear_tier', label: 'Show All Tiers' };
        break;
      case 'pos':
        missedReason = hasSecondaryPositionCover
          ? `Position: ${item.bucketCode} (can cover ${posFilter})`
          : `Position: ${item.bucketCode} (filter: ${posFilter})`;
        relaxAction = { kind: 'clear_pos', label: 'All Pos' };
        break;
      case 'search':
        missedReason = `Search: no match for "${trimmedSearch}"`;
        relaxAction = { kind: 'clear_search', label: 'Clear Search' };
        break;
      case 'age':
        missedReason = describeRangeMiss('Age', missNumeric, ranges!.age!, (v) => `${v}y`);
        relaxAction = { kind: 'clear_range', field: 'age', label: 'Clear Age' };
        break;
      case 'wage':
        missedReason = describeRangeMiss('Wage', missNumeric, ranges!.wage!, (v) =>
          formatWeeklyWage(v, currencySymbol),
        );
        relaxAction = { kind: 'clear_range', field: 'wage', label: 'Clear Wage' };
        break;
      case 'fee':
        missedReason = describeRangeMiss('Est. Fee', missNumeric, ranges!.fee!, (v) =>
          v === 0 ? `${currencySymbol}0` : formatClubMoney(v, currencySymbol),
        );
        relaxAction = { kind: 'clear_range', field: 'fee', label: 'Clear Fee' };
        break;
      case 'expiryMonths':
        missedReason = describeRangeMiss(
          'Expiry',
          missNumeric,
          ranges!.expiryMonths!,
          (v) => `${v}m`,
        );
        relaxAction = { kind: 'clear_range', field: 'expiryMonths', label: 'Clear Expiry' };
        break;
      case 'heightCm':
        missedReason = describeRangeMiss('Height', missNumeric, ranges!.heightCm!, (v) => `${v}cm`);
        relaxAction = { kind: 'clear_range', field: 'heightCm', label: 'Clear Height' };
        break;
      case 'releaseClause':
        missedReason = describeRangeMiss(
          'Release Clause',
          missNumeric,
          ranges!.releaseClause!,
          (v) => formatClubMoney(v, currencySymbol),
        );
        relaxAction = {
          kind: 'clear_range',
          field: 'releaseClause',
          label: 'Clear Release Clause',
        };
        break;
      case 'minutes':
        missedReason = describeRangeMiss(
          'Minutes',
          missNumeric,
          ranges!.minutes!,
          (v) => `${v.toLocaleString()}m`,
        );
        relaxAction = { kind: 'clear_range', field: 'minutes', label: 'Clear Minutes' };
        break;
      case 'averageRating':
        missedReason = describeRangeMiss('Avg Rating', missNumeric, ranges!.averageRating!, (v) =>
          v.toFixed(2),
        );
        relaxAction = {
          kind: 'clear_range',
          field: 'averageRating',
          label: 'Clear Avg Rating',
        };
        break;
      case 'signing_realism': {
        const actualVerdict = item.willingness?.verdict ?? 'Unknown';
        missedReason = `Signing Realism: ${actualVerdict} (filter: ${formatSigningRealismFilterLabel(activeSigningRealism)})`;
        relaxAction = { kind: 'clear_signing_realism', label: 'Clear Signing Realism' };
        break;
      }
      case 'loan_realism': {
        const actualVerdict = item.loanRealism?.verdict ?? 'Unverified';
        missedReason = `Loan Realism: ${actualVerdict} (filter: ${formatLoanRealismFilterLabel(activeLoanRealism)})`;
        relaxAction = { kind: 'clear_loan_realism', label: 'Clear Loan Realism' };
        break;
      }
      case 'preferred_foot':
        missedReason =
          missText === null
            ? `Preferred Foot: unset (filter: ${activePreferredFoot})`
            : `Preferred Foot: ${missText} (filter: ${activePreferredFoot})`;
        relaxAction = { kind: 'clear_preferred_foot', label: 'Clear Foot' };
        break;
      case 'nationality':
        missedReason =
          missText === null
            ? `Nationality: unset (filter: "${trimmedNationality}")`
            : `Nationality: ${missText} (filter: "${trimmedNationality}")`;
        relaxAction = { kind: 'clear_nationality', label: 'Clear Nationality' };
        break;
      case 'passport':
        missedReason = `Passport: does not match ${formatPassportFilterLabel(activePassportFilter)}`;
        relaxAction = { kind: 'clear_passport_filter', label: 'Clear Passport Filter' };
        break;
      case 'foreign_u18':
        missedReason = missText
          ? `Foreign U18: joins ${missText}`
          : 'Foreign U18: blocked until age 18';
        relaxAction = { kind: 'clear_hide_foreign_u18', label: 'Show Foreign U18' };
        break;
      case 'future_transfer': {
        const agreedClub = item.target.agreedTransferClub?.trim();
        const agreedDate = item.target.agreedTransferDate?.trim();
        const agreedDetail = agreedClub
          ? agreedDate
            ? `${agreedClub} (${agreedDate})`
            : agreedClub
          : agreedDate || 'future contract entry recorded';
        missedReason = `Future Contract Entry: ${agreedDetail}`;
        relaxAction = {
          kind: 'clear_hide_agreed_transfers',
          label: 'Show Future Contract Entries',
        };
        break;
      }
      case 'has_release_clause':
        missedReason = 'Release Clause: none recorded';
        relaxAction = { kind: 'clear_has_release_clause', label: 'Clear Clause Filter' };
        break;
      case 'ip_role':
        missedReason =
          roleMatchMode === 'fit'
            ? missNumeric === null
              ? `IP Role (${activeIp}): unrated (filter: ≥${roleFitMinPct}%)`
              : `IP Role (${activeIp}): ${Math.round(missNumeric)}% fit (filter: ≥${roleFitMinPct}%)`
            : `IP Role: ${item.bestIpRole} (filter: ${activeIp})`;
        relaxAction = { kind: 'clear_ip_role', label: 'Clear IP Role' };
        break;
      case 'oop_role':
        missedReason =
          roleMatchMode === 'fit'
            ? missNumeric === null
              ? `OOP Role (${activeOop}): unrated (filter: ≥${roleFitMinPct}%)`
              : `OOP Role (${activeOop}): ${Math.round(missNumeric)}% fit (filter: ≥${roleFitMinPct}%)`
            : `OOP Role: ${item.bestOopRole} (filter: ${activeOop})`;
        relaxAction = { kind: 'clear_oop_role', label: 'Clear OOP Role' };
        break;
      case 'attribute_rule': {
        const label = getAttributeFilterLabel(missRule!.key);
        missedReason = describeRangeMiss(label, missNumeric, missRule!, (v) => String(v));
        relaxAction = {
          kind: 'clear_attribute_rule',
          ruleId: missRule!.id,
          label: `Clear ${label}`,
        };
        break;
      }
    }

    const candidate: ShortlistNearMiss = {
      item,
      missedReasons: [missedReason],
      relaxAction,
      hasSecondaryPositionCover,
      closenessScore,
    };

    // Insert into bounded sorted topCandidates preserving input order on ties.
    let insertIdx = topCandidates.length;
    while (insertIdx > 0 && compareNearMissRank(candidate, topCandidates[insertIdx - 1]!) < 0) {
      insertIdx -= 1;
    }
    if (insertIdx < limit) {
      topCandidates.splice(insertIdx, 0, candidate);
      if (topCandidates.length > limit) {
        topCandidates.pop();
      }
    }
  }

  return topCandidates;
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
  if (hasActiveNumericRange(ranges.age)) {
    badges.push({
      label: 'Age Range',
      tone: 'sky',
      relaxAction: { kind: 'clear_range', field: 'age', label: 'Clear Age Range' },
    });
  }
  if (hasActiveNumericRange(ranges.wage)) {
    badges.push({
      label: 'Wage Range',
      tone: 'sky',
      relaxAction: { kind: 'clear_range', field: 'wage', label: 'Clear Wage Range' },
    });
  }
  if (hasActiveNumericRange(ranges.fee)) {
    badges.push({
      label: 'Est. Fee Range',
      tone: 'sky',
      relaxAction: { kind: 'clear_range', field: 'fee', label: 'Clear Est. Fee Range' },
    });
  }
  if (hasActiveNumericRange(ranges.expiryMonths)) {
    badges.push({
      label: 'Expiry Range',
      tone: 'sky',
      relaxAction: { kind: 'clear_range', field: 'expiryMonths', label: 'Clear Expiry Range' },
    });
  }
  if (hasActiveNumericRange(ranges.heightCm)) {
    badges.push({
      label: 'Height Range',
      tone: 'sky',
      relaxAction: { kind: 'clear_range', field: 'heightCm', label: 'Clear Height Range' },
    });
  }
  if (hasActiveNumericRange(ranges.releaseClause)) {
    badges.push({
      label: 'Release Clause',
      tone: 'sky',
      relaxAction: {
        kind: 'clear_range',
        field: 'releaseClause',
        label: 'Clear Release Clause',
      },
    });
  }
  if (hasActiveNumericRange(ranges.minutes)) {
    badges.push({
      label: 'Minutes Range',
      tone: 'sky',
      relaxAction: { kind: 'clear_range', field: 'minutes', label: 'Clear Minutes Range' },
    });
  }
  if (hasActiveNumericRange(ranges.averageRating)) {
    badges.push({
      label: 'Avg Rating Range',
      tone: 'sky',
      relaxAction: {
        kind: 'clear_range',
        field: 'averageRating',
        label: 'Clear Avg Rating Range',
      },
    });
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
