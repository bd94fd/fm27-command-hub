#!/usr/bin/env node
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Deterministic offline metric probe for `config-baseline-mismatches`.
 *
 * Runs 4 deterministic baseline checks with zero network requests:
 *   1. `fmsave` pins across Dockerfile, requirements-fmsave.txt, public/fm-save-worker.js
 *      (`FMSAVE_VERSION` and `FMSAVE_WHEEL_URL`), .github/workflows/ci.yml,
 *      .github/workflows/smoke-e2e.yml, and .github/workflows/release.yml
 *   2. `.github/workflows/*.{yml,yaml}` and `.github/actions/` composite actions
 *      (`action.{yml,yaml}`) `node-version` major (or `.nvmrc`) vs Dockerfile
 *   3. `.github/workflows/*.yml` `python-version` minor vs Dockerfile
 *   4. GitHub repo slugs in the FM27 ecosystem watchlist table of TOOLING-WATCHLIST.md
 *      compared against `readWatchlistRepos` in `scripts/lib/watchlist.mjs`
 *
 * Emits machine-readable JSON on stdout and exits 0 on any valid measurement.
 *
 * Usage:
 *   npm run probe:config-baselines
 */

import fs from 'node:fs';
import path from 'node:path';
import { readWatchlistRepos } from './lib/watchlist.mjs';

const defaultRepoRoot = path.resolve(import.meta.dirname, '..');

function safeReadText(filePath) {
  try {
    return fs.readFileSync(filePath, 'utf8');
  } catch {
    return null;
  }
}

function collectCompositeActionFiles(rootDir) {
  const actionsDir = path.join(rootDir, '.github', 'actions');
  if (!fs.existsSync(actionsDir)) return [];
  const results = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
      } else if (entry.isFile() && (entry.name === 'action.yml' || entry.name === 'action.yaml')) {
        results.push(path.relative(rootDir, fullPath).replace(/\\/g, '/'));
      }
    }
  };
  walk(actionsDir);
  return results.sort();
}

/**
 * Directly parses the `## FM27 ecosystem GitHub watchlist` Markdown table in
 * `TOOLING-WATCHLIST.md` to independently verify `readWatchlistRepos`.
 *
 * @param {string} markdown
 * @returns {string[]}
 */
export function extractEcosystemWatchlistTableSlugs(markdown) {
  const slugs = [];
  const seen = new Set();
  let inTableSection = false;

  for (const rawLine of String(markdown || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line.startsWith('## ')) {
      inTableSection = line.slice(3).toLowerCase().startsWith('fm27 ecosystem github watchlist');
      continue;
    }
    if (!inTableSection || !line.startsWith('|')) continue;
    if (/^\|\s*Repository\b/i.test(line) || /^\|\s*[-:]+/.test(line)) continue;

    const cells = line
      .split('|')
      .slice(1, -1)
      .map((cell) => cell.trim());
    if (cells.length === 0) continue;

    const backtickMatch = /`([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)`/.exec(cells[0] ?? '');
    const ghMatch =
      backtickMatch ??
      cells
        .map((cell) => /github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)/i.exec(cell))
        .find(Boolean);
    const slug = ghMatch?.[1]?.replace(/\/+$/, '').replace(/\.git$/, '');
    if (!slug) continue;
    const key = slug.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    slugs.push(slug);
  }

  return slugs;
}

/**
 * Evaluates all 4 deterministic config baseline checks against `rootDir`.
 *
 * @param {string} [rootDir]
 */
