/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Lightweight zero-heavy-dependency schema, constants, and pure normalizers
 * for Recruitment Shortlist filter presets (`fm27_shortlist_filter_presets_v1`).
 * Shared between runtime storage (`shortlistFilterPresets.ts`) and v3 campaign
 * backups (`companionStores.ts`) without pulling shortlist engines into backup chunks.
 */

import { isRecord, readCleanString } from './storeSchemaGuards';
import type {
  AttributeFilterRule,
  NumericRangeFilter,
  PlayerAttributeFilterKey,
  RoleMatchMode,
} from './playerFilterPredicates';
import type {
  ShortlistFilterKey,
  ShortlistLoanRealismFilter,
  ShortlistNumericRangeFilters,
  ShortlistPassportFilter,
  ShortlistPreferredFootFilter,
  ShortlistSigningRealismFilter,
} from './shortlistFilterEngine';

export const SHORTLIST_FILTER_PRESETS_STORAGE_KEY = 'fm27_shortlist_filter_presets_v1';

export const MAX_SHORTLIST_FILTER_PRESETS = 50;
export const MAX_SHORTLIST_ATTRIBUTE_RULES = 30;
export const MAX_SHORTLIST_PRESET_ID_LENGTH = 80;
export const MAX_SHORTLIST_PRESET_NAME_LENGTH = 80;
export const MAX_SHORTLIST_PRESET_ROLE_LENGTH = 80;
export const MAX_SHORTLIST_PRESET_NATIONALITY_LENGTH = 60;
export const MAX_SHORTLIST_PRESET_RULE_ID_LENGTH = 64;
export const MAX_SHORTLIST_PRESET_CREATED_AT_LENGTH = 40;

export interface ShortlistFilterPreset {
  id: string;
  name: string;
  tierFilter?: ShortlistFilterKey;
  posFilter?: string;
  ranges: ShortlistNumericRangeFilters;
  preferredFoot?: ShortlistPreferredFootFilter;
  nationality?: string;
  passportFilter?: ShortlistPassportFilter;
  hideForeignU18?: boolean;
  hideAgreedFutureTransfers?: boolean;
  hasReleaseClause?: boolean;
  signingRealism?: ShortlistSigningRealismFilter;
  loanRealism?: ShortlistLoanRealismFilter;
  ipRole: string;
  oopRole: string;
  roleMatchMode: RoleMatchMode;
  roleFitMinPct: number;
  attributeRules: AttributeFilterRule[];
  createdAt: string;
}

function sanitizeBound(val: unknown): number | null {
  return typeof val === 'number' && Number.isFinite(val) ? val : null;
}

export function normalizeShortlistRange(raw: unknown): NumericRangeFilter {
  if (!isRecord(raw)) return { min: null, max: null };
  return {
    min: sanitizeBound(raw.min),
    max: sanitizeBound(raw.max),
  };
}

export function normalizeShortlistRanges(raw: unknown): ShortlistNumericRangeFilters {
  const rec = isRecord(raw) ? raw : {};
  return {
    age: normalizeShortlistRange(rec.age),
    wage: normalizeShortlistRange(rec.wage),
    fee: normalizeShortlistRange(rec.fee),
    expiryMonths: normalizeShortlistRange(rec.expiryMonths),
    heightCm: normalizeShortlistRange(rec.heightCm),
    releaseClause: normalizeShortlistRange(rec.releaseClause),
    minutes: normalizeShortlistRange(rec.minutes),
    averageRating: normalizeShortlistRange(rec.averageRating),
  };
}

export function normalizeShortlistSigningRealism(raw: unknown): ShortlistSigningRealismFilter {
  if (raw === 'LIKELY' || raw === 'LIKELY_OR_POSSIBLE' || raw === 'UNLIKELY') return raw;
  return 'ALL';
}

export function normalizeShortlistLoanRealism(raw: unknown): ShortlistLoanRealismFilter {
  if (raw === 'REALISTIC' || raw === 'REALISTIC_OR_STRETCH' || raw === 'HIDE_UNAVAILABLE') {
    return raw;
  }
  return 'ALL';
}

export function normalizeShortlistPreferredFoot(raw: unknown): ShortlistPreferredFootFilter {
  if (raw === 'Left' || raw === 'Right' || raw === 'Either') return raw;
  return 'ALL';
}

