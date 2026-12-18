#!/usr/bin/env node
/**
 * Reports whether the Hub's pinned fmsave decoder is behind PyPI and enforces
 * internal parity across all 7 active pin sites:
 *   1. Dockerfile (`fmsave==<version>`)
 *   2. requirements-fmsave.txt (`fmsave==<version>`)
 *   3. public/fm-save-worker.js (`FMSAVE_VERSION`)
 *   4. public/fm-save-worker.js (`FMSAVE_WHEEL_URL`)
 *   5. .github/workflows/ci.yml (`-r requirements-fmsave.txt`, all jobs)
 *   6. .github/workflows/smoke-e2e.yml (`-r requirements-fmsave.txt`)
 *   7. .github/workflows/release.yml (`-r requirements-fmsave.txt`)
 *
 * Exit codes:
 *   0 — All 7 pin sites agree and (when `--strict` is set) PyPI is up to date.
 *   1 — `--strict` was passed and PyPI is ahead or unreachable.
 *   2 — One or more expected pin sites are missing, or internal pins diverge.
 *
 * Usage:
 *   npm run check:fmsave
 *   node scripts/check-fmsave-upstream.mjs --strict
 *   node scripts/check-fmsave-upstream.mjs --json
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const defaultRepoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const EXPECTED_PIN_SITES = [
  {
    id: 'Dockerfile',
    relativePath: 'Dockerfile',
    pattern: /fmsave==(\d+\.\d+\.\d+)/g,
    minMatches: 1,
  },
  {
    id: 'requirements-fmsave.txt',
    relativePath: 'requirements-fmsave.txt',
    pattern: /fmsave==(\d+\.\d+\.\d+)/g,
    minMatches: 1,
  },
  {
    id: 'public/fm-save-worker.js (FMSAVE_VERSION)',
    relativePath: 'public/fm-save-worker.js',
    pattern: /FMSAVE_VERSION\s*=\s*'(\d+\.\d+\.\d+)'/g,
    minMatches: 1,
  },
  {
    id: 'public/fm-save-worker.js (FMSAVE_WHEEL_URL)',
    relativePath: 'public/fm-save-worker.js',
    pattern: /FMSAVE_WHEEL_URL\s*=\s*[\s\S]*?fmsave-(\d+\.\d+\.\d+)-py3-none-any\.whl/g,
    minMatches: 1,
  },
  {
    id: '.github/workflows/ci.yml',
    relativePath: '.github/workflows/ci.yml',
    pattern: /fmsave==(\d+\.\d+\.\d+)/g,
    requirementsPattern: /-r\s+requirements-fmsave\.txt\b/g,
    minMatches: 2,
  },
  {
    id: '.github/workflows/smoke-e2e.yml',
    relativePath: '.github/workflows/smoke-e2e.yml',
    pattern: /fmsave==(\d+\.\d+\.\d+)/g,
    requirementsPattern: /-r\s+requirements-fmsave\.txt\b/g,
    minMatches: 1,
  },
  {
    id: '.github/workflows/release.yml',
    relativePath: '.github/workflows/release.yml',
    pattern: /fmsave==(\d+\.\d+\.\d+)/g,
    requirementsPattern: /-r\s+requirements-fmsave\.txt\b/g,
    minMatches: 1,
  },
];

function versionTuple(version) {
  return version
    .split('.')
    .map((part) => Number.parseInt(part, 10))
    .map((part) => (Number.isFinite(part) ? part : 0));
}

export function compareVersions(a, b) {
  const left = versionTuple(a);
  const right = versionTuple(b);
  const length = Math.max(left.length, right.length);
  for (let i = 0; i < length; i += 1) {
    const delta = (left[i] ?? 0) - (right[i] ?? 0);
    if (delta !== 0) return delta;
  }
  return 0;
}

export async function readPins(rootDir = defaultRepoRoot) {
  const pins = [];
  const missingSites = [];

  let requirementsVersion = null;
  try {
    const reqSource = await fs.readFile(path.join(rootDir, 'requirements-fmsave.txt'), 'utf8');
    const reqMatch = reqSource.match(/fmsave==(\d+\.\d+\.\d+)/);
    requirementsVersion = reqMatch?.[1] ?? null;
  } catch {
    requirementsVersion = null;
  }

  for (const site of EXPECTED_PIN_SITES) {
    let source;
    try {
      source = await fs.readFile(path.join(rootDir, site.relativePath), 'utf8');
    } catch {
      missingSites.push(`${site.id} (file missing)`);
      continue;
    }

    const inlineMatches = [...source.matchAll(site.pattern)].map((m) => m[1]);
    const reqMatches =
      site.requirementsPattern && requirementsVersion
        ? [...source.matchAll(site.requirementsPattern)].map(() => requirementsVersion)
        : [];
    const matches = [...inlineMatches, ...reqMatches];
    if (matches.length < site.minMatches) {
      missingSites.push(`${site.id} (expected >= ${site.minMatches}, found ${matches.length})`);
      continue;
    }

    const uniqueForSite = [...new Set(matches)];
    for (const version of uniqueForSite) {
      pins.push({ site: site.id, relativePath: site.relativePath, version });
    }
  }

  const uniquePinned = [...new Set(pins.map((pin) => pin.version))];
  const pinMismatch = missingSites.length > 0 || uniquePinned.length !== 1;
  return { pins, missingSites, uniquePinned, pinMismatch };
}

async function latestFmsaveVersion() {
  const response = await fetch('https://pypi.org/pypi/fmsave/json', {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error(`PyPI returned HTTP ${response.status}`);
  const data = await response.json();
  const version = data?.info?.version;
  if (typeof version !== 'string') throw new Error('PyPI response has no version');
  return version;
}

const isDirectExecution =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectExecution) {
  const strict = process.argv.includes('--strict');
  const jsonMode = process.argv.includes('--json');

  const { pins, missingSites, uniquePinned, pinMismatch } = await readPins(defaultRepoRoot);

  if (!jsonMode) {
    console.log(`Pinned fmsave: ${uniquePinned.join(', ') || '(none)'}`);
    for (const pin of pins) console.log(`  ${pin.site}: ${pin.version}`);
  }

  if (pinMismatch) {
    const payload = {
      pins,
      missingSites,
      uniquePinned,
      pinMismatch: true,
      latest: null,
      behind: false,
      pypiError: null,
    };
    if (jsonMode) {
      console.log(JSON.stringify(payload, null, 2));
    } else {
      if (missingSites.length > 0) {
        console.error(`Missing fmsave pin site(s): ${missingSites.join(', ')}`);
      }
      if (uniquePinned.length > 1) {
        console.error(`Internal fmsave pin mismatch across sites: ${uniquePinned.join(' vs ')}`);
      }
    }
    process.exit(2);
  }

  let latest = null;
  let pypiError = null;
  try {
    latest = await latestFmsaveVersion();
  } catch (error) {
    pypiError = error?.message || String(error);
    if (jsonMode) {
      console.log(
        JSON.stringify(
          {
            pins,
            missingSites,
            uniquePinned,
            pinMismatch: false,
            latest: null,
            behind: false,
            pypiError,
          },
          null,
          2,
        ),
      );
    } else {
      console.warn(`Could not check PyPI: ${pypiError}`);
    }
    process.exit(strict ? 1 : 0);
  }

  const behind = uniquePinned.some((version) => compareVersions(version, latest) < 0);
  if (jsonMode) {
    console.log(
      JSON.stringify(
        {
          pins,
          missingSites,
          uniquePinned,
          pinMismatch: false,
          latest,
          behind,
          pypiError: null,
        },
        null,
        2,
      ),
    );
  } else {
    console.log(`Latest fmsave on PyPI: ${latest}`);
    if (!behind) {
      console.log('Up to date.');
    } else {
      console.warn('A newer fmsave release is available. Review the release notes before bumping.');
    }
  }

  if (behind && strict) process.exit(1);
  process.exit(0);
}
