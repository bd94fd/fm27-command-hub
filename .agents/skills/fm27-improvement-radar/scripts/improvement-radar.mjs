#!/usr/bin/env node
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * External-first Improvement Radar runner for FM27 Command Hub (R105).
 * Reads TOOLING-WATCHLIST.md to avoid duplicate/rejected suggestions, checks
 * watched FM27 repos + GitHub search across three external buckets, runs a
 * light internal health snapshot, and writes a JSON + Markdown dossier to
 * .agents_tmp/improvement-radar/.
 *
 * Usage:
 *   npm run radar:sweep
 *   npm run radar:sweep -- --limit=5 --out=.agents_tmp/improvement-radar
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  evaluateRadarCandidate,
  formatRadarMarkdownReport,
  isRecentlyPushed,
  parseWatchlistEntries,
  rankRadarShortlist,
} from '../../../../src/utils/improvementRadar.ts';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, '..', '..', '..', '..');

const args = process.argv.slice(2);
const outArg = args.find((a) => a.startsWith('--out='));
const limitArg = args.find((a) => a.startsWith('--limit='));
const jsonMode = args.includes('--json');

const outDir = outArg
  ? path.resolve(repoRoot, outArg.slice('--out='.length))
  : path.join(repoRoot, '.agents_tmp', 'improvement-radar');
const shortlistLimit = Math.max(
  1,
  Math.min(5, Number.parseInt(limitArg ? limitArg.slice('--limit='.length) : '5', 10) || 5),
);

const WATCHED_GITHUB_REPOS = [
  'rhiever/fmsave',
  'mavarobli/FMSuperScout',
  'PolygonPhaseAbyss/fm27-contract-hunter-2026',
  'osnsyc/FMMatchLens',
  'caiograco289/Fm-Match-Lab',
  'barak14/fm-editor',
  'pbakaus/impeccable',
];

const GITHUB_SEARCH_QUERIES = [
  {
    bucket: 'fm27-community',
    query: 'fm27 OR fmsave OR "football manager 27" OR "football manager 26" in:name,description',
  },
  {
    bucket: 'ai-skills-qa',
    query: '"agent skills" OR "promptfoo" OR "mobile ux audit" stars:>20',
  },
  {
    bucket: 'mobile-ai-web',
    query: 'pyodide workbox OR "pyodide" "service worker" OR "@google/genai" vite stars:>15',
  },
];