export function normalizeShortlistNationality(raw: unknown): string {
  return readCleanString(raw, '', MAX_SHORTLIST_PRESET_NATIONALITY_LENGTH);
}

export function normalizeShortlistPassportFilter(raw: unknown): ShortlistPassportFilter {
  if (raw === 'DOMESTIC' || raw === 'EU_EEA' || raw === 'NON_EU' || raw === 'NO_WORK_PERMIT') {
    return raw;
  }
  return 'ALL';
}

export function normalizeShortlistPresetName(raw: unknown, fallback = ''): string {
  return readCleanString(raw, fallback, MAX_SHORTLIST_PRESET_NAME_LENGTH);
}

export function normalizeShortlistFilterPresets(
  raw: unknown,
  fallbackCreatedAt?: string,
): ShortlistFilterPreset[] {
  if (!Array.isArray(raw)) return [];
  const defaultCreatedAt = fallbackCreatedAt ?? new Date().toISOString();
  const presets: ShortlistFilterPreset[] = [];
  for (const entry of raw) {
    if (!isRecord(entry)) continue;
    const id = readCleanString(entry.id, '', MAX_SHORTLIST_PRESET_ID_LENGTH);
    const name = normalizeShortlistPresetName(entry.name);
    if (!id || !name) continue;
    const roleMatchMode: RoleMatchMode = entry.roleMatchMode === 'assigned' ? 'assigned' : 'fit';
    const roleFitMinPct =
      typeof entry.roleFitMinPct === 'number' && Number.isFinite(entry.roleFitMinPct)
        ? Math.max(1, Math.min(100, Math.round(entry.roleFitMinPct)))
        : 75;
    const attributeRules: AttributeFilterRule[] = [];
    if (Array.isArray(entry.attributeRules)) {
      for (
        let i = 0;
        i < entry.attributeRules.length && attributeRules.length < MAX_SHORTLIST_ATTRIBUTE_RULES;
        i += 1
      ) {
        const rule = entry.attributeRules[i];
        if (!isRecord(rule)) continue;
        if (typeof rule.key !== 'string' || !rule.key.startsWith('attr_')) continue;
        attributeRules.push({
          id: readCleanString(rule.id, `preset-attr-${i}`, MAX_SHORTLIST_PRESET_RULE_ID_LENGTH),
          key: rule.key as PlayerAttributeFilterKey,
          min: sanitizeBound(rule.min),
          max: sanitizeBound(rule.max),
        });
      }
    }
    presets.push({
      id,
      name,
      tierFilter:
        typeof entry.tierFilter === 'string' && entry.tierFilter.trim()
          ? (entry.tierFilter.trim() as ShortlistFilterKey)
          : undefined,
      posFilter:
        typeof entry.posFilter === 'string' && entry.posFilter.trim()
          ? entry.posFilter.trim()
          : undefined,
      ranges: normalizeShortlistRanges(entry.ranges),
      preferredFoot: normalizeShortlistPreferredFoot(entry.preferredFoot),
      nationality: normalizeShortlistNationality(entry.nationality),
      passportFilter: normalizeShortlistPassportFilter(entry.passportFilter),
      hideForeignU18: entry.hideForeignU18 === true,
      hideAgreedFutureTransfers: entry.hideAgreedFutureTransfers !== false,
      hasReleaseClause: entry.hasReleaseClause === true,
      signingRealism: normalizeShortlistSigningRealism(entry.signingRealism),
      loanRealism: normalizeShortlistLoanRealism(entry.loanRealism),
      ipRole: readCleanString(entry.ipRole, 'ALL', MAX_SHORTLIST_PRESET_ROLE_LENGTH),
      oopRole: readCleanString(entry.oopRole, 'ALL', MAX_SHORTLIST_PRESET_ROLE_LENGTH),
      roleMatchMode,
      roleFitMinPct,
      attributeRules,
      createdAt: readCleanString(
        entry.createdAt,
        defaultCreatedAt,
        MAX_SHORTLIST_PRESET_CREATED_AT_LENGTH,
      ),
    });
    if (presets.length >= MAX_SHORTLIST_FILTER_PRESETS) break;
  }
  return presets;
}
