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
export const WORKER_CACHE_BUSTER = '?v=103';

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
export const FM_PYODIDE_CACHE_NAME = 'fm-pyodide';
export const FM_PYTHON_WHEELS_CACHE_NAME = 'fm-python-wheels';
export const PINNED_PYODIDE_VERSION = '314.0.8';
export const PINNED_FMSAVE_VERSION = '0.25.0';

const DECODER_RUNTIME_SCRIPT_RE =
  /\/(fm-save-worker\.js|fm-save-mapper\.py|fm_fmsave_adapter\.py|fm_layout_patcher\.py)$/i;
const PYODIDE_VERSION_PATH_RE = /^\/pyodide\/v([^/]+)\//i;
const FMSAVE_WHEEL_FILENAME_RE = /\/fmsave-([^-]+)-[^/]+\.whl$/i;

async function purgeStaleVersionedCacheBucket(
  cacheName: string,
  activeVersion: string,
  extractVersion: (parsed: URL) => string | null,
): Promise<number> {
  if (
    (typeof navigator !== 'undefined' && navigator.onLine === false) ||
    typeof caches === 'undefined' ||
    typeof caches.open !== 'function'
  ) {
    return 0;
  }
  const cache = await caches.open(cacheName);
  const stale: Request[] = [];
  let hasActive = false;
  for (const req of await cache.keys()) {
    let parsed: URL;
    try {
      parsed = new URL(req.url, 'https://localhost');
    } catch {
      continue;
    }
    const ver = extractVersion(parsed);
    if (ver === null) continue;
    if (ver === activeVersion) hasActive = true;
    else stale.push(req);
  }
  if (!hasActive) return 0;
  let deleted = 0;
  for (const req of stale) {
    if (await cache.delete(req)) deleted += 1;
  }
  return deleted;
}

/**
 * Purges outdated `?v=` entries from the `fm-runtime-assets` Cache Storage bucket
 * when a newer decoder version loads so stale script versions never crowd out
 * active decoder scripts. Never throws or blocks decoding.
 */
export async function purgeStaleDecoderRuntimeCache(
  currentCacheBuster: string = WORKER_CACHE_BUSTER,
): Promise<number> {
  try {
    return await purgeStaleVersionedCacheBucket(
      FM_RUNTIME_ASSETS_CACHE_NAME,
      currentCacheBuster,
      (p) => (DECODER_RUNTIME_SCRIPT_RE.test(p.pathname) ? p.search : null),
    );
  } catch {
    return 0;
  }
}

/**
 * Purges stale version-pinned Pyodide and `fmsave` wheel entries from the
 * durable `fm-pyodide` and `fm-python-wheels` Cache Storage buckets once at
 * least one entry for the active pinned version is confirmed cached online.
 * Never throws or blocks decoding.
 */
export async function purgeStalePinnedDecoderCaches(
  activePyodideVersion: string = PINNED_PYODIDE_VERSION,
  activeFmsaveVersion: string = PINNED_FMSAVE_VERSION,
): Promise<number> {
  try {
    let deleted = 0;
    const targets: ReadonlyArray<readonly [string, string, RegExp, string]> = [
      [FM_PYODIDE_CACHE_NAME, 'cdn.jsdelivr.net', PYODIDE_VERSION_PATH_RE, activePyodideVersion],
      [
        FM_PYTHON_WHEELS_CACHE_NAME,
        'files.pythonhosted.org',
        FMSAVE_WHEEL_FILENAME_RE,
        activeFmsaveVersion,
      ],
    ];
    for (const [bucket, host, re, active] of targets) {
      deleted += await purgeStaleVersionedCacheBucket(bucket, active, (p) =>
        p.hostname.toLowerCase() === host ? (p.pathname.match(re)?.[1] ?? null) : null,
      );
    }
    return deleted;
  } catch {
    return 0;
  }
}
