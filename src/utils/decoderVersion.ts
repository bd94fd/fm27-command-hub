/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Single source of truth for the `.fm` decoder cache-buster version.
 * Kept in a zero-dependency module so `saveCache.ts` can version its
 * fingerprint decode cache without pulling `fmSaveHydrator.ts` into the
 * initial app bundle.
 */
export const WORKER_CACHE_BUSTER = '?v=40';

/**
 * Normalises `WORKER_CACHE_BUSTER` (e.g. `'?v=40'`) into a compact cache key
 * segment (e.g. `'v39'`). When the decoder version bumps, the IndexedDB
 * fingerprint decode cache automatically misses so re-uploading the same `.fm`
 * save runs a fresh decode without wiping Save Journey history.
 */
export function normalizeDecoderVersionTag(
  cacheBuster: string = WORKER_CACHE_BUSTER
): string {
  const match = cacheBuster.match(/v=(\d+)/i);
  if (match?.[1]) {
    return `v${match[1]}`;
  }
  const clean = cacheBuster
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return clean || 'v0';
}
