/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * R305: Local persistence for named multi-criteria Recruitment Shortlist filter
 * presets (numeric ranges, IP/OOP role fit, 47-attribute rules, tier & position).
 */

import {
  isMemoryStorage,
  resolveBrowserStorage,
  writeJsonStorage,
  type StorageLike,
  type StorageWriteResult,
} from './browserStorage';
import { publishCrossTabUpdate } from '../services/crossTabSync';
import type { AttributeFilterRule, RoleMatchMode } from './playerFilterPredicates';
import type {
  ShortlistFilterKey,
  ShortlistLoanRealismFilter,
  ShortlistNumericRangeFilters,
  ShortlistPassportFilter,
  ShortlistPreferredFootFilter,
  ShortlistSigningRealismFilter,
} from './shortlistFilterEngine';
import {
  SHORTLIST_FILTER_PRESETS_STORAGE_KEY,
  normalizeShortlistFilterPresets,
  normalizeShortlistLoanRealism,
  normalizeShortlistNationality,
  normalizeShortlistPassportFilter,
  normalizeShortlistPreferredFoot,
  normalizeShortlistPresetName,
  normalizeShortlistRanges,
  normalizeShortlistSigningRealism,
  type ShortlistFilterPreset,
} from './shortlistFilterPresetsSchema';

export {
  SHORTLIST_FILTER_PRESETS_STORAGE_KEY,
  normalizeShortlistFilterPresets,
  type ShortlistFilterPreset,
};

export interface CreateShortlistFilterPresetInput {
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
  attributeRules: readonly AttributeFilterRule[];
}

export function loadShortlistFilterPresets(
  storage: StorageLike | null = resolveBrowserStorage(),
): ShortlistFilterPreset[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(SHORTLIST_FILTER_PRESETS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return normalizeShortlistFilterPresets(parsed);
  } catch {
    return [];
  }
}

export function saveShortlistFilterPresets(
  presets: readonly ShortlistFilterPreset[],
  storage: Pick<StorageLike, 'setItem'> | null = resolveBrowserStorage(),
): StorageWriteResult {
  const result = writeJsonStorage(SHORTLIST_FILTER_PRESETS_STORAGE_KEY, presets, storage);
  if (result.ok && !isMemoryStorage(storage)) {
    publishCrossTabUpdate('shortlistFilterPresets');
  }
  return result;
}

export function createShortlistFilterPreset(
  existing: readonly ShortlistFilterPreset[],
  input: CreateShortlistFilterPresetInput,
): { preset: ShortlistFilterPreset; next: ShortlistFilterPreset[] } {
  const trimmedName = normalizeShortlistPresetName(input.name, 'Saved Filter');
  const preset: ShortlistFilterPreset = {
    id: `sl-preset-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name: trimmedName,
    tierFilter: input.tierFilter,
    posFilter: input.posFilter,
    ranges: normalizeShortlistRanges(input.ranges),
    preferredFoot: normalizeShortlistPreferredFoot(input.preferredFoot),
    nationality: normalizeShortlistNationality(input.nationality),
    passportFilter: normalizeShortlistPassportFilter(input.passportFilter),
    hideForeignU18: input.hideForeignU18 === true,
    hideAgreedFutureTransfers: input.hideAgreedFutureTransfers !== false,
    hasReleaseClause: input.hasReleaseClause === true,
    signingRealism: normalizeShortlistSigningRealism(input.signingRealism),
    loanRealism: normalizeShortlistLoanRealism(input.loanRealism),
    ipRole: input.ipRole || 'ALL',
    oopRole: input.oopRole || 'ALL',
    roleMatchMode: input.roleMatchMode,
    roleFitMinPct: Math.max(1, Math.min(100, Math.round(input.roleFitMinPct))),
    attributeRules: input.attributeRules.map((rule) => ({ ...rule })),
    createdAt: new Date().toISOString(),
  };
  return { preset, next: [...existing, preset] };
}

export function renameShortlistFilterPreset(
  existing: readonly ShortlistFilterPreset[],
  id: string,
  nextName: string,
): ShortlistFilterPreset[] {
  const trimmed = normalizeShortlistPresetName(nextName);
  if (!trimmed) return [...existing];
  return existing.map((preset) => (preset.id === id ? { ...preset, name: trimmed } : preset));
}

export function deleteShortlistFilterPreset(
  existing: readonly ShortlistFilterPreset[],
  id: string,
): ShortlistFilterPreset[] {
  return existing.filter((preset) => preset.id !== id);
}
