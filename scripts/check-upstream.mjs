#!/usr/bin/env node
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Unified upstream check for FM27 Command Hub (R69 / R227).
 * Checks:
 *  1. Pinned fmsave decoder version across all 5 pin sites vs PyPI
 *  2. All watched FM27 ecosystem & tooling GitHub repos parsed from TOOLING-WATCHLIST.md
 *  3. npm outdated summary (read-only report)
 *
 * Usage:
 *   npm run check:upstream
 *   node scripts/check-upstream.mjs --summary-file=/tmp/summary.md --report-file=/tmp/report.json
 *   node scripts/check-upstream.mjs --json
 */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readWatchlistRepos } from './lib/watchlist.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const args = process.argv.slice(2);
const jsonMode = args.includes('--json');
const summaryArg = args.find((a) => a.startsWith('--summary-file='));
const reportArg = args.find((a) => a.startsWith('--report-file='));
const summaryFile = summaryArg
  ? path.resolve(repoRoot, summaryArg.slice('--summary-file='.length))
  : process.env.GITHUB_STEP_SUMMARY || '';
const reportFile = reportArg
  ? path.resolve(repoRoot, reportArg.slice('--report-file='.length))
  : '';

function runFmsaveCheck() {
  const result = spawnSync(
    process.execPath,
    [path.join(repoRoot, 'scripts', 'check-fmsave-upstream.mjs'), '--json'],
    { cwd: repoRoot, encoding: 'utf8' },
  );
  let parsed = null;
  try {
    parsed = JSON.parse((result.stdout || '').trim());
  } catch {
    parsed = {
      pins: [],
      missingSites: [],
      uniquePinned: [],
      pinMismatch: result.status === 2,
      latest: null,
      behind: false,
      pypiError: (result.stderr || result.stdout || 'check-fmsave-upstream failed').trim(),
    };
  }
  return { exitCode: result.status ?? 1, ...parsed };
}

async function checkGithubRepo(slug) {
  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'fm27-command-hub-upstream-check',
  };
  if (process.env.GITHUB_TOKEN) {
    headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  }
  try {
    const res = await fetch(`https://api.github.com/repos/${slug}`, {
      headers,
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return { slug, status: `HTTP ${res.status}`, pushedAt: null, stars: null };
    const data = await res.json();
    const pushed = typeof data.pushed_at === 'string' ? data.pushed_at.slice(0, 10) : null;
    return {
      slug,
      status: pushed ? `pushed ${pushed}` : 'unknown',
      pushedAt: pushed,
      stars: data.stargazers_count ?? 0,
    };
  } catch (err) {
    return {
      slug,
      status: `error: ${err?.message || String(err)}`,
      pushedAt: null,
      stars: null,
    };
  }
}

function checkNpmOutdated() {
  const result = spawnSync('npm', ['outdated', '--json'], {
    cwd: repoRoot,
    encoding: 'utf8',
    maxBuffer: 5 * 1024 * 1024,
  });
  const raw = (result.stdout || '').trim();
  if (!raw) {
    return { count: 0, packages: {} };
  }
  try {
    const parsed = JSON.parse(raw);
    const packages = parsed && typeof parsed === 'object' ? parsed : {};
    return { count: Object.keys(packages).length, packages };
  } catch {
    return { count: 0, packages: {} };
  }
}

function formatSummaryMarkdown(report) {
  const lines = [
    '## Weekly Upstream & Tooling Check',
    '',
    '### 1. `fmsave` Decoder Pins',
    '',
    `- **Pinned:** \`${report.fmsave.uniquePinned.join(', ') || 'none'}\``,
    `- **Latest on PyPI:** \`${report.fmsave.latest ?? (report.fmsave.pypiError ? `unavailable (${report.fmsave.pypiError})` : 'unknown')}\``,
    `- **Internal Pin Status:** ${report.fmsave.pinMismatch ? 'MISMATCH / MISSING' : 'All 5 sites synced'}`,
    `- **Drift Status:** ${report.hasDrift ? 'Drift detected' : 'Up to date'}`,
    '',
    '| Pin Site | Version |',
    '| :--- | :--- |',
    ...report.fmsave.pins.map((pin) => `| \`${pin.site}\` | \`${pin.version}\` |`),
  ];

  if (report.fmsave.missingSites.length > 0) {
    lines.push('', `**Missing pin sites:** ${report.fmsave.missingSites.join(', ')}`);
  }

  lines.push(
    '',
    `### 2. Watched Repositories (${report.watchedRepos.length} from \`TOOLING-WATCHLIST.md\`)`,
    '',
    '| Repository | Status | Stars |',
    '| :--- | :--- | ---: |',
    ...report.watchedRepos.map(
      (repo) => `| \`${repo.slug}\` | ${repo.status} | ${repo.stars ?? '—'} |`,
    ),
    '',
    '### 3. npm Outdated Summary',
    '',
    `- **Outdated packages:** ${report.npmOutdated.count}`,
    '',
  );
  return lines.join('\n');
}

const fmsave = runFmsaveCheck();
const watchedSlugs = readWatchlistRepos(repoRoot);
const watchedRepos = await Promise.all(watchedSlugs.map(checkGithubRepo));
const npmOutdated = checkNpmOutdated();
const hasDrift = Boolean(fmsave.pinMismatch || fmsave.behind);

const report = {
  generatedAt: new Date().toISOString(),
  hasDrift,
  fmsave,
  watchedRepos,
  npmOutdated: {
    count: npmOutdated.count,
    packages: Object.keys(npmOutdated.packages),
  },
};

const summaryMarkdown = formatSummaryMarkdown(report);

if (summaryFile) {
  fs.mkdirSync(path.dirname(summaryFile), { recursive: true });
  fs.appendFileSync(summaryFile, summaryMarkdown + '\n', 'utf8');
}

if (reportFile) {
  fs.mkdirSync(path.dirname(reportFile), { recursive: true });
  fs.writeFileSync(reportFile, JSON.stringify(report, null, 2) + '\n', 'utf8');
}

if (jsonMode) {
  console.log(JSON.stringify(report, null, 2));
} else {
  console.log('=== 1. fmsave PyPI Check ===');
  console.log(`Pinned fmsave: ${fmsave.uniquePinned.join(', ') || '(none)'}`);
  for (const pin of fmsave.pins) console.log(`  ${pin.site}: ${pin.version}`);
  if (fmsave.missingSites.length > 0) {
    console.error(`Missing pin sites: ${fmsave.missingSites.join(', ')}`);
  }
  if (fmsave.latest) {
    console.log(`Latest fmsave on PyPI: ${fmsave.latest}`);
    console.log(fmsave.behind ? 'A newer fmsave release is available.' : 'Up to date.');
  } else if (fmsave.pypiError) {
    console.warn(`Could not check PyPI: ${fmsave.pypiError}`);
  }

  console.log('\n=== 2. Watched FM27 & Tooling GitHub Repos ===');
  for (const r of watchedRepos) {
    const starText = typeof r.stars === 'number' ? ` (${r.stars}★)` : '';
    console.log(`  - ${r.slug}: ${r.status}${starText}`);
  }

  console.log('\n=== 3. npm Outdated Summary ===');
  if (npmOutdated.count === 0) {
    console.log('All npm dependencies are up to date.');
  } else {
    console.log(
      `${npmOutdated.count} outdated npm package(s): ${report.npmOutdated.packages.join(', ')}`,
    );
  }
}

if (fmsave.pinMismatch) {
  process.exit(2);
}