export function runConfigBaselinesProbe(rootDir = defaultRepoRoot) {
  const dockerfile = safeReadText(path.join(rootDir, 'Dockerfile')) ?? '';
  const worker = safeReadText(path.join(rootDir, 'public/fm-save-worker.js')) ?? '';
  const nvmrc = (safeReadText(path.join(rootDir, '.nvmrc')) ?? '').trim();
  const manifestRaw = safeReadText(path.join(rootDir, 'config/fmsave-release.json'));
  let manifestVersion = null;
  if (manifestRaw) {
    try {
      const parsed = JSON.parse(manifestRaw);
      if (typeof parsed?.fmsaveVersion === 'string' && parsed.fmsaveVersion.trim()) {
        manifestVersion = parsed.fmsaveVersion.trim();
      }
    } catch {
      // Fall back to Dockerfile pin below.
    }
  }

  const workflowDir = path.join(rootDir, '.github/workflows');
  const workflowFiles = fs.existsSync(workflowDir)
    ? fs
        .readdirSync(workflowDir)
        .filter((f) => f.endsWith('.yml') || f.endsWith('.yaml'))
        .sort()
    : [];

  // Check 1: fmsave pins across Dockerfile, requirements-fmsave.txt, public/fm-save-worker.js, ci.yml, smoke-e2e.yml, release.yml
  const fmsaveDetails = [];
  const dockerFmsavePins = [...dockerfile.matchAll(/fmsave==(\d+\.\d+\.\d+)/g)].map((m) => m[1]);
  const expectedFmsave = manifestVersion ?? dockerFmsavePins[0] ?? null;

  if (!expectedFmsave) {
    fmsaveDetails.push('Unable to determine baseline fmsave version');
  } else {
    if (dockerFmsavePins.length === 0) {
      fmsaveDetails.push('Dockerfile: missing fmsave==<version> pin');
    } else {
      for (const pin of dockerFmsavePins) {
        if (pin !== expectedFmsave) {
          fmsaveDetails.push(`Dockerfile: fmsave==${pin} !== ${expectedFmsave}`);
        }
      }
    }

    const workerVersionMatch = worker.match(/FMSAVE_VERSION\s*=\s*['"](\d+\.\d+\.\d+)['"]/);
    if (!workerVersionMatch) {
      fmsaveDetails.push('public/fm-save-worker.js: missing FMSAVE_VERSION');
    } else if (workerVersionMatch[1] !== expectedFmsave) {
      fmsaveDetails.push(
        `public/fm-save-worker.js: FMSAVE_VERSION=${workerVersionMatch[1]} !== ${expectedFmsave}`,
      );
    }

    const workerWheelMatch = worker.match(/FMSAVE_WHEEL_URL\s*=\s*[\s\S]*?['"]([^'"]+)['"]/);
    const expectedWheel = `fmsave-${expectedFmsave}-py3-none-any.whl`;
    if (!workerWheelMatch) {
      fmsaveDetails.push('public/fm-save-worker.js: missing FMSAVE_WHEEL_URL');
    } else if (!workerWheelMatch[1].includes(expectedWheel)) {
      fmsaveDetails.push(
        `public/fm-save-worker.js: FMSAVE_WHEEL_URL (${workerWheelMatch[1]}) does not include ${expectedWheel}`,
      );
    }

    const requirementsContent = safeReadText(path.join(rootDir, 'requirements-fmsave.txt'));
    const requirementsPins =
      requirementsContent !== null
        ? [...requirementsContent.matchAll(/fmsave==(\d+\.\d+\.\d+)/g)].map((m) => m[1])
        : [];
    if (requirementsContent !== null) {
      if (requirementsPins.length === 0) {
        fmsaveDetails.push('requirements-fmsave.txt: missing fmsave==<version> pin');
      } else {
        for (const pin of requirementsPins) {
          if (pin !== expectedFmsave) {
            fmsaveDetails.push(`requirements-fmsave.txt: fmsave==${pin} !== ${expectedFmsave}`);
          }
        }
      }
    }

    for (const wfName of ['ci.yml', 'smoke-e2e.yml', 'release.yml']) {
      const content = safeReadText(path.join(workflowDir, wfName));
      if (content === null) {
        fmsaveDetails.push(`.github/workflows/${wfName}: file missing`);
        continue;
      }
      const pins = [...content.matchAll(/fmsave==(\d+\.\d+\.\d+)/g)].map((m) => m[1]);
      const usesRequirements = /-r\s+requirements-fmsave\.txt\b/.test(content);
      if (pins.length === 0 && !usesRequirements) {
        fmsaveDetails.push(
          `.github/workflows/${wfName}: missing fmsave==<version> pin or -r requirements-fmsave.txt`,
        );
      } else {
        if (usesRequirements && requirementsContent === null) {
          fmsaveDetails.push(
            `.github/workflows/${wfName}: references requirements-fmsave.txt but file is missing`,
          );
        }
        for (const pin of pins) {
          if (pin !== expectedFmsave) {
            fmsaveDetails.push(`.github/workflows/${wfName}: fmsave==${pin} !== ${expectedFmsave}`);
          }
        }
      }
    }
  }

  // Check 2: .github/workflows/*.{yml,yaml} and .github/actions/**/action.{yml,yaml} node-version major vs Dockerfile
  const nodeDetails = [];
  const dockerNodeMajors = [...dockerfile.matchAll(/^FROM\s+node:(\d+)(?:[.\-\s]|$)/gm)].map(
    (m) => m[1],
  );
  const expectedNodeMajor = dockerNodeMajors[0] ?? null;

  if (!expectedNodeMajor) {
    nodeDetails.push('Dockerfile: missing FROM node:<major> stage');
  } else {
    for (const major of dockerNodeMajors) {
      if (major !== expectedNodeMajor) {
        nodeDetails.push(
          `Dockerfile: inconsistent node stage major ${major} !== ${expectedNodeMajor}`,
        );
      }
    }
    const nvmrcMajor = nvmrc.match(/^v?(\d+)/)?.[1] ?? null;
    const nodeSetupFiles = [
      ...workflowFiles.map((wfName) => `.github/workflows/${wfName}`),
      ...collectCompositeActionFiles(rootDir),
    ];

    for (const relPath of nodeSetupFiles) {
      const content = safeReadText(path.join(rootDir, relPath)) ?? '';
      if (!/(?<![./])actions\/setup-node(?:@|\s|$)/.test(content)) continue;

      const explicitMajors = [
        ...content.matchAll(/node-version:\s*['"]?v?(\d+)(?:\.\d+)*['"]?/g),
      ].map((m) => m[1]);
      const usesNvmrc = /node-version-file:\s*['"]?\.nvmrc['"]?/.test(content);

      if (explicitMajors.length === 0 && !usesNvmrc) {
        nodeDetails.push(`${relPath}: actions/setup-node has no node-version or .nvmrc`);
      }
      for (const major of explicitMajors) {
        if (major !== expectedNodeMajor) {
          nodeDetails.push(
            `${relPath}: node-version major ${major} !== Dockerfile ${expectedNodeMajor}`,
          );
        }
      }
      if (usesNvmrc && nvmrcMajor !== expectedNodeMajor) {
        nodeDetails.push(
          `${relPath}: .nvmrc major (${nvmrcMajor ?? 'missing'}) !== Dockerfile ${expectedNodeMajor}`,
        );
      }
    }
  }

  // Check 3: .github/workflows/*.yml python-version minor vs Dockerfile
  const pythonDetails = [];
  const dockerPythonMatch = dockerfile.match(/--python\s+(\d+\.\d+)\b/);
  const expectedPythonMinor = dockerPythonMatch?.[1] ?? null;

  if (!expectedPythonMinor) {
    pythonDetails.push('Dockerfile: missing --python <major.minor> pin');
  } else {
    for (const wfName of workflowFiles) {
      const content = safeReadText(path.join(workflowDir, wfName)) ?? '';
      const wfPythonVersions = [...content.matchAll(/python-version:\s*['"]?(\d+\.\d+)['"]?/g)].map(
        (m) => m[1],
      );
      for (const version of wfPythonVersions) {
        if (version !== expectedPythonMinor) {
          pythonDetails.push(
            `.github/workflows/${wfName}: python-version ${version} !== Dockerfile ${expectedPythonMinor}`,
          );
        }
      }
    }
  }

  // Check 4: TOOLING-WATCHLIST.md FM27 ecosystem table vs readWatchlistRepos
  const watchlistDetails = [];
  const watchlistMd = safeReadText(path.join(rootDir, 'TOOLING-WATCHLIST.md'));
  const tableSlugs = watchlistMd ? extractEcosystemWatchlistTableSlugs(watchlistMd) : [];
  const helperSlugs = readWatchlistRepos(rootDir, { includeTrackedTooling: false });

  if (tableSlugs.length === 0) {
    watchlistDetails.push('TOOLING-WATCHLIST.md: no ecosystem watchlist repo slugs found');
  }
  const tableLower = new Set(tableSlugs.map((s) => s.toLowerCase()));
  const helperLower = new Set(helperSlugs.map((s) => s.toLowerCase()));

  for (const slug of tableSlugs) {
    if (!helperLower.has(slug.toLowerCase())) {
      watchlistDetails.push(`Missing from readWatchlistRepos: ${slug}`);
    }
  }
  for (const slug of helperSlugs) {
    if (!tableLower.has(slug.toLowerCase())) {
      watchlistDetails.push(`Extra in readWatchlistRepos not in table: ${slug}`);
    }
  }

  const checks = [
    {
      id: 'fmsave_pins',
      name: 'fmsave pins across Dockerfile, requirements-fmsave.txt, worker, ci.yml, smoke-e2e.yml, and release.yml',
      expected: expectedFmsave,
      mismatches: fmsaveDetails.length,
      passed: fmsaveDetails.length === 0,
      details: fmsaveDetails,
    },
    {
      id: 'node_version_parity',
      name: 'Workflow node-version major vs Dockerfile',
      expected: expectedNodeMajor,
      mismatches: nodeDetails.length,
      passed: nodeDetails.length === 0,
      details: nodeDetails,
    },
    {
      id: 'python_version_parity',
      name: 'Workflow python-version minor vs Dockerfile',
      expected: expectedPythonMinor,
      mismatches: pythonDetails.length,
      passed: pythonDetails.length === 0,
      details: pythonDetails,
    },
    {
      id: 'watchlist_repo_sync',
      name: 'TOOLING-WATCHLIST.md ecosystem table vs readWatchlistRepos',
      expected: `${tableSlugs.length} repos`,
      mismatches: watchlistDetails.length,
      passed: watchlistDetails.length === 0,
      details: watchlistDetails,
    },
  ];

  const totalMismatches = checks.reduce((sum, check) => sum + check.mismatches, 0);

  return {
    metric: 'config-baseline-mismatches',
    totalMismatches,
    passed: totalMismatches === 0,
    checks,
  };
}

const isDirectExecution = process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename;

if (isDirectExecution) {
  const report = runConfigBaselinesProbe();
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  process.exit(0);
}
