#!/usr/bin/env node
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Live Knowledge Base, Guidance Registry & Role Catalog citation URL audit (R278 / R395).
 *
 * Extracts every unique citation URL from:
 *   - src/data/fm27KnowledgeBase.ts
 *   - src/data/fm27GuidanceRegistry.ts
 *   - src/data/fm27Roles.json
 *
 * Probing strategy:
 *   - Direct hosts: HTTP HEAD (with GET fallback on 403/405), requiring HTTP 2xx.
 *   - community.sports-interactive.com: verifies forum topic IDs against the
 *     official Steam News API feed for FM27 (appid 4530370) so Cloudflare HTTP
 *     403 challenges do not trigger false failures on real patch threads while
 *     fabricated or unconfirmed topic IDs still fail.
 *
 * Usage:
 *   npm run check:kb-sources
 *   node scripts/check-kb-sources.mjs --json
 *   node scripts/check-kb-sources.mjs --report-file=/tmp/kb-sources-report.json
 *   node scripts/check-kb-sources.mjs --test-url=https://example.com/404
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const defaultRepoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const FM27_STEAM_APP_ID = 4530370;
export const STEAM_NEWS_API_URL = `https://api.steampowered.com/ISteamNews/GetNewsForApp/v2/?appid=${FM27_STEAM_APP_ID}&count=50&maxlength=0`;
export const KB_SOURCE_FILES = [
  'src/data/fm27KnowledgeBase.ts',
  'src/data/fm27GuidanceRegistry.ts',
  'src/data/fm27Roles.json',
];

