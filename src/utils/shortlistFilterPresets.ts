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
import type {
  AttributeFilterRule,
  NumericRangeFilter,
  PlayerAttributeFilterKey,
  RoleMatchMode,
} from './playerFilterPredicates';
import type {
  ShortlistFilterKey,
  ShortlistNumericRangeFilters,
  ShortlistPreferredFootFilter,
} from './shortlistFilterEngine';

export const SHORTLIST_FILTER_PRESETS_STORAGE_KEY = 'fm27_shortlist_filter_presets_v1';

export interface ShortlistFilterPreset {
  id: string;
  name: string;
  tierFilter?: ShortlistFilterKey;
  posFilter?: string;
  ranges: ShortlistNumericRangeFilters;
  preferredFoot?: ShortlistPreferredFootFilter;
  nationality?: string;
  hasReleaseClause?: boolean;
  ipRole: string;
  oopRole: string;
  roleMatchMode: RoleMatchMode;
  roleFitMinPct: number;
  attributeRules: AttributeFilterRule[];
  createdAt: string;
}

export interface CreateShortlistFilterPresetInput {
  name: string;
  tierFilter?: ShortlistFilterKey;
  posFilter?: string;
  ranges: ShortlistNumericRangeFilters;
  preferredFoot?: ShortlistPreferredFootFilter;
  nationality?: string;
  hasReleaseClause?: boolean;
  ipRole: string;
  oopRole: string;
  roleMatchMode: RoleMatchMode;
  roleFitMinPct: number;
  attributeRules: readonly AttributeFilterRule[];
}

function sanitizeBound(val: unknown): number | null {
  return typeof val === 'number' && Number.isFinite(val) ? val : null;
}

function sanitizeRange(raw: unknown): NumericRangeFilter {
  if (!raw || typeof raw !== 'object') return { min: null, max: null };
  const rec = raw as Record<string, unknown>;
  return {
    min: sanitizeBound(rec.min),
    max: sanitizeBound(rec.max),
  };
}

function sanitizeRanges(raw: unknown): ShortlistNumericRangeFilters {
  const rec = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    age: sanitizeRange(rec.age),
    wage: sanitizeRange(rec.wage),
    fee: sanitizeRange(rec.fee),
    expiryMonths: sanitizeRange(rec.expiryMonths),
    heightCm: sanitizeRange(rec.heightCm),
    releaseClause: sanitizeRange(rec.releaseClause),
  };
}

function sanitizePreferredFoot(raw: unknown): ShortlistPreferredFootFilter {
  if (raw === 'Left' || raw === 'Right' || raw === 'Either') return raw;
  return 'ALL';
}

function sanitizeNationality(raw: unknown): string {
  return typeof raw === 'string' ? raw.trim().slice(0, 60) : '';
}

function sanitizeAttributeRules(raw: unknown): AttributeFilterRule[] {
  if (!Array.isArray(raw)) return [];
  const rules: AttributeFilterRule[] = [];
  for (let i = 0; i < raw.length; i++) {
    const entry = raw[i];
    if (!entry || typeof entry !== 'object') continue;
    const rec = entry as Record<string, unknown>;
    if (typeof rec.key !== 'string' || !rec.key.startsWith('attr_')) continue;
    rules.push({
      id: typeof rec.id === 'string' && rec.id.trim() ? rec.id : `preset-attr-${i}`,
      key: rec.key as PlayerAttributeFilterKey,
      min: sanitizeBound(rec.min),
      max: sanitizeBound(rec.max),
    });
  }
  return rules;
}

function sanitizePreset(raw: unknown): ShortlistFilterPreset | null {
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;
  if (typeof rec.id !== 'string' || !rec.id.trim()) return null;
  if (typeof rec.name !== 'string' || !rec.name.trim()) return null;
  const roleMatchMode: RoleMatchMode = rec.roleMatchMode === 'assigned' ? 'assigned' : 'fit';
  const roleFitMinPct =
    typeof rec.roleFitMinPct === 'number' && Number.isFinite(rec.roleFitMinPct)
      ? Math.max(1, Math.min(100, Math.round(rec.roleFitMinPct)))
      : 75;
  return {
    id: rec.id.trim(),
    name: rec.name.trim(),
    tierFilter:
      typeof rec.tierFilter === 'string' ? (rec.tierFilter as ShortlistFilterKey) : undefined,
    posFilter: typeof rec.posFilter === 'string' ? rec.posFilter : undefined,
    ranges: sanitizeRanges(rec.ranges),
    preferredFoot: sanitizePreferredFoot(rec.preferredFoot),
    nationality: sanitizeNationality(rec.nationality),
    hasReleaseClause: rec.hasReleaseClause === true,
    ipRole: typeof rec.ipRole === 'string' && rec.ipRole.trim() ? rec.ipRole : 'ALL',
    oopRole: typeof rec.oopRole === 'string' && rec.oopRole.trim() ? rec.oopRole : 'ALL',
    roleMatchMode,
    roleFitMinPct,
    attributeRules: sanitizeAttributeRules(rec.attributeRules),
    createdAt: typeof rec.createdAt === 'string' ? rec.createdAt : new Date().toISOString(),
  };
}

export function loadShortlistFilterPresets(
  storage: StorageLike | null = resolveBrowserStorage(),
): ShortlistFilterPreset[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(SHORTLIST_FILTER_PRESETS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map(sanitizePreset)
      .filter((entry): entry is ShortlistFilterPreset => entry !== null);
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
  const trimmedName = input.name.trim() || 'Saved Filter';
  const preset: ShortlistFilterPreset = {
    id: `sl-preset-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name: trimmedName,
    tierFilter: input.tierFilter,
    posFilter: input.posFilter,
    ranges: sanitizeRanges(input.ranges),
    preferredFoot: sanitizePreferredFoot(input.preferredFoot),
    nationality: sanitizeNationality(input.nationality),
    hasReleaseClause: input.hasReleaseClause === true,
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
  const trimmed = nextName.trim();
  if (!trimmed) return [...existing];
  return existing.map((preset) => (preset.id === id ? { ...preset, name: trimmed } : preset));
}

export function deleteShortlistFilterPreset(
  existing: readonly ShortlistFilterPreset[],
  id: string,
): ShortlistFilterPreset[] {
  return existing.filter((preset) => preset.id !== id);
}
