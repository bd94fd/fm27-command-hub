/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Pure, zero-dependency predicates for validating cached decoded `.fm` save
 * payloads. Kept separate from `src/services/saveCache.ts` so cold-start Hub
 * hooks can inspect cache compatibility without pulling the heavy save runtime
 * chunk (`shared-lazy-save-runtime`).
 */

/**
 * The cache key must describe the payload that was actually decoded. A phone
 * fallback can choose Fast Sync even when the UI requested Full Sync, so the
 * payload's own mode wins over the requested mode.
 */
export function resolveDecodedPayloadFastSync(
  payloadFastSync: boolean | undefined,
  requestedFastSync: boolean,
): boolean {
  return typeof payloadFastSync === 'boolean' ? payloadFastSync : requestedFastSync;
}

export function isDecodedCacheSyncModeCompatible(
  payloadFastSync: boolean | undefined,
  requestedFastSync: boolean,
): boolean {
  return typeof payloadFastSync !== 'boolean' || payloadFastSync === requestedFastSync;
}

export function isPartialDecodedCheckpoint(payload: unknown): boolean {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return false;
  }
  const stage = (payload as { checkpointStage?: unknown }).checkpointStage;
  return typeof stage === 'string' && stage.trim().length > 0;
}
