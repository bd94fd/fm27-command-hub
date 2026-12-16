#!/usr/bin/env node
/**
 * Offline CI drift gate for FM27 Command Hub release synchronization.
 *
 * Verifies with ZERO network requests that config/fmsave-release.json agrees with:
 *   - Dockerfile (fmsave==<version>)
 *   - public/fm-save-worker.js (FMSAVE_VERSION and FMSAVE_WHEEL_URL)
 *   - .github/workflows/ci.yml (verify and real-save-regression fmsave pins)
 *   - src/utils/fm27SaveCompatibility.ts (FM27_SAVE_COMPATIBILITY_MATRIX row)
 *   - src/data/fm27KnowledgeBase.ts (verified FM27 patch entries)
 *   - docs/save-compatibility-matrix.md
 *   - docs/upstream-fmsave-watch.md
 *
 * Usage:
 *   npm run check:fmsave:sync
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const defaultRepoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export async function checkFmsaveSync(rootDir = defaultRepoRoot) {
  const errors = [];

  const manifestPath = path.join(rootDir, 'config/fmsave-release.json');
  let manifest;
  try {
    manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
  } catch (error) {
    return {
      ok: false,
      manifest: null,
      errors: [`Failed to read config/fmsave-release.json: ${error.message}`],
    };
  }

  const fmsaveVersion =
    typeof manifest?.fmsaveVersion === 'string' ? manifest.fmsaveVersion.trim() : '';
  const verifiedFm27Patch =
    typeof manifest?.verifiedFm27Patch === 'string' ? manifest.verifiedFm27Patch.trim() : '';

  if (!/^\d+\.\d+\.\d+$/.test(fmsaveVersion)) {
    errors.push(`config/fmsave-release.json has invalid fmsaveVersion: "${fmsaveVersion}"`);
  }
  if (!/^\d+\.\d+\.\d+$/.test(verifiedFm27Patch)) {
    errors.push(`config/fmsave-release.json has invalid verifiedFm27Patch: "${verifiedFm27Patch}"`);
  }
  if (errors.length > 0) {
    return { ok: false, manifest, errors };
  }

  const readText = async (relativePath) => {
    try {
      return await fs.readFile(path.join(rootDir, relativePath), 'utf8');
    } catch (error) {
      errors.push(`Missing required file ${relativePath}: ${error.message}`);
      return null;
    }
  };

  // 1. Dockerfile
  const dockerfile = await readText('Dockerfile');
  if (dockerfile !== null) {
    const matches = [...dockerfile.matchAll(/fmsave==(\d+\.\d+\.\d+)/g)].map((m) => m[1]);
    if (matches.length === 0) {
      errors.push('Dockerfile: missing fmsave==<version> pin');
    } else if (matches.some((v) => v !== fmsaveVersion)) {
      errors.push(
        `Dockerfile: pinned fmsave (${matches.join(', ')}) does not match manifest (${fmsaveVersion})`,
      );
    }
  }

  // 2. public/fm-save-worker.js (FMSAVE_VERSION and FMSAVE_WHEEL_URL)
  const worker = await readText('public/fm-save-worker.js');
  if (worker !== null) {
    const versionMatch = worker.match(/FMSAVE_VERSION\s*=\s*'(\d+\.\d+\.\d+)'/);
    if (!versionMatch) {
      errors.push('public/fm-save-worker.js: missing FMSAVE_VERSION constant');
    } else if (versionMatch[1] !== fmsaveVersion) {
      errors.push(
        `public/fm-save-worker.js: FMSAVE_VERSION (${versionMatch[1]}) does not match manifest (${fmsaveVersion})`,
      );
    }

    const wheelMatch = worker.match(/FMSAVE_WHEEL_URL\s*=\s*[\s\S]*?'([^']+)'/);
    const expectedWheel = `fmsave-${fmsaveVersion}-py3-none-any.whl`;
    if (!wheelMatch) {
      errors.push('public/fm-save-worker.js: missing FMSAVE_WHEEL_URL constant');
    } else if (!wheelMatch[1].includes(expectedWheel)) {
      errors.push(
        `public/fm-save-worker.js: FMSAVE_WHEEL_URL (${wheelMatch[1]}) does not reference ${expectedWheel}`,
      );
    }
  }

  // 3. .github/workflows/ci.yml (verify and real-save-regression jobs)
  const ciWorkflow = await readText('.github/workflows/ci.yml');
  if (ciWorkflow !== null) {
    const matches = [...ciWorkflow.matchAll(/fmsave==(\d+\.\d+\.\d+)/g)].map((m) => m[1]);
    if (matches.length < 2) {
      errors.push(
        `.github/workflows/ci.yml: expected at least 2 fmsave==<version> pins (verify and real-save-regression), found ${matches.length}`,
      );
    }
    if (matches.some((v) => v !== fmsaveVersion)) {
      errors.push(
        `.github/workflows/ci.yml: pinned fmsave (${matches.join(', ')}) does not match manifest (${fmsaveVersion})`,
      );
    }
  }

  // 4. src/utils/fm27SaveCompatibility.ts
  const compatSource = await readText('src/utils/fm27SaveCompatibility.ts');
  if (compatSource !== null) {
    const rowPattern = new RegExp(`id:\\s*'${escapeRegex(verifiedFm27Patch)}'`);
    if (!rowPattern.test(compatSource)) {
      errors.push(
        `src/utils/fm27SaveCompatibility.ts: missing FM27_SAVE_COMPATIBILITY_MATRIX row for "${verifiedFm27Patch}"`,
      );
    }
    if (!compatSource.includes(fmsaveVersion)) {
      errors.push(`src/utils/fm27SaveCompatibility.ts: does not reference fmsave ${fmsaveVersion}`);
    }
  }

  // 5. src/data/fm27KnowledgeBase.ts
  const kbSource = await readText('src/data/fm27KnowledgeBase.ts');
  if (kbSource !== null) {
    const verifiedBuildPattern = new RegExp(
      `lastVerifiedBuild:\\s*'${escapeRegex(verifiedFm27Patch)}'`,
    );
    if (!verifiedBuildPattern.test(kbSource)) {
      errors.push(
        `src/data/fm27KnowledgeBase.ts: no FM27_KNOWLEDGE_BASE entry verified for build "${verifiedFm27Patch}"`,
      );
    }
    if (!kbSource.includes(fmsaveVersion)) {
      errors.push(
        `src/data/fm27KnowledgeBase.ts: does not document pinned fmsave ${fmsaveVersion}`,
      );
    }
  }

  // 6. docs/save-compatibility-matrix.md
  const compatDoc = await readText('docs/save-compatibility-matrix.md');
  if (compatDoc !== null) {
    if (!compatDoc.includes(verifiedFm27Patch)) {
      errors.push(
        `docs/save-compatibility-matrix.md: missing verified FM27 patch ${verifiedFm27Patch}`,
      );
    }
    if (!compatDoc.includes(fmsaveVersion)) {
      errors.push(
        `docs/save-compatibility-matrix.md: missing pinned fmsave version ${fmsaveVersion}`,
      );
    }
  }

  // 7. docs/upstream-fmsave-watch.md
  const watchDoc = await readText('docs/upstream-fmsave-watch.md');
  if (watchDoc !== null) {
    if (!watchDoc.includes(verifiedFm27Patch)) {
      errors.push(
        `docs/upstream-fmsave-watch.md: missing verified FM27 patch ${verifiedFm27Patch}`,
      );
    }
    if (!watchDoc.includes(fmsaveVersion)) {
      errors.push(`docs/upstream-fmsave-watch.md: missing pinned fmsave version ${fmsaveVersion}`);
    }
  }

  return {
    ok: errors.length === 0,
    manifest,
    errors,
  };
}

const isDirectExecution =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectExecution) {
  const result = await checkFmsaveSync();
  if (!result.ok) {
    console.error('FAIL: fmsave / FM27 release sync drift detected:');
    for (const err of result.errors) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }
  console.log(
    `ok: fmsave ${result.manifest.fmsaveVersion} and FM27 ${result.manifest.verifiedFm27Patch} synced across pins, matrix, KB, and docs`,
  );
}