const SI_FORUM_HOST = 'community.sports-interactive.com';
const SI_TOPIC_PATH_RE = /\/forums\/topic\/(\d+)(?:-[^/?#]*)?\/?$/i;
const SI_TOPIC_IN_TEXT_RE = /community\.sports-interactive\.com\/forums\/topic\/(\d+)/gi;
const CITATION_URL_RE = /['"]?\b(?:sourceUrl|url)\b['"]?\s*:\s*['"](https?:\/\/[^'"]+)['"]/g;
const USER_AGENT = 'fm27-command-hub-kb-source-audit';

/**
 * Extracts all unique citation URLs and the source files that reference them.
 * @param {string} [repoRoot]
 * @returns {Array<{ url: string, files: string[] }>}
 */
export function extractCitationUrls(repoRoot = defaultRepoRoot) {
  const byUrl = new Map();
  for (const relFile of KB_SOURCE_FILES) {
    const absPath = path.join(repoRoot, relFile);
    const content = fs.readFileSync(absPath, 'utf8');
    for (const match of content.matchAll(CITATION_URL_RE)) {
      const url = match[1].trim();
      if (!byUrl.has(url)) {
        byUrl.set(url, new Set());
      }
      byUrl.get(url).add(relFile);
    }
  }
  return [...byUrl.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([url, files]) => ({ url, files: [...files].sort() }));
}

/**
 * Extracts the numeric topic ID from a Sports Interactive forum URL, or null.
 * @param {string} url
 * @returns {string | null}
 */
export function extractSiTopicId(url) {
  try {
    const parsed = new URL(url);
    if (parsed.hostname !== SI_FORUM_HOST) return null;
    const match = parsed.pathname.match(SI_TOPIC_PATH_RE);
    return match ? match[1] : null;
  } catch {
    return null;
  }
}

/**
 * Queries the official Steam News API for FM27 (appid 4530370) and collects
 * all Sports Interactive forum topic IDs referenced in official announcements.
 * @param {typeof fetch} [fetchImpl]
 * @param {number} [timeoutMs]
 */
export async function fetchSteamConfirmedSiTopics(fetchImpl = fetch, timeoutMs = 15_000) {
  try {
    const res = await fetchImpl(STEAM_NEWS_API_URL, {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      return {
        ok: false,
        topicIds: new Map(),
        error: `Steam News API returned HTTP ${res.status}`,
      };
    }
    const payload = await res.json();
    const items = Array.isArray(payload?.appnews?.newsitems) ? payload.appnews.newsitems : [];
    const topicIds = new Map();
    for (const item of items) {
      const text = `${item?.contents ?? ''} ${item?.url ?? ''}`;
      for (const match of text.matchAll(SI_TOPIC_IN_TEXT_RE)) {
        const topicId = match[1];
        if (!topicIds.has(topicId)) {
          topicIds.set(topicId, {
            gid: String(item?.gid ?? ''),
            title: String(item?.title ?? ''),
            url: String(item?.url ?? ''),
          });
        }
      }
    }
    return { ok: true, topicIds, error: null };
  } catch (err) {
    return {
      ok: false,
      topicIds: new Map(),
      error: err?.message || String(err),
    };
  }
}

async function probeDirectHttp(url, fetchImpl, timeoutMs) {
  const headers = { 'User-Agent': USER_AGENT };
  const headRes = await fetchImpl(url, {
    method: 'HEAD',
    redirect: 'follow',
    headers,
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (headRes.status >= 200 && headRes.status < 300) {
    return { ok: true, httpStatus: headRes.status };
  }
  if (headRes.status === 403 || headRes.status === 405) {
    const getRes = await fetchImpl(url, {
      method: 'GET',
      redirect: 'follow',
      headers,
      signal: AbortSignal.timeout(timeoutMs),
    });
    return {
      ok: getRes.status >= 200 && getRes.status < 300,
      httpStatus: getRes.status,
    };
  }
  return { ok: false, httpStatus: headRes.status };
}

/**
 * Probes a single citation URL using direct HTTP or Steam News topic verification.
 * @param {{ url: string, files: string[] }} entry
 * @param {{ fetchImpl?: typeof fetch, steamTopics: { ok: boolean, topicIds: Map<string, { gid: string, title: string, url: string }>, error: string | null }, timeoutMs?: number }} options
 */
export async function probeCitationUrl(
  entry,
  { fetchImpl = fetch, steamTopics, timeoutMs = 15_000 },
) {
  const { url, files } = entry;
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return {
      url,
      files,
      ok: false,
      method: 'invalid-url',
      httpStatus: null,
      reason: 'Malformed URL',
    };
  }

  if (parsed.hostname === SI_FORUM_HOST) {
    const topicId = extractSiTopicId(url);
    if (!topicId) {
      return {
        url,
        files,
        ok: false,
        method: 'steam-news-api',
        httpStatus: null,
        reason: 'Sports Interactive URL does not match /forums/topic/<id>-<slug>/',
      };
    }

    const confirmed = steamTopics.topicIds.get(topicId);
    if (confirmed) {
      return {
        url,
        files,
        ok: true,
        method: 'steam-news-api',
        httpStatus: null,
        topicId,
        reason: `Topic ${topicId} confirmed in Steam News API (appid ${FM27_STEAM_APP_ID}, gid ${confirmed.gid})`,
      };
    }

    // Fallback to direct HTTP probe in case topic is live without Cloudflare block
    try {
      const direct = await probeDirectHttp(url, fetchImpl, timeoutMs);
      if (direct.ok) {
        return {
          url,
          files,
          ok: true,
          method: 'http-direct',
          httpStatus: direct.httpStatus,
          topicId,
          reason: `HTTP ${direct.httpStatus}`,
        };
      }
      return {
        url,
        files,
        ok: false,
        method: 'steam-news-api',
        httpStatus: direct.httpStatus,
        topicId,
        reason: steamTopics.ok
          ? `Topic ${topicId} not confirmed in Steam News API (appid ${FM27_STEAM_APP_ID}) and direct probe returned HTTP ${direct.httpStatus}`
          : `Steam News API error (${steamTopics.error}) and direct probe returned HTTP ${direct.httpStatus}`,
      };
    } catch (err) {
      return {
        url,
        files,
        ok: false,
        method: 'steam-news-api',
        httpStatus: null,
        topicId,
        reason: steamTopics.ok
          ? `Topic ${topicId} not confirmed in Steam News API (appid ${FM27_STEAM_APP_ID}) and direct probe failed: ${err?.message || String(err)}`
          : `Steam News API error (${steamTopics.error}) and direct probe failed: ${err?.message || String(err)}`,
      };
    }
  }

  try {
    const direct = await probeDirectHttp(url, fetchImpl, timeoutMs);
    return {
      url,
      files,
      ok: direct.ok,
      method: 'http-direct',
      httpStatus: direct.httpStatus,
      reason: `HTTP ${direct.httpStatus}`,
    };
  } catch (err) {
    return {
      url,
      files,
      ok: false,
      method: 'http-direct',
      httpStatus: null,
      reason: `Network error: ${err?.message || String(err)}`,
    };
  }
}

/**
 * Runs the full citation URL liveness audit.
 * @param {{ repoRoot?: string, urls?: Array<{ url: string, files: string[] }>, fetchImpl?: typeof fetch, timeoutMs?: number }} [options]
 */
export async function auditKbSources({
  repoRoot = defaultRepoRoot,
  urls,
  fetchImpl = fetch,
  timeoutMs = 15_000,
} = {}) {
  const entries = urls ?? extractCitationUrls(repoRoot);
  const needsSteam = entries.some((entry) => {
    try {
      return new URL(entry.url).hostname === SI_FORUM_HOST;
    } catch {
      return false;
    }
  });

  const steamTopics = needsSteam
    ? await fetchSteamConfirmedSiTopics(fetchImpl, timeoutMs)
    : { ok: true, topicIds: new Map(), error: null };

  const results = await Promise.all(
    entries.map((entry) => probeCitationUrl(entry, { fetchImpl, steamTopics, timeoutMs })),
  );

  const failures = results.filter((r) => !r.ok);
  return {
    generatedAt: new Date().toISOString(),
    hasFailures: failures.length > 0 || results.length === 0,
    totalUrls: results.length,
    passedCount: results.length - failures.length,
    failedCount: failures.length,
    steamAppId: FM27_STEAM_APP_ID,
    steamConfirmedTopics: [...steamTopics.topicIds.keys()].sort(),
    results,
    failures,
  };
}

export function formatSummaryMarkdown(report) {
  const lines = [
    '## FM27 Knowledge Base Citation Link Audit',
    '',
    `- **Total unique URLs:** ${report.totalUrls}`,
    `- **Passed:** ${report.passedCount}`,
    `- **Failed:** ${report.failedCount}`,
    `- **Steam News confirmed SI topics (appid ${report.steamAppId}):** ${report.steamConfirmedTopics.join(', ') || 'none'}`,
    '',
    '| Status | Method | URL | Detail |',
    '| :--- | :--- | :--- | :--- |',
    ...report.results.map(
      (r) => `| ${r.ok ? 'PASS' : 'FAIL'} | \`${r.method}\` | ${r.url} | ${r.reason} |`,
    ),
    '',
  ];
  return lines.join('\n');
}

const isDirectExecution =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectExecution) {
  const args = process.argv.slice(2);
  const jsonMode = args.includes('--json');
  const summaryArg = args.find((a) => a.startsWith('--summary-file='));
  const reportArg = args.find((a) => a.startsWith('--report-file='));
  const testUrls = args
    .filter((a) => a.startsWith('--test-url='))
    .map((a) => ({ url: a.slice('--test-url='.length), files: ['--test-url'] }));

  const summaryFile = summaryArg
    ? path.resolve(defaultRepoRoot, summaryArg.slice('--summary-file='.length))
    : process.env.GITHUB_STEP_SUMMARY || '';
  const reportFile = reportArg
    ? path.resolve(defaultRepoRoot, reportArg.slice('--report-file='.length))
    : '';

  const report = await auditKbSources(testUrls.length > 0 ? { urls: testUrls } : {});

  if (summaryFile) {
    fs.mkdirSync(path.dirname(summaryFile), { recursive: true });
    fs.appendFileSync(summaryFile, formatSummaryMarkdown(report) + '\n', 'utf8');
  }

  if (reportFile) {
    fs.mkdirSync(path.dirname(reportFile), { recursive: true });
    fs.writeFileSync(reportFile, JSON.stringify(report, null, 2) + '\n', 'utf8');
  }

  if (jsonMode) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(
      `=== FM27 KB Source Link Audit (${report.passedCount}/${report.totalUrls} passed) ===`,
    );
    for (const r of report.results) {
      const tag = r.ok ? 'PASS' : 'FAIL';
      console.log(`  [${tag}] ${r.url} (${r.method}: ${r.reason})`);
    }
  }

  if (report.hasFailures) {
    process.exit(1);
  }
}
