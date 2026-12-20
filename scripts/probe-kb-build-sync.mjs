#!/usr/bin/env node
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Deterministic offline metric probe for `kb-build-sync-coverage-pct`.
 *
 * Anchors the active verified FM27 build on `verifiedFm27Patch` from
 * `config/fmsave-release.json` (falling back to `FM27_SAVE_COMPATIBILITY_MATRIX`
 * only if the release manifest is missing or invalid) and evaluates the 3 binary
 * sync checks across:
 *   1. `src/utils/fm27SaveCompatibility.ts`
 *   2. `src/data/fm27KnowledgeBase.ts`
 *   3. `docs/save-compatibility-matrix.md`
 *
 * Emits machine-readable JSON on stdout and exits 0 on any valid measurement.
 *
 * Usage:
 *   npm run probe:kb-build-sync
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  FM27_SAVE_COMPATIBILITY_MATRIX,
  deriveVerifiedBaselinesFromMatrix,
  resolveSaveCompatibility,
} from '../src/utils/fm27SaveCompatibility.ts';
import { FM27_KNOWLEDGE_BASE } from '../src/data/fm27KnowledgeBase.ts';

const defaultRepoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function parseMarkdownTableRows(doc) {
  const rows = [];
  for (const rawLine of String(doc || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line.startsWith('|') || !line.endsWith('|')) continue;
    const cells = line
      .slice(1, -1)
      .split('|')
      .map((cell) => cell.trim());
    if (cells.length < 2) continue;
    if (cells.every((cell) => /^[-:\s]+$/.test(cell))) continue;
    rows.push(cells);
  }
  return rows;
}

function readManifestVerifiedPatch(rootDir) {
  const manifestPath = path.join(rootDir, 'config/fmsave-release.json');
  try {
    const parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    const patch =
      typeof parsed?.verifiedFm27Patch === 'string' ? parsed.verifiedFm27Patch.trim() : '';
    return patch || null;
  } catch {
    return null;
  }
}

/**
 * Evaluates the 3 binary KB/build sync checks for `activeBuild` (defaulting to
 * `verifiedFm27Patch` from `config/fmsave-release.json`, with fallback to the
 * latest verified build derived from `matrix`).
 *
 * @param {{
 *   rootDir?: string;
 *   activeBuild?: string;
 *   matrix?: typeof FM27_SAVE_COMPATIBILITY_MATRIX;
 *   knowledgeBase?: typeof FM27_KNOWLEDGE_BASE;
 * }} [options]
 */
export function runKbBuildSyncProbe(options = {}) {
  const {
    rootDir = defaultRepoRoot,
    matrix = FM27_SAVE_COMPATIBILITY_MATRIX,
    knowledgeBase = FM27_KNOWLEDGE_BASE,
  } = options;

  const derived = deriveVerifiedBaselinesFromMatrix(matrix);
  const manifestPatch = readManifestVerifiedPatch(rootDir);
  const activeBuild =
    typeof options.activeBuild === 'string' && options.activeBuild.trim()
      ? options.activeBuild.trim()
      : (manifestPatch ?? derived.patch);

  // Check 1: src/utils/fm27SaveCompatibility.ts
  const compatRow = matrix.find(
    (row) => row.level === 'verified' && row.buildPrefixes.includes(activeBuild),
  );
  const resolved = resolveSaveCompatibility({ build: activeBuild, game: 'FM27' }, { matrix });
  const compatPassed = Boolean(compatRow) && resolved.level === 'verified';

  // Check 2: src/data/fm27KnowledgeBase.ts
  const buildSlug = activeBuild.replace(/\./g, '-');
  const verifiedKbEntries = knowledgeBase.filter(
    (entry) => entry.lastVerifiedBuild === activeBuild && entry.status === 'active',
  );
  const dedicatedPatchEntry = verifiedKbEntries.find((entry) => entry.id.includes(buildSlug));
  const kbPassed = verifiedKbEntries.length > 0 && Boolean(dedicatedPatchEntry);

  // Check 3: docs/save-compatibility-matrix.md
  const docPath = path.join(rootDir, 'docs/save-compatibility-matrix.md');
  let docContent = '';
  try {
    docContent = fs.readFileSync(docPath, 'utf8');
  } catch {
    docContent = '';
  }
  const tableRows = parseMarkdownTableRows(docContent);
  const matchingDocRow = tableRows.find(
    (cells) => cells[0] && cells[0].includes(activeBuild) && cells[1] === 'Verified',
  );
  const docPassed = Boolean(matchingDocRow);

  const checks = [
    {
      id: 'save_compatibility_matrix',
      name: 'src/utils/fm27SaveCompatibility.ts verified matrix coverage',
      passed: compatPassed,
      detail: compatPassed
        ? `Matrix row "${compatRow.id}" verifies ${activeBuild} (resolved level: ${resolved.level})`
        : `Active build ${activeBuild} is not marked verified in FM27_SAVE_COMPATIBILITY_MATRIX (resolved level: ${resolved.level})`,
    },
    {
      id: 'knowledge_base',
      name: 'src/data/fm27KnowledgeBase.ts verified entry & dedicated patch note',
      passed: kbPassed,
      detail: kbPassed
        ? `${verifiedKbEntries.length} active KB entries verified for ${activeBuild} (dedicated entry: ${dedicatedPatchEntry.id})`
        : `Missing active verified KB entry or dedicated "${buildSlug}" patch entry for ${activeBuild}`,
    },
    {
      id: 'compatibility_matrix_doc',
      name: 'docs/save-compatibility-matrix.md Verified table row',
      passed: docPassed,
      detail: docPassed
        ? `docs/save-compatibility-matrix.md lists ${activeBuild} as Verified`
        : `docs/save-compatibility-matrix.md is missing a Verified row for ${activeBuild}`,
    },
  ];

  const total = checks.length;
  const passed = checks.filter((c) => c.passed).length;
  const coveragePct = total > 0 ? Number(((passed / total) * 100).toFixed(1)) : 0;

  return {
    metric: 'kb-build-sync-coverage-pct',
    coveragePct,
    activeBuild,
    passed,
    total,
    checks,
  };
}

const isDirectExecution =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectExecution) {
  const report = runKbBuildSyncProbe();
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  process.exit(0);
}
