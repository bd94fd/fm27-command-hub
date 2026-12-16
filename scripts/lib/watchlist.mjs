/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared ESM parser for TOOLING-WATCHLIST.md (R227).
 * Runs directly under plain Node.js without tsx so both `scripts/check-upstream.mjs`
 * and `.agents/skills/fm27-improvement-radar/scripts/improvement-radar.mjs`
 * poll the exact same repository list from a single source of truth.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const defaultRepoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

const GITHUB_SLUG_RE = /github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)/i;
const BACKTICK_SLUG_RE = /`([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)`/;

/**
 * Additional tracked tooling repositories outside the FM27 ecosystem table
 * (e.g. installed design skills listed under `## In use` / `## Decision log`).
 */
export const TRACKED_TOOLING_REPOS = ['pbakaus/impeccable'];

/**
 * Parse `TOOLING-WATCHLIST.md` and return the deduplicated list of GitHub
 * `owner/repo` slugs from the `## FM27 ecosystem GitHub watchlist` table plus
 * tracked tooling repositories.
 *
 * @param {string} markdown
 * @param {{ includeTrackedTooling?: boolean }} [options]
 * @returns {string[]}
 */
export function parseWatchlistRepos(markdown, options = {}) {
  const { includeTrackedTooling = true } = options;
  const repos = [];
  const seen = new Set();

  const addRepo = (rawSlug) => {
    const slug = String(rawSlug || '')
      .trim()
      .replace(/\/+$/, '')
      .replace(/\.git$/, '');
    if (!slug || !slug.includes('/')) return;
    const key = slug.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    repos.push(slug);
  };

  let inEcosystemSection = false;
  for (const rawLine of String(markdown || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line.startsWith('## ')) {
      inEcosystemSection = line
        .slice(3)
        .toLowerCase()
        .startsWith('fm27 ecosystem github watchlist');
      continue;
    }
    if (!inEcosystemSection || !line.startsWith('|')) continue;
    if (/^\|\s*Repository\b/i.test(line) || /^\|\s*[-:]+/.test(line)) continue;

    const cells = line
      .split('|')
      .slice(1, -1)
      .map((cell) => cell.trim());
    if (cells.length === 0) continue;

    const firstCellMatch = BACKTICK_SLUG_RE.exec(cells[0] ?? '');
    if (firstCellMatch?.[1]) {
      addRepo(firstCellMatch[1]);
      continue;
    }
    for (const cell of cells) {
      const ghMatch = GITHUB_SLUG_RE.exec(cell);
      if (ghMatch?.[1]) {
        addRepo(ghMatch[1]);
        break;
      }
    }
  }

  if (includeTrackedTooling) {
    for (const slug of TRACKED_TOOLING_REPOS) {
      addRepo(slug);
    }
  }

  return repos;
}

/**
 * Read and parse `TOOLING-WATCHLIST.md` from `repoRoot`.
 *
 * @param {string} [repoRoot]
 * @param {{ includeTrackedTooling?: boolean }} [options]
 * @returns {string[]}
 */
export function readWatchlistRepos(repoRoot = defaultRepoRoot, options = {}) {
  const watchlistPath = path.join(repoRoot, 'TOOLING-WATCHLIST.md');
  if (!fs.existsSync(watchlistPath)) {
    return options.includeTrackedTooling === false ? [] : [...TRACKED_TOOLING_REPOS];
  }
  const markdown = fs.readFileSync(watchlistPath, 'utf8');
  return parseWatchlistRepos(markdown, options);
}
