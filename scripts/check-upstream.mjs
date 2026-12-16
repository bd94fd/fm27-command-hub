#!/usr/bin/env node
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Unified upstream check for FM27 Command Hub (R69 / R227 / R282).
 * Checks:
 *  1. Pinned fmsave decoder version across all 5 pin sites vs PyPI
 *  2. All watched FM27 ecosystem & tooling GitHub repos parsed from TOOLING-WATCHLIST.md
 *  3. npm outdated summary (read-only report)
 *  4. Official FM27 Steam News patch announcements (appid 4530370) vs config/fmsave-release.json
 *  5. Provenance URL health for every source in src/data/fm27KnowledgeBase.ts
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
import { checkKnowledgeBaseLinks, checkSteamFm27Patch } from './lib/upstream-watch.mjs';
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
    `- **Drift Status:** ${report.hasFmsaveDrift ? 'Drift detected' : 'Up to date'}`,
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
    `### 4. FM27 Steam Patch Watch (AppID \`${report.fm27Patch.appId}\`)`,
    '',
    `- **Verified FM27 Patch (\`config/fmsave-release.json\`):** \`${report.fm27Patch.verifiedPatch ?? 'unknown'}\``,
    `- **Latest Steam News Patch:** \`${report.fm27Patch.latestPatch ?? (report.fm27Patch.error ? `unavailable (${report.fm27Patch.error})` : 'none detected')}\``,
    `- **Patch Drift Status:** ${report.fm27Patch.behind ? 'Drift detected (newer Steam patch available)' : report.fm27Patch.error ? 'Warning (Steam News unavailable)' : 'Up to date'}`,
  );

  if (report.fm27Patch.announcements.length > 0) {
    lines.push(
      '',
      '| Version | Published | Announcement |',
      '| :--- | :--- | :--- |',
      ...report.fm27Patch.announcements
        .slice(0, 5)
        .map(
          (item) =>
            `| \`${item.version}\` | ${item.publishedAt ?? '—'} | ${item.url ? `[${item.title}](${item.url})` : item.title} |`,
        ),
    );
  }

  if (report.fm27Patch.forumUrls.length > 0) {
    lines.push('', '**Extracted Sports Interactive forum links:**');
    for (const forumUrl of report.fm27Patch.forumUrls) {
      lines.push(`- ${forumUrl}`);
    }
  }

  lines.push(
    '',
    '### 5. Knowledge Base Provenance Links (`src/data/fm27KnowledgeBase.ts`)',
    '',
    `- **Checked entries:** ${report.knowledgeLinks.checked} (${report.knowledgeLinks.uniqueUrls} unique URLs)`,
    `- **Healthy:** ${report.knowledgeLinks.healthy}`,
    `- **Broken / unreachable:** ${report.knowledgeLinks.brokenCount}`,
  );

  if (report.knowledgeLinks.broken.length > 0) {
    lines.push(
      '',
      '| Entry ID | Status | URL |',
      '| :--- | :--- | :--- |',
      ...report.knowledgeLinks.broken.map(
        (item) =>
          `| \`${item.entryId}\` | ${item.status ? `HTTP ${item.status}` : item.error || 'error'} | ${item.url} |`,
      ),
    );
  }

  lines.push('');
  return lines.join('\n');
}

const fmsave = runFmsaveCheck();
const watchedSlugs = readWatchlistRepos(repoRoot);
const [watchedRepos, fm27Patch, knowledgeLinks] = await Promise.all([
  Promise.all(watchedSlugs.map(checkGithubRepo)),
  checkSteamFm27Patch({ repoRoot }),
  checkKnowledgeBaseLinks({ repoRoot }),
]);
const npmOutdated = checkNpmOutdated();
const hasFmsaveDrift = Boolean(fmsave.pinMismatch || fmsave.behind);
const hasPatchDrift = Boolean(fm27Patch.behind);
const hasBrokenKnowledgeLinks = knowledgeLinks.brokenCount > 0;
const hasDrift = Boolean(hasFmsaveDrift || hasPatchDrift || hasBrokenKnowledgeLinks);

const report = {
  generatedAt: new Date().toISOString(),
  hasDrift,
  hasFmsaveDrift,
  hasPatchDrift,
  hasBrokenKnowledgeLinks,
  fmsave,
  fm27Patch,
  knowledgeLinks,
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

  console.log(`\n=== 4. FM27 Steam Patch Watch (AppID ${fm27Patch.appId}) ===`);
  console.log(`Verified FM27 patch: ${fm27Patch.verifiedPatch ?? '(unknown)'}`);
  if (fm27Patch.error) {
    console.warn(`Could not check Steam News: ${fm27Patch.error}`);
  } else if (fm27Patch.latestPatch) {
    console.log(`Latest Steam News patch: ${fm27Patch.latestPatch}`);
    console.log(
      fm27Patch.behind
        ? 'A newer official FM27 patch is available on Steam News.'
        : 'FM27 verified patch is up to date with Steam News.',
    );
  } else {
    console.log('No FM27 semantic patch versions detected in recent Steam News announcements.');
  }

  console.log('\n=== 5. Knowledge Base Provenance Links ===');
  console.log(
    `Checked ${knowledgeLinks.checked} source entries (${knowledgeLinks.uniqueUrls} unique URLs): ${knowledgeLinks.healthy} healthy, ${knowledgeLinks.brokenCount} broken.`,
  );
  for (const item of knowledgeLinks.broken) {
    console.warn(
      `  - [${item.entryId}] ${item.status ? `HTTP ${item.status}` : item.error}: ${item.url}`,
    );
  }
}

if (fmsave.pinMismatch) {
  process.exit(2);
}
