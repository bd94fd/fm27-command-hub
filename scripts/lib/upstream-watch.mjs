/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Steam News FM27 patch watcher and Knowledge Base provenance link checker (R282).
 * Pure ESM helpers runnable directly under Node.js without tsx.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const defaultRepoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

export const STEAM_FM27_APP_ID = 4530370;
export const STEAM_NEWS_API_URL = `https://api.steampowered.com/ISteamNews/GetNewsForApp/v2/?appid=${STEAM_FM27_APP_ID}&count=20&maxlength=0&feeds=steam_community_announcements&format=json`;

const PATCH_VERSION_RE = /\b(27\.\d+\.\d+)\b/g;
const PATCH_TITLE_HINT_RE = /\b(?:update|patch|hotfix|changelist|build)\b/i;
const SI_FORUM_URL_RE = /https:\/\/community\.sports-interactive\.com\/[^\s"'<>)\]]+/gi;

function versionTuple(version) {
  return String(version || '')
    .split('.')
    .map((part) => Number.parseInt(part, 10))
    .map((part) => (Number.isFinite(part) ? part : 0));
}

/**
 * Compare two dotted numeric version strings (e.g. "27.1.1" vs "27.2.1").
 * Returns < 0 if a < b, 0 if equal, > 0 if a > b.
 *
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
export function compareSemver(a, b) {
  const left = versionTuple(a);
  const right = versionTuple(b);
  const length = Math.max(left.length, right.length);
  for (let i = 0; i < length; i += 1) {
    const delta = (left[i] ?? 0) - (right[i] ?? 0);
    if (delta !== 0) return delta;
  }
  return 0;
}

/**
 * Extract unique FM27 semantic patch versions (`27.x.y`) sorted highest-first.
 *
 * @param {string} text
 * @returns {string[]}
 */
export function extractPatchVersions(text) {
  const seen = new Set();
  for (const match of String(text || '').matchAll(PATCH_VERSION_RE)) {
    if (match[1]) seen.add(match[1]);
  }
  return [...seen].sort((a, b) => compareSemver(b, a));
}

/**
 * Extract unique Sports Interactive community forum URLs from announcement text.
 *
 * @param {string} text
 * @returns {string[]}
 */
export function extractSiForumUrls(text) {
  const urls = [];
  const seen = new Set();
  for (const match of String(text || '').matchAll(SI_FORUM_URL_RE)) {
    const cleaned = match[0].replace(/[.,;:!?]+$/, '');
    const key = cleaned.replace(/\/+$/, '').toLowerCase();
    if (!cleaned || seen.has(key)) continue;
    seen.add(key);
    urls.push(cleaned);
  }
  return urls;
}

/**
 * Read `verifiedFm27Patch` from `config/fmsave-release.json`.
 *
 * @param {string} [repoRoot]
 * @returns {string | null}
 */
export function readVerifiedFm27Patch(repoRoot = defaultRepoRoot) {
  const manifestPath = path.join(repoRoot, 'config', 'fmsave-release.json');
  try {
    const parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    const patch =
      typeof parsed?.verifiedFm27Patch === 'string' ? parsed.verifiedFm27Patch.trim() : '';
    return /^\d+\.\d+\.\d+$/.test(patch) ? patch : null;
  } catch {
    return null;
  }
}

/**
 * Parse a Steam `ISteamNews/GetNewsForApp/v2` JSON payload and extract FM27
 * patch announcements, latest version, announcement URLs, and SI forum links.
 *
 * @param {unknown} payload
 * @returns {{
 *   latestPatch: string | null,
 *   announcements: Array<{ version: string, title: string, url: string, publishedAt: string | null, forumUrls: string[] }>,
 *   announcementUrls: string[],
 *   forumUrls: string[],
 * }}
 */
export function parseSteamNewsAnnouncements(payload) {
  const items = Array.isArray(payload?.appnews?.newsitems) ? payload.appnews.newsitems : [];
  const announcements = [];

  for (const item of items) {
    const title = typeof item?.title === 'string' ? item.title.trim() : '';
    const contents = typeof item?.contents === 'string' ? item.contents : '';
    const url = typeof item?.url === 'string' ? item.url.trim() : '';

    let versions = extractPatchVersions(title);
    if (versions.length === 0 && PATCH_TITLE_HINT_RE.test(title)) {
      versions = extractPatchVersions(contents);
    }
    if (versions.length === 0) continue;

    const version = versions[0];
    const publishedAt =
      typeof item?.date === 'number' && Number.isFinite(item.date) && item.date > 0
        ? new Date(item.date * 1000).toISOString().slice(0, 10)
        : null;
    const forumUrls = extractSiForumUrls(`${title}\n${contents}`);

    announcements.push({
      version,
      title,
      url,
      publishedAt,
      forumUrls,
    });
  }

  announcements.sort((a, b) => {
    const cmp = compareSemver(b.version, a.version);
    if (cmp !== 0) return cmp;
    return String(b.publishedAt || '').localeCompare(String(a.publishedAt || ''));
  });

  const latestPatch = announcements[0]?.version ?? null;
  const announcementUrls = [...new Set(announcements.map((a) => a.url).filter(Boolean))];
  const forumUrlKeys = new Set();
  const forumUrls = [];
  for (const ann of announcements) {
    for (const forumUrl of ann.forumUrls) {
      const key = forumUrl.replace(/\/+$/, '').toLowerCase();
      if (forumUrlKeys.has(key)) continue;
      forumUrlKeys.add(key);
      forumUrls.push(forumUrl);
    }
  }

  return {
    latestPatch,
    announcements,
    announcementUrls,
    forumUrls,
  };
}

/**
 * Query Steam News API for FM27 (`appid 4530370`) and compare the latest
 * official patch against `verifiedFm27Patch` in `config/fmsave-release.json`.
 * Never throws on network or HTTP failures; returns an `error` string instead.
 *
 * @param {{
 *   repoRoot?: string,
 *   fetchImpl?: typeof fetch,
 *   timeoutMs?: number,
 *   apiUrl?: string,
 * }} [options]
 */
export async function checkSteamFm27Patch(options = {}) {
  const {
    repoRoot = defaultRepoRoot,
    fetchImpl = fetch,
    timeoutMs = 10_000,
    apiUrl = STEAM_NEWS_API_URL,
  } = options;

  const verifiedPatch = readVerifiedFm27Patch(repoRoot);
  try {
    const response = await fetchImpl(apiUrl, {
      headers: {
        Accept: 'application/json',
        'User-Agent': 'fm27-command-hub-upstream-check',
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) {
      return {
        appId: STEAM_FM27_APP_ID,
        verifiedPatch,
        latestPatch: null,
        behind: false,
        announcements: [],
        announcementUrls: [],
        forumUrls: [],
        error: `Steam News API returned HTTP ${response.status}`,
      };
    }

    const payload = await response.json();
    const parsed = parseSteamNewsAnnouncements(payload);
    const behind = Boolean(
      verifiedPatch && parsed.latestPatch && compareSemver(verifiedPatch, parsed.latestPatch) < 0,
    );

    return {
      appId: STEAM_FM27_APP_ID,
      verifiedPatch,
      latestPatch: parsed.latestPatch,
      behind,
      announcements: parsed.announcements,
      announcementUrls: parsed.announcementUrls,
      forumUrls: parsed.forumUrls,
      error: null,
    };
  } catch (err) {
    return {
      appId: STEAM_FM27_APP_ID,
      verifiedPatch,
      latestPatch: null,
      behind: false,
      announcements: [],
      announcementUrls: [],
      forumUrls: [],
      error: err?.message || String(err),
    };
  }
}

/**
 * Extract `{ entryId, label, url }` provenance records from `src/data/fm27KnowledgeBase.ts`
 * using plain Node.js string parsing (no TypeScript compiler required).
 *
 * @param {string} sourceText
 * @returns {Array<{ entryId: string, label: string, url: string }>}
 */
export function extractKnowledgeBaseSources(sourceText) {
  const text = String(sourceText || '');
  const kbStart = text.indexOf('export const FM27_KNOWLEDGE_BASE');
  if (kbStart === -1) return [];

  const kbEnd = text.indexOf('\n];', kbStart);
  const block = kbEnd === -1 ? text.slice(kbStart) : text.slice(kbStart, kbEnd);

  const records = [];
  const entryIdRe = /\bid:\s*'([^']+)'/g;
  const entryMatches = [...block.matchAll(entryIdRe)];

  for (let i = 0; i < entryMatches.length; i += 1) {
    const entryId = entryMatches[i][1];
    const startIdx = entryMatches[i].index ?? 0;
    const endIdx =
      i + 1 < entryMatches.length ? (entryMatches[i + 1].index ?? block.length) : block.length;
    const entrySlice = block.slice(startIdx, endIdx);

    const sourcesMatch = entrySlice.match(/\bsources:\s*\[([\s\S]*?)\]/);
    if (!sourcesMatch) continue;

    const sourcesBlock = sourcesMatch[1];
    const sourceObjRe = /\{[\s\S]*?\}/g;
    for (const objMatch of sourcesBlock.matchAll(sourceObjRe)) {
      const objText = objMatch[0];
      const urlMatch = objText.match(/\burl:\s*'([^']+)'/);
      if (!urlMatch?.[1]) continue;
      const labelMatch = objText.match(/\blabel:\s*'([^']+)'/);
      records.push({
        entryId,
        label: labelMatch?.[1] ?? '',
        url: urlMatch[1],
      });
    }
  }

  return records;
}

