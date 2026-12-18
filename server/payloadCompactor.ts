import { MAX_JOURNEY_REPORT_PAYLOAD_CHARS, MAX_MATCH_DEBRIEF_PAYLOAD_CHARS } from './config.ts';

export interface CompactJsonOptions {
  maxChars: number;
  /**
   * Keys (or dot-separated paths like `'match.timeline'`) to trim first when
   * compact JSON exceeds `maxChars`.
   */
  trimPriorityKeys?: readonly string[];
  /**
   * Top-level keys to preserve as long as possible and include (when scalar)
   * in the minimal fallback summary if full trimming still cannot fit.
   */
  preserveKeys?: readonly string[];
}

type JsonPrimitive = string | number | boolean | null;
type JsonValue = JsonPrimitive | JsonObject | JsonValue[];
type JsonObject = { [key: string]: JsonValue };

const MATCH_DEBRIEF_PRESERVE_KEYS = ['clubName', 'activeShape', 'activeTacticRoles'] as const;

const MATCH_DEBRIEF_TRIM_PRIORITY = [
  'match.timeline',
  'match.events',
  'match.notes',
  'match.thingsToNote',
  'activePlaybookRules',
  'squadProfileSummary',
  'divisionLevel',
  'match',
  'activeTacticRoles',
] as const;

const JOURNEY_PRESERVE_KEYS = [
  'clubName',
  'fromDate',
  'toDate',
  'fromSeason',
  'toSeason',
  'sameSeason',
  'totalSavesTracked',
  'leagueTableSnapshot',
  'competitionBreakdown',
  'wageBreakdown',
  'kpiDeltas',
] as const;

const JOURNEY_TRIM_PRIORITY = [
  'timeline',
  'thingsToNote',
  'improved',
  'worsened',
  'topRisers',
  'topFallers',
  'topProductionDeltas',
  'arrivals',
  'departures',
  'contractChanges',
  'governanceCheckpoint',
  'tacticalShift',
] as const;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function safeStringify(value: unknown): string | null {
  try {
    const serialized = JSON.stringify(value);
    return typeof serialized === 'string' ? serialized : null;
  } catch {
    return null;
  }
}

function cloneToJsonObject(input: Record<string, unknown>): JsonObject {
  const serialized = safeStringify(input);
  if (serialized === null) {
    return {};
  }
  const parsed: unknown = JSON.parse(serialized);
  return isPlainObject(parsed) ? (parsed as JsonObject) : {};
}

function truncateStringValue(value: string, maxLen: number): string {
  if (value.length <= maxLen) return value;
  if (maxLen <= 3) return value.slice(0, Math.max(0, maxLen));
  return `${value.slice(0, maxLen - 3)}...`;
}

function getAtPath(
  root: JsonObject,
  keyPath: string,
): { parent: JsonObject; key: string; value: JsonValue } | null {
  const segments = keyPath.split('.');
  let current: JsonObject = root;
  for (let i = 0; i < segments.length - 1; i += 1) {
    const next = current[segments[i]];
    if (!isPlainObject(next)) return null;
    current = next as JsonObject;
  }
  const key = segments[segments.length - 1];
  if (!(key in current)) return null;
  return { parent: current, key, value: current[key] };
}

function shrinkStringsInValue(value: JsonValue, maxStringLen: number): JsonValue {
  if (typeof value === 'string') {
    return truncateStringValue(value, maxStringLen);
  }
  if (Array.isArray(value)) {
    return value.map((item) => shrinkStringsInValue(item, maxStringLen));
  }
  if (isPlainObject(value)) {
    const out: JsonObject = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = shrinkStringsInValue(v as JsonValue, maxStringLen);
    }
    return out;
  }
  return value;
}

function shrinkArraysInValue(value: JsonValue, maxItems: number): JsonValue {
  if (Array.isArray(value)) {
    return value.slice(0, maxItems).map((item) => shrinkArraysInValue(item, maxItems));
  }
  if (isPlainObject(value)) {
    const out: JsonObject = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = shrinkArraysInValue(v as JsonValue, maxItems);
    }
    return out;
  }
  return value;
}

function trimFieldToBudget(working: JsonObject, keyPath: string, maxChars: number): string | null {
  const ref = getAtPath(working, keyPath);
  if (!ref) return null;

  const { parent, key, value } = ref;

  if (Array.isArray(value)) {
    let items = value.slice();
    while (items.length > 0) {
      const nextLen = items.length > 2 ? Math.floor(items.length / 2) : items.length - 1;
      items = items.slice(0, nextLen);
      parent[key] = items;
      const candidate = JSON.stringify(working);
      if (candidate.length <= maxChars) return candidate;
    }
    return null;
  }

  if (typeof value === 'string') {
    const currentLen = JSON.stringify(working).length;
    const excess = currentLen - maxChars;
    let targetLen = Math.max(0, value.length - excess - 16);
    while (true) {
      parent[key] = truncateStringValue(value, targetLen);
      const candidate = JSON.stringify(working);
      if (candidate.length <= maxChars) return candidate;
      if (targetLen === 0) break;
      targetLen = targetLen > 32 ? Math.floor(targetLen / 2) : 0;
    }
    return null;
  }

  if (isPlainObject(value)) {
    const nested = value as JsonObject;
    for (const maxItems of [6, 3, 1, 0]) {
      parent[key] = shrinkArraysInValue(nested, maxItems);
      const candidate = JSON.stringify(working);
      if (candidate.length <= maxChars) return candidate;
    }
    for (const maxStr of [240, 120, 48, 16]) {
      parent[key] = shrinkStringsInValue(parent[key], maxStr);
      const candidate = JSON.stringify(working);
      if (candidate.length <= maxChars) return candidate;
    }
  }

  return null;
}

