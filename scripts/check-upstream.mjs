#!/usr/bin/env node
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Unified upstream check for FM27 Command Hub (R69).
 * Checks:
 *  1. Pinned fmsave decoder version against PyPI (via scripts/check-fmsave-upstream.mjs)
 *  2. Watched FM27 ecosystem GitHub repos for recent pushes / releases
 *  3. npm outdated summary (read-only report)
 *
 * Usage:
 *   npm run check:upstream
 */

import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const WATCHED_GITHUB_REPOS = [
  'rhiever/fmsave',
  'mavarobli/FMSuperScout',
  'PolygonPhaseAbyss/fm27-contract-hunter-2026',
  'osnsyc/FMMatchLens',
  'caiograco289/Fm-Match-Lab',
  'barak14/fm-editor',
  'pbakaus/impeccable',
];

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
    if (!res.ok) return { slug, status: `HTTP ${res.status}` };
    const data = await res.json();
    const pushed = typeof data.pushed_at === 'string' ? data.pushed_at.slice(0, 10) : 'unknown';
    return { slug, status: `pushed ${pushed}`, stars: data.stargazers_count ?? 0 };
  } catch (err) {
    return { slug, status: `error: ${err?.message || String(err)}` };
  }
}

console.log('=== 1. fmsave PyPI Check ===');
execFileSync(process.execPath, [path.join(repoRoot, 'scripts', 'check-fmsave-upstream.mjs')], {
  stdio: 'inherit',
});

console.log('\n=== 2. Watched FM27 & Tooling GitHub Repos ===');
const repoResults = await Promise.all(WATCHED_GITHUB_REPOS.map(checkGithubRepo));
for (const r of repoResults) {
  const starText = typeof r.stars === 'number' ? ` (${r.stars}★)` : '';
  console.log(`  - ${r.slug}: ${r.status}${starText}`);
}

console.log('\n=== 3. npm Outdated Summary ===');
try {
  execFileSync('npm', ['outdated'], { cwd: repoRoot, stdio: 'inherit' });
  console.log('All npm dependencies are up to date.');
} catch {
  // npm outdated exits 1 when newer versions exist; this check is informational.
}
