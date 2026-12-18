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
export const WORKER_CACHE_BUSTER = '?v=77';

/**
 * Normalises `WORKER_CACHE_BUSTER` (e.g. `'?v=71'`) into a compact cache key
 * segment (e.g. `'v39'`). When the decoder version bumps, the IndexedDB
 * fingerprint decode cache automatically misses so re-uploading the same `.fm`
 * save runs a fresh decode without wiping Save Journey history.
 */
export function normalizeDecoderVersionTag(cacheBuster: string = WORKER_CACHE_BUSTER): string {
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

export const FM_RUNTIME_ASSETS_CACHE_NAME = 'fm-runtime-assets';

const DECODER_RUNTIME_SCRIPT_RE =
  /\/(fm-save-worker\.js|fm-save-mapper\.py|fm_fmsave_adapter\.py|fm_layout_patcher\.py)$/i;

/**
 * Purges outdated `?v=` entries from the `fm-runtime-assets` Cache Storage bucket
 * when a newer decoder version loads so stale script versions never crowd out
 * active decoder scripts. Never throws or blocks decoding.
 */
export async function purgeStaleDecoderRuntimeCache(
  currentCacheBuster: string = WORKER_CACHE_BUSTER,
): Promise<number> {
  try {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return 0;
    }
    if (typeof caches === 'undefined' || typeof caches.open !== 'function') {
      return 0;
    }
    const cache = await caches.open(FM_RUNTIME_ASSETS_CACHE_NAME);
    const keys = await cache.keys();
    const staleRequests: Request[] = [];
    let hasActiveVersion = false;
    for (const request of keys) {
      let parsed: URL;
      try {
        parsed = new URL(request.url, 'https://localhost');
      } catch {
        continue;
      }
      if (!DECODER_RUNTIME_SCRIPT_RE.test(parsed.pathname)) {
        continue;
      }
      if (parsed.search === currentCacheBuster) {
        hasActiveVersion = true;
      } else {
        staleRequests.push(request);
      }
    }
    if (!hasActiveVersion) {
      return 0;
    }
    let deleted = 0;
    for (const request of staleRequests) {
      const removed = await cache.delete(request);
      if (removed) {
        deleted += 1;
      }
    }
    return deleted;
  } catch {
    return 0;
  }
}