/**
 * Read provenance source records from `src/data/fm27KnowledgeBase.ts`.
 *
 * @param {string} [repoRoot]
 * @returns {Array<{ entryId: string, label: string, url: string }>}
 */
export function readKnowledgeBaseSources(repoRoot = defaultRepoRoot) {
  const kbPath = path.join(repoRoot, 'src', 'data', 'fm27KnowledgeBase.ts');
  if (!fs.existsSync(kbPath)) return [];
  const sourceText = fs.readFileSync(kbPath, 'utf8');
  return extractKnowledgeBaseSources(sourceText);
}

async function probeUrl(url, method, fetchImpl, timeoutMs) {
  const res = await fetchImpl(url, {
    method,
    redirect: 'follow',
    headers: {
      'User-Agent': 'fm27-command-hub-upstream-check',
    },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (method === 'GET' && res?.body && typeof res.body.cancel === 'function') {
    await res.body.cancel().catch(() => {});
  }
  return {
    ok: res.status >= 200 && res.status < 300,
    status: res.status,
    finalUrl: typeof res.url === 'string' && res.url ? res.url : url,
    redirected: Boolean(res.redirected),
    method,
    error: res.status >= 200 && res.status < 300 ? null : `HTTP ${res.status}`,
  };
}

/**
 * Validate a single provenance URL using HTTP HEAD with fallback to GET
 * and one retry on persistent failure.
 *
 * @param {string} url
 * @param {{ fetchImpl?: typeof fetch, timeoutMs?: number, retryDelayMs?: number }} [options]
 */
export async function checkSingleKnowledgeUrl(url, options = {}) {
  const { fetchImpl = fetch, timeoutMs = 10_000, retryDelayMs = 250 } = options;

  let lastResult = null;
  try {
    const headResult = await probeUrl(url, 'HEAD', fetchImpl, timeoutMs);
    if (headResult.ok) return headResult;
    lastResult = headResult;
  } catch (err) {
    lastResult = {
      ok: false,
      status: null,
      finalUrl: url,
      redirected: false,
      method: 'HEAD',
      error: err?.message || String(err),
    };
  }

  // Fall back to GET (some servers reject HEAD with 403/405/501 or drop connections),
  // retrying once so transient errors do not trigger false alerts.
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (attempt > 0 && retryDelayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
    }
    try {
      const getResult = await probeUrl(url, 'GET', fetchImpl, timeoutMs);
      if (getResult.ok) return getResult;
      lastResult = getResult;
    } catch (err) {
      lastResult = {
        ok: false,
        status: null,
        finalUrl: url,
        redirected: false,
        method: 'GET',
        error: err?.message || String(err),
      };
    }
  }

  return lastResult;
}

/**
 * Check all provenance URLs in `src/data/fm27KnowledgeBase.ts`, deduplicating
 * network requests per unique URL while reporting every affected entry ID.
 *
 * @param {{
 *   repoRoot?: string,
 *   fetchImpl?: typeof fetch,
 *   timeoutMs?: number,
 *   retryDelayMs?: number,
 * }} [options]
 */
export async function checkKnowledgeBaseLinks(options = {}) {
  const {
    repoRoot = defaultRepoRoot,
    fetchImpl = fetch,
    timeoutMs = 10_000,
    retryDelayMs = 250,
  } = options;

  const sources = readKnowledgeBaseSources(repoRoot);
  const uniqueUrls = [...new Set(sources.map((s) => s.url))];

  const checkedMap = new Map();
  await Promise.all(
    uniqueUrls.map(async (url) => {
      const probe = await checkSingleKnowledgeUrl(url, { fetchImpl, timeoutMs, retryDelayMs });
      checkedMap.set(url, probe);
    }),
  );

  const results = sources.map((source) => {
    const probe = checkedMap.get(source.url);
    return {
      entryId: source.entryId,
      label: source.label,
      url: source.url,
      ok: Boolean(probe?.ok),
      status: probe?.status ?? null,
      finalUrl: probe?.finalUrl ?? source.url,
      redirected: Boolean(probe?.redirected),
      method: probe?.method ?? 'HEAD',
      error: probe?.error ?? null,
    };
  });

  const broken = results.filter((r) => !r.ok);
  return {
    checked: results.length,
    uniqueUrls: uniqueUrls.length,
    healthy: results.length - broken.length,
    brokenCount: broken.length,
    results,
    broken,
  };
}
