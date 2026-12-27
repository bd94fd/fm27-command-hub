/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared player identity validation and collision-safe fallback key helpers.
 * Undecoded save records may carry `uid: 0` (or non-finite / negative values);
 * these helpers ensure only positive finite integers are treated as valid UIDs.
 */

/**
 * Type guard returning true only for valid positive finite integer player UIDs.
 */
export function isValidPlayerUid(uid: unknown): uid is number {
  return Number.isInteger(uid) && (uid as number) > 0;
}

/**
 * Normalizes a candidate player UID to a positive finite integer, or `null`
 * when missing, zero, negative, fractional, `NaN`, or `Infinity`.
 */
export function normalizePlayerUid(uid: unknown): number | null {
  return isValidPlayerUid(uid) ? uid : null;
}

/**
 * Normalizes a player name for case-insensitive fallback matching.
 */
export function normalizePlayerNameKey(name: string | null | undefined): string {
  return typeof name === 'string' ? name.trim().toLowerCase() : '';
}

/**
 * Builds a collision-safe player identity key for deduplication.
 * Valid positive UIDs use `uid:<id>`, while invalid/undecoded UIDs fall back to
 * a name + index key so multiple `uid: 0` players never collide.
 */
export function buildPlayerIdentityKey(
  uid: unknown,
  name: string | null | undefined,
  fallbackIndex: number,
): string {
  const validUid = normalizePlayerUid(uid);
  if (validUid !== null) {
    return `uid:${validUid}`;
  }
  const normalizedName = normalizePlayerNameKey(name) || 'unknown';
  return `name:${normalizedName}#${fallbackIndex}`;
}