function getGithubHeaders() {
  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'fm27-command-hub-improvement-radar',
  };
  let token = process.env.GITHUB_TOKEN || '';
  if (!token) {
    try {
      token = execFileSync('gh', ['auth', 'token'], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim();
    } catch {
      token = '';
    }
  }
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

async function fetchJson(url, headers) {
  const res = await fetch(url, {
    headers,
    signal: AbortSignal.timeout(12_000),
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  return res.json();
}

async function checkWatchedRepo(slug, headers, nowMs) {
  try {
    const data = await fetchJson(`https://api.github.com/repos/${slug}`, headers);
    const pushedAt = typeof data.pushed_at === 'string' ? data.pushed_at.slice(0, 10) : null;
    return {
      slug,
      pushedAt,
      stars: data.stargazers_count ?? 0,
      status: pushedAt ? `pushed ${pushedAt}` : 'unknown',
      recentlyActive: isRecentlyPushed(data.pushed_at ?? null, nowMs, 30),
    };
  } catch (err) {
    return {
      slug,
      pushedAt: null,
      stars: 0,
      status: `error: ${err?.message || String(err)}`,
      recentlyActive: false,
    };
  }
}

async function searchGithubBucket({ bucket, query }, headers) {
  const url =
    `https://api.github.com/search/repositories?q=${encodeURIComponent(query)}` +
    '&sort=updated&order=desc&per_page=8';
  try {
    const data = await fetchJson(url, headers);
    const items = Array.isArray(data.items) ? data.items : [];
    return items.map((repo) => ({
      slug: String(repo.full_name || ''),
      name: String(repo.name || ''),
      url: String(repo.html_url || ''),
      bucket,
      description: String(repo.description || '').trim(),
      licence: repo.license?.spdx_id && repo.license.spdx_id !== 'NOASSERTION' ? repo.license.spdx_id : null,
      stars: Number(repo.stargazers_count || 0),
      pushedAt: typeof repo.pushed_at === 'string' ? repo.pushed_at : null,
      archived: Boolean(repo.archived),
    }));
  } catch (err) {
    return [
      {
        error: `GitHub search failed for ${bucket}: ${err?.message || String(err)}`,
      },
    ];
  }
}

function collectLightInternalHealth() {
  const notes = [];
  const pkgPath = path.join(repoRoot, 'package.json');
  if (fs.existsSync(pkgPath)) {
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    const deps = pkg.dependencies || {};
    notes.push(
      `Core runtime stack: React ${deps.react || '?'}, Vite ${deps.vite || '?'}, @google/genai ${deps['@google/genai'] || '?'}, vite-plugin-pwa ${deps['vite-plugin-pwa'] || '?'}.`,
    );
  }

  try {
    const fmsaveOut = execFileSync(
      process.execPath,
      [path.join(repoRoot, 'scripts', 'check-fmsave-upstream.mjs')],
      { cwd: repoRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
    ).trim();
    const firstLine = fmsaveOut.split(/\r?\n/).find((l) => l.trim().length > 0);
    if (firstLine) notes.push(`fmsave check: ${firstLine.trim()}`);
  } catch (err) {
    const msg = err?.stdout ? String(err.stdout).trim().split(/\r?\n/)[0] : err?.message;
    notes.push(`fmsave check note: ${msg || 'unavailable offline'}`);
  }

  const knownIssuesPath = path.join(repoRoot, 'docs', 'known-issues.md');
  if (fs.existsSync(knownIssuesPath)) {
    const issuesMd = fs.readFileSync(knownIssuesPath, 'utf8');
    const openMatches = issuesMd.match(/\|\s*Open\s*\|/gi) || [];
    notes.push(`Known issues ledger: ${openMatches.length} open item(s) in docs/known-issues.md.`);
  }

  const roadmapPath = path.join(repoRoot, 'ROADMAP.md');
  if (fs.existsSync(roadmapPath)) {
    const roadmapMd = fs.readFileSync(roadmapPath, 'utf8');
    const nextMatch = roadmapMd.match(/^\-\s+\*\*Next up:\*\*\s*(.+)$/m);
    if (nextMatch?.[1]) {
      notes.push(`Roadmap status: ${nextMatch[1].trim()}`);
    }
  }

  return notes;
}

async function main() {
  const nowMs = Date.now();
  const watchlistPath = path.join(repoRoot, 'TOOLING-WATCHLIST.md');
  const watchlistMd = fs.existsSync(watchlistPath) ? fs.readFileSync(watchlistPath, 'utf8') : '';
  const watchlist = parseWatchlistEntries(watchlistMd);
  const headers = getGithubHeaders();

  const watchedPulses = await Promise.all(
    WATCHED_GITHUB_REPOS.map((slug) => checkWatchedRepo(slug, headers, nowMs)),
  );

  const searchBatches = await Promise.all(
    GITHUB_SEARCH_QUERIES.map((q) => searchGithubBucket(q, headers)),
  );

  const lightHealthNotes = collectLightInternalHealth();
  const seenSlugs = new Set();
  const rawCandidates = [];

  for (const batch of searchBatches) {
    for (const item of batch) {
      if ('error' in item) {
        lightHealthNotes.push(item.error);
        continue;
      }
      const key = item.slug.toLowerCase();
      if (!key || seenSlugs.has(key)) continue;
      seenSlugs.add(key);
      rawCandidates.push(item);
    }
  }

  const evaluated = rawCandidates.map((candidate) =>
    evaluateRadarCandidate(candidate, watchlist, nowMs),
  );
  const skippedCount = evaluated.filter((item) => item.verdict === 'skip').length;
  const shortlist = rankRadarShortlist(evaluated, shortlistLimit);

  const report = {
    generatedAt: new Date(nowMs).toISOString(),
    watchedPulses,
    shortlist,
    skippedCount,
    lightHealthNotes,
  };

  fs.mkdirSync(outDir, { recursive: true });
  const jsonPath = path.join(outDir, 'report.json');
  const mdPath = path.join(outDir, 'report.md');
  const markdown = formatRadarMarkdownReport(report);

  fs.writeFileSync(jsonPath, JSON.stringify(report, null, 2) + '\n', 'utf8');
  fs.writeFileSync(mdPath, markdown + '\n', 'utf8');

  if (jsonMode) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(markdown);
    console.log(`\nSaved dossier to ${path.relative(repoRoot, mdPath)}`);
  }
}

await main();