function buildMinimalFallback(
  source: Record<string, unknown> | null,
  preserveKeys: readonly string[],
  maxChars: number,
): string {
  const base = JSON.stringify({ payloadTruncated: true });
  if (base.length > maxChars) {
    return '{}';
  }

  const summary: JsonObject = { payloadTruncated: true };
  if (!source) {
    return base;
  }

  for (const key of preserveKeys) {
    const raw = source[key];
    if (typeof raw === 'number' || typeof raw === 'boolean' || raw === null) {
      summary[key] = raw;
      if (JSON.stringify(summary).length > maxChars) {
        delete summary[key];
      }
    } else if (typeof raw === 'string') {
      const remaining = maxChars - JSON.stringify(summary).length - key.length - 8;
      if (remaining > 4) {
        summary[key] = truncateStringValue(raw, remaining);
        if (JSON.stringify(summary).length > maxChars) {
          delete summary[key];
        }
      }
    }
  }

  return JSON.stringify(summary);
}

/**
 * Serializes `payload` as compact JSON (no whitespace indentation) and ensures
 * the returned string is valid JSON within `options.maxChars`.
 *
 * When compact serialization exceeds `maxChars`, trims lower-priority arrays,
 * strings, and nested objects before dropping non-preserved keys, and falls
 * back to a minimal valid JSON object with `payloadTruncated: true` rather than
 * slicing raw JSON mid-string.
 */
export function compactJsonPayload(payload: unknown, options: CompactJsonOptions): string {
  const maxChars = Math.max(2, Math.floor(options.maxChars));
  const trimPriorityKeys = options.trimPriorityKeys ?? [];
  const preserveKeys = options.preserveKeys ?? [];

  const initial = safeStringify(payload);
  if (initial !== null && initial.length <= maxChars) {
    return initial;
  }

  if (!isPlainObject(payload)) {
    return buildMinimalFallback(null, preserveKeys, maxChars);
  }

  const working = cloneToJsonObject(payload);
  const preserveSet = new Set(preserveKeys);

  // Pass 1: Trim explicitly prioritized lower-priority keys in order.
  for (const keyPath of trimPriorityKeys) {
    const fitted = trimFieldToBudget(working, keyPath, maxChars);
    if (fitted !== null) return fitted;
  }

  // Pass 2: Shrink arrays & long strings across non-preserved keys.
  for (const [maxItems, maxStr] of [
    [4, 240],
    [2, 120],
    [0, 48],
  ] as const) {
    for (const key of Object.keys(working)) {
      if (preserveSet.has(key)) continue;
      working[key] = shrinkStringsInValue(shrinkArraysInValue(working[key], maxItems), maxStr);
      const candidate = JSON.stringify(working);
      if (candidate.length <= maxChars) return candidate;
    }
  }

  // Pass 3: Drop largest non-preserved top-level keys until within budget.
  const droppableKeys = Object.keys(working)
    .filter((key) => !preserveSet.has(key))
    .sort((a, b) => JSON.stringify(working[b]).length - JSON.stringify(working[a]).length);
  for (const key of droppableKeys) {
    delete working[key];
    const candidate = JSON.stringify(working);
    if (candidate.length <= maxChars) return candidate;
  }

  // Pass 4: Trim preserved keys' arrays/strings if still over budget.
  for (const maxStr of [240, 120, 48]) {
    for (const key of Object.keys(working)) {
      working[key] = shrinkStringsInValue(shrinkArraysInValue(working[key], 2), maxStr);
      const candidate = JSON.stringify(working);
      if (candidate.length <= maxChars) return candidate;
    }
  }

  // Pass 5: Emit a minimal valid JSON summary with truncation flag.
  return buildMinimalFallback(payload, preserveKeys, maxChars);
}

export function compactMatchDebriefPayload(
  payload: Record<string, unknown>,
  maxChars: number = MAX_MATCH_DEBRIEF_PAYLOAD_CHARS,
): string {
  return compactJsonPayload(payload, {
    maxChars,
    preserveKeys: MATCH_DEBRIEF_PRESERVE_KEYS,
    trimPriorityKeys: MATCH_DEBRIEF_TRIM_PRIORITY,
  });
}

export function compactJourneySummaryPayload(
  payload: Record<string, unknown>,
  maxChars: number = MAX_JOURNEY_REPORT_PAYLOAD_CHARS,
): string {
  return compactJsonPayload(payload, {
    maxChars,
    preserveKeys: JOURNEY_PRESERVE_KEYS,
    trimPriorityKeys: JOURNEY_TRIM_PRIORITY,
  });
}
