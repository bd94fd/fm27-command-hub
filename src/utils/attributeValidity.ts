/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared FM27 attribute-validity helpers (1..20 scale).
 * Enforces the Zero Fake Data invariant: undefined, null, NaN, non-finite,
 * and <= 0 values are treated as unencoded (`null`) rather than fabricated.
 */

/**
 * Reads a decoded FM27 attribute in the valid 1..20 range.
 * Returns `null` for `undefined`, `null`, `NaN`, non-finite, or `<= 0` values.
 */
export function readValidAttribute(raw: unknown): number | null {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) {
    return null;
  }
  return Math.min(20, Math.max(1, raw));
}

/**
 * Type guard checking whether a raw value is a valid finite FM27 attribute in 1..20.
 */
export function isValidAttribute(raw: unknown): raw is number {
  return typeof raw === 'number' && Number.isFinite(raw) && raw >= 1 && raw <= 20;
}

/**
 * Reads a named attribute from a player-like record, returning `null` if absent or invalid.
 */
export function readPlayerAttribute(
  player: { attributes?: object | null } | null | undefined,
  key: string,
): number | null {
  const attrs = player?.attributes as Record<string, unknown> | null | undefined;
  return readValidAttribute(attrs?.[key]);
}

/**
 * Reads a named attribute from a staff attribute map, returning `null` if absent or invalid.
 */
export function readStaffAttribute<T extends object>(
  attrs: T | null | undefined,
  key: keyof T & string,
): number | null {
  if (!attrs) return null;
  return readValidAttribute((attrs as Record<string, unknown>)[key]);
}

const SCOUT_KEY_FALLBACK_MAP: Readonly<Record<string, string>> = {
  pace: 'keyPace',
  stamina: 'keyStamina',
  decisions: 'keyDecision',
  vision: 'keyVision',
};

/**
 * Reads a valid 1..20 attribute from an attribute map, falling back to validated
 * scout `key*` fields (`keyPace`, `keyStamina`, `keyDecision`, `keyVision`) when
 * the canonical attribute is absent or invalid.
 */
export function readAttributeWithScoutFallback(
  attrs: object | null | undefined,
  key: string,
): number | null {
  if (!attrs) return null;
  const record = attrs as Record<string, unknown>;
  const direct = readValidAttribute(record[key]);
  if (direct !== null) return direct;
  const fallbackKey = SCOUT_KEY_FALLBACK_MAP[key];
  if (fallbackKey) {
    return readValidAttribute(record[fallbackKey]);
  }
  return null;
}

/**
 * Strictly reads a finite 1..20 target attribute from an attribute map without clamping.
 * Checks the direct key first with `isValidAttribute`, then checks the mapped legacy key
 * in `SCOUT_KEY_FALLBACK_MAP`, returning `Math.round(raw)` or `null`.
 */
export function readStrictTargetAttribute(
  attrs: object | null | undefined,
  key: string,
): number | null {
  if (!attrs) return null;
  const record = attrs as Record<string, unknown>;
  const direct = record[key];
  if (isValidAttribute(direct)) {
    return Math.round(direct);
  }
  const fallbackKey = SCOUT_KEY_FALLBACK_MAP[key];
  if (fallbackKey) {
    const fallback = record[fallbackKey];
    if (isValidAttribute(fallback)) {
      return Math.round(fallback);
    }
  }
  return null;
}

/**
 * Parses an FM appearance string (e.g. `"12 (3)"`, `"0 (2)"`, `"0 (0)"`, `"0"`, `"--"`)
 * or numeric count into total recorded appearances (starts + sub appearances).
 */
export function parseAppearanceCount(apps: unknown): number {
  if (typeof apps === 'number') {
    return Number.isFinite(apps) && apps > 0 ? Math.floor(apps) : 0;
  }
  if (typeof apps !== 'string') return 0;
  const matches = apps.match(/\d+/g);
  if (!matches) return 0;
  let total = 0;
  for (let i = 0; i < matches.length; i++) {
    total += Number(matches[i]);
  }
  return total;
}

/**
 * Returns true only when an appearance value records at least one start or sub appearance.
 */
export function hasRecordedAppearances(apps: unknown): boolean {
  return parseAppearanceCount(apps) > 0;
}
