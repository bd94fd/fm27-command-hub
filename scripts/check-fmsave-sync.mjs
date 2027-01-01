#!/usr/bin/env node
/**
 * Offline CI drift gate for FM27 Command Hub release synchronization.
 *
 * Verifies with ZERO network requests that config/fmsave-release.json agrees with:
 *   - Dockerfile (fmsave==<version>)
 *   - requirements-fmsave.txt (fmsave==<version>)
 *   - public/fm-save-worker.js (PYODIDE_VERSION, FMSAVE_VERSION, FMSAVE_WHEEL_URL, and FMSAVE_WHEEL_SHA256)
 *   - .github/workflows/ci.yml (verify and real-save-regression requirements-fmsave.txt references)
 *   - .github/workflows/smoke-e2e.yml (requirements-fmsave.txt reference)
 *   - .github/workflows/release.yml (requirements-fmsave.txt reference)
 *   - public/fm_layout_patcher.py (_VERIFIED_FM27_BUILD_CORES)
 *   - src/utils/fm27SaveCompatibility.ts (FM27_SAVE_COMPATIBILITY_MATRIX buildPrefixes and verified level)
 *   - src/utils/decoderFieldCoverage.ts (active build-gate fmsave version clauses)
 *   - src/data/fm27KnowledgeBase.ts (verified FM27 patch entries and dedicated patch entry)
 *   - src/data/fm27PatchVersion.ts & src/data/fm27GuidanceRegistry.ts (VERIFIED_FM27_PATCH constant)
 *   - src/data/fm27Roles.json (verifiedFm27Patch role catalog metadata)
 *   - docs/save-compatibility-matrix.md (Verified status for latest build family)
 *   - docs/decoder-field-coverage.md (active build-gate fmsave version clauses)
 *   - docs/data-parity-contract-map.md (rows 103 & 109 active build-gate fmsave version clauses)
 *   - docs/upstream-fmsave-watch.md
 *   - docs/release-process.md (fmsave==<version> pins)
 *   - AGENTS.md (fmsave==<version> pins)
 *
 * Usage:
 *   npm run check:fmsave:sync
 */

import fs from 'node:fs/promises';
import path from 'node:path';

const defaultRepoRoot = path.resolve(import.meta.dirname, '..');

export const FMSAVE_SYNCED_FILES = [
  'config/fmsave-release.json',
  'Dockerfile',
  'requirements-fmsave.txt',
  'public/fm-save-worker.js',
  'public/fm_layout_patcher.py',
  '.github/workflows/ci.yml',
  '.github/workflows/smoke-e2e.yml',
  '.github/workflows/release.yml',
  'src/utils/fm27SaveCompatibility.ts',
  'src/utils/decoderFieldCoverage.ts',
  'src/data/fm27KnowledgeBase.ts',
  'src/data/fm27PatchVersion.ts',
  'src/data/fm27GuidanceRegistry.ts',
  'src/data/fm27Roles.json',
  'docs/save-compatibility-matrix.md',
  'docs/decoder-field-coverage.md',
  'docs/data-parity-contract-map.md',
  'docs/upstream-fmsave-watch.md',
  'docs/release-process.md',
  'AGENTS.md',
];

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function extractBuildCore(build) {
  return build.trim().split('+')[0];
}

function matchesBuildPrefix(buildCore, prefix) {
  if (!buildCore.startsWith(prefix)) return false;
  if (buildCore.length === prefix.length) return true;
  const nextChar = buildCore[prefix.length];
  const isThreePart = prefix.split('.').length >= 3;
  return isThreePart ? nextChar === '+' : nextChar === '.' || nextChar === '+';
}

function parseCompatibilityMatrixRows(source) {
  const matrixMatch = source.match(
    /export\s+const\s+FM27_SAVE_COMPATIBILITY_MATRIX[\s\S]*?=\s*\[([\s\S]*?)\n\];/,
  );
  if (!matrixMatch) return [];

  const body = matrixMatch[1];
  const blocks = [];
  let depth = 0;
  let start = -1;
  let quote = null;
  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i];
    if (quote) {
      if (ch === '\\') {
        i += 1;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
      continue;
    }
    if (ch === '{') {
      if (depth === 0) start = i;
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0 && start !== -1) {
        blocks.push(body.slice(start, i + 1));
        start = -1;
      }
    }
  }

  const rows = [];
  for (const block of blocks) {
    const idMatch = block.match(/id:\s*'([^']+)'/);
    const levelMatch = block.match(/level:\s*'([^']+)'/);
    const prefixesMatch = block.match(/buildPrefixes:\s*\[([^\]]*)\]/);
    if (!idMatch || !levelMatch || !prefixesMatch) continue;
    const buildPrefixes = [...prefixesMatch[1].matchAll(/['"]([^'"]+)['"]/g)].map((m) => m[1]);
    rows.push({
      id: idMatch[1],
      level: levelMatch[1],
      buildPrefixes,
    });
  }
  return rows;
}

function parseMarkdownTableRows(doc) {
  const rows = [];
  for (const rawLine of doc.split(/\r?\n/)) {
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
  const pyodideVersion =
    typeof manifest?.pyodideVersion === 'string' ? manifest.pyodideVersion.trim() : '';
  const wheelSha256 = typeof manifest?.wheelSha256 === 'string' ? manifest.wheelSha256.trim() : '';
  const verifiedFm27Patch =
    typeof manifest?.verifiedFm27Patch === 'string' ? manifest.verifiedFm27Patch.trim() : '';
  const verifiedBuilds = Array.isArray(manifest?.verifiedBuilds)
    ? manifest.verifiedBuilds
        .filter((value) => typeof value === 'string')
        .map((value) => value.trim())
        .filter(Boolean)
    : [];

  if (!/^\d+\.\d+\.\d+$/.test(fmsaveVersion)) {
    errors.push(`config/fmsave-release.json has invalid fmsaveVersion: "${fmsaveVersion}"`);
  }
  if (!/^\d+\.\d+\.\d+$/.test(pyodideVersion)) {
    errors.push(`config/fmsave-release.json has invalid pyodideVersion: "${pyodideVersion}"`);
  }
  if (!/^[0-9a-f]{64}$/.test(wheelSha256)) {
    errors.push(
      `config/fmsave-release.json has invalid wheelSha256: "${wheelSha256}" (expected 64-char lowercase hex SHA-256)`,
    );
  }
  if (!/^\d+\.\d+\.\d+$/.test(verifiedFm27Patch)) {
    errors.push(`config/fmsave-release.json has invalid verifiedFm27Patch: "${verifiedFm27Patch}"`);
  }
  if (verifiedBuilds.length === 0) {
    errors.push('config/fmsave-release.json must list at least one build in verifiedBuilds');
  } else {
    for (const build of verifiedBuilds) {
      if (!/^\d+\.\d+\.\d+(?:\+\d+)?$/.test(build)) {
        errors.push(`config/fmsave-release.json has invalid verifiedBuilds entry: "${build}"`);
      }
    }
    const buildCores = verifiedBuilds.map(extractBuildCore);
    if (verifiedFm27Patch && !buildCores.includes(verifiedFm27Patch)) {
      errors.push(
        `config/fmsave-release.json verifiedBuilds (${verifiedBuilds.join(', ')}) does not include verifiedFm27Patch "${verifiedFm27Patch}"`,
      );
    }
  }
  if (errors.length > 0) {
    return { ok: false, manifest, errors };
  }

  const verifiedBuildCores = [
    ...new Set([verifiedFm27Patch, ...verifiedBuilds.map(extractBuildCore)]),
  ];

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

  // 2. public/fm-save-worker.js (PYODIDE_VERSION, FMSAVE_VERSION, FMSAVE_WHEEL_URL, FMSAVE_WHEEL_SHA256)
  const worker = await readText('public/fm-save-worker.js');
  if (worker !== null) {
    const pyodideMatch = worker.match(/PYODIDE_VERSION\s*=\s*'([^']+)'/);
    if (!pyodideMatch) {
      errors.push('public/fm-save-worker.js: missing PYODIDE_VERSION constant');
    } else if (pyodideMatch[1] !== pyodideVersion) {
      errors.push(
        `public/fm-save-worker.js: PYODIDE_VERSION (${pyodideMatch[1]}) does not match manifest (${pyodideVersion})`,
      );
    }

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

    const wheelShaMatch = worker.match(/FMSAVE_WHEEL_SHA256\s*=\s*[\s\S]*?'([^']+)'/);
    if (!wheelShaMatch) {
      errors.push('public/fm-save-worker.js: missing FMSAVE_WHEEL_SHA256 constant');
    } else if (!/^[0-9a-f]{64}$/.test(wheelShaMatch[1]) || wheelShaMatch[1] !== wheelSha256) {
      errors.push(
        `public/fm-save-worker.js: FMSAVE_WHEEL_SHA256 (${wheelShaMatch[1]}) does not match manifest (${wheelSha256})`,
      );
    }
  }

  // 2b. requirements-fmsave.txt
  const requirementsFmsave = await readText('requirements-fmsave.txt');
  if (requirementsFmsave !== null) {
    const matches = [...requirementsFmsave.matchAll(/fmsave==(\d+\.\d+\.\d+)/g)].map((m) => m[1]);
    if (matches.length === 0) {
      errors.push('requirements-fmsave.txt: missing fmsave==<version> pin');
    } else if (matches.some((v) => v !== fmsaveVersion)) {
      errors.push(
        `requirements-fmsave.txt: pinned fmsave (${matches.join(', ')}) does not match manifest (${fmsaveVersion})`,
      );
    }
  }

  const checkWorkflowRequirementsRef = (workflowPath, source, minInstalls, jobHint) => {
    const installMatches = [...source.matchAll(/-r\s+requirements-fmsave\.txt\b/g)];
    if (installMatches.length < minInstalls) {
      errors.push(
        `${workflowPath}: expected at least ${minInstalls} '-r requirements-fmsave.txt' install reference(s) (${jobHint}), found ${installMatches.length}`,
      );
    }
    const cacheMatches = [
      ...source.matchAll(/cache-dependency-path:\s*['"]?requirements-fmsave\.txt['"]?/g),
    ];
    if (cacheMatches.length < minInstalls) {
      errors.push(
        `${workflowPath}: expected at least ${minInstalls} pip cache-dependency-path: 'requirements-fmsave.txt' reference(s) (${jobHint}), found ${cacheMatches.length}`,
      );
    }
    const inlinePins = [...source.matchAll(/fmsave==(\d+\.\d+\.\d+)/g)].map((m) => m[1]);
    if (inlinePins.some((v) => v !== fmsaveVersion)) {
      errors.push(
        `${workflowPath}: inline fmsave pin (${inlinePins.join(', ')}) does not match manifest (${fmsaveVersion})`,
      );
    }
  };

  // 3. .github/workflows/ci.yml (verify and real-save-regression jobs)
  const ciWorkflow = await readText('.github/workflows/ci.yml');
  if (ciWorkflow !== null) {
    checkWorkflowRequirementsRef(
      '.github/workflows/ci.yml',
      ciWorkflow,
      2,
      'verify and real-save-regression',
    );
  }

  // 4. .github/workflows/smoke-e2e.yml
  const smokeWorkflow = await readText('.github/workflows/smoke-e2e.yml');
  if (smokeWorkflow !== null) {
    checkWorkflowRequirementsRef('.github/workflows/smoke-e2e.yml', smokeWorkflow, 1, 'smoke');
  }

  // 5. .github/workflows/release.yml
  const releaseWorkflow = await readText('.github/workflows/release.yml');
  if (releaseWorkflow !== null) {
    checkWorkflowRequirementsRef(
      '.github/workflows/release.yml',
      releaseWorkflow,
      1,
      'build-and-verify',
    );
  }

  // 6. public/fm_layout_patcher.py (_VERIFIED_FM27_BUILD_CORES)
  const patcherSource = await readText('public/fm_layout_patcher.py');
  if (patcherSource !== null) {
    const coresMatch = patcherSource.match(/_VERIFIED_FM27_BUILD_CORES\s*=\s*\(([\s\S]*?)\)/);
    if (!coresMatch) {
      errors.push('public/fm_layout_patcher.py: missing _VERIFIED_FM27_BUILD_CORES tuple');
    } else {
      const patcherCores = [...coresMatch[1].matchAll(/['"](\d+\.\d+\.\d+)['"]/g)].map((m) => m[1]);
      for (const core of verifiedBuildCores) {
        if (!patcherCores.includes(core)) {
          errors.push(
            `public/fm_layout_patcher.py: _VERIFIED_FM27_BUILD_CORES is missing verified build core "${core}"`,
          );
        }
      }
    }
  }

  // 7. src/utils/fm27SaveCompatibility.ts (FM27_SAVE_COMPATIBILITY_MATRIX)
  const compatSource = await readText('src/utils/fm27SaveCompatibility.ts');
  if (compatSource !== null) {
    const rows = parseCompatibilityMatrixRows(compatSource);
    if (rows.length === 0) {
      errors.push(
        'src/utils/fm27SaveCompatibility.ts: unable to parse FM27_SAVE_COMPATIBILITY_MATRIX rows',
      );
    } else {
      for (const core of verifiedBuildCores) {
        const matchedRow = rows.find((row) =>
          row.buildPrefixes.some((prefix) => matchesBuildPrefix(core, prefix)),
        );
        if (!matchedRow) {
          errors.push(
            `src/utils/fm27SaveCompatibility.ts: missing FM27_SAVE_COMPATIBILITY_MATRIX buildPrefixes match for "${core}"`,
          );
        } else if (matchedRow.level !== 'verified') {
          errors.push(
            `src/utils/fm27SaveCompatibility.ts: FM27_SAVE_COMPATIBILITY_MATRIX row "${matchedRow.id}" for "${core}" has level "${matchedRow.level}" (expected "verified")`,
          );
        }
      }
    }
    if (!compatSource.includes(fmsaveVersion)) {
      errors.push(`src/utils/fm27SaveCompatibility.ts: does not reference fmsave ${fmsaveVersion}`);
    }
  }

  // 8. src/data/fm27KnowledgeBase.ts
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
    const patchIdSlug = verifiedFm27Patch.replace(/\./g, '-');
    const entryChunks = kbSource.split(/\bid:\s*'/);
    const hasDedicatedEntry = entryChunks.slice(1).some((chunk) => {
      const idEnd = chunk.indexOf("'");
      if (idEnd === -1) return false;
      const entryId = chunk.slice(0, idEnd);
      if (!entryId.includes(patchIdSlug)) return false;
      return verifiedBuildPattern.test(chunk);
    });
    if (!hasDedicatedEntry) {
      errors.push(
        `src/data/fm27KnowledgeBase.ts: missing dedicated FM27_KNOWLEDGE_BASE entry for verified patch "${verifiedFm27Patch}" (id containing "${patchIdSlug}")`,
      );
    }
    if (!kbSource.includes(fmsaveVersion)) {
      errors.push(
        `src/data/fm27KnowledgeBase.ts: does not document pinned fmsave ${fmsaveVersion}`,
      );
    }
  }

  // 9. docs/save-compatibility-matrix.md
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
    const tableRows = parseMarkdownTableRows(compatDoc);
    const latestRow = tableRows.find((cells) => cells[0] && cells[0].includes(verifiedFm27Patch));
    if (!latestRow) {
      errors.push(
        `docs/save-compatibility-matrix.md: missing matrix table row for latest verified patch "${verifiedFm27Patch}"`,
      );
    } else if (latestRow[1] !== 'Verified') {
      errors.push(
        `docs/save-compatibility-matrix.md: matrix table row for "${verifiedFm27Patch}" has status "${latestRow[1]}" (expected "Verified")`,
      );
    }
    for (const build of verifiedBuilds) {
      const buildRow = tableRows.find((cells) => cells[0] && cells[0].includes(build));
      if (!buildRow) {
        errors.push(
          `docs/save-compatibility-matrix.md: missing matrix table row for verified build "${build}"`,
        );
      } else if (buildRow[1] !== 'Verified') {
        errors.push(
          `docs/save-compatibility-matrix.md: matrix table row for "${build}" has status "${buildRow[1]}" (expected "Verified")`,
        );
      }
    }
  }

  // 10. docs/upstream-fmsave-watch.md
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

  // 10b. docs/release-process.md and AGENTS.md (fmsave==<version> pins)
  for (const docPath of ['docs/release-process.md', 'AGENTS.md']) {
    const docText = await readText(docPath);
    if (docText !== null) {
      const matches = [...docText.matchAll(/fmsave==(\d+\.\d+\.\d+)/g)].map((m) => m[1]);
      if (matches.length === 0) {
        errors.push(`${docPath}: missing fmsave==<version> pin`);
      } else if (matches.some((v) => v !== fmsaveVersion)) {
        errors.push(
          `${docPath}: pinned fmsave (${matches.join(', ')}) does not match manifest (${fmsaveVersion})`,
        );
      }
    }
  }

  // 11. src/data/fm27PatchVersion.ts & src/data/fm27GuidanceRegistry.ts (VERIFIED_FM27_PATCH)
  const patchVersionSource = await readText('src/data/fm27PatchVersion.ts');
  if (patchVersionSource !== null) {
    const patchConstMatch = patchVersionSource.match(
      /export\s+const\s+VERIFIED_FM27_PATCH\s*=\s*['"](\d+\.\d+\.\d+)['"]/,
    );
    if (!patchConstMatch) {
      errors.push('src/data/fm27PatchVersion.ts: missing VERIFIED_FM27_PATCH constant');
    } else if (patchConstMatch[1] !== verifiedFm27Patch) {
      errors.push(
        `src/data/fm27PatchVersion.ts: VERIFIED_FM27_PATCH (${patchConstMatch[1]}) does not match manifest (${verifiedFm27Patch})`,
      );
    }
  }
  const guidanceSource = await readText('src/data/fm27GuidanceRegistry.ts');
  if (guidanceSource !== null && !guidanceSource.includes('VERIFIED_FM27_PATCH')) {
    errors.push('src/data/fm27GuidanceRegistry.ts: missing VERIFIED_FM27_PATCH re-export');
  }

  // 12. src/data/fm27Roles.json role catalog provenance parity
  const rolesRaw = await readText('src/data/fm27Roles.json');
  if (rolesRaw !== null) {
    let roles;
    try {
      roles = JSON.parse(rolesRaw);
    } catch (error) {
      errors.push(`src/data/fm27Roles.json: invalid JSON (${error.message})`);
    }
    if (roles !== undefined) {
      if (!Array.isArray(roles) || roles.length === 0) {
        errors.push('src/data/fm27Roles.json: expected a non-empty JSON array of roles');
      } else {
        const expectedPatchVerified = `FM27 ${verifiedFm27Patch}`;
        const badBuildRoles = [];
        const badPatchRoles = [];
        for (const role of roles) {
          const roleName =
            role && typeof role === 'object' && typeof role.name === 'string'
              ? role.name
              : '<unknown>';
          if (!role || typeof role !== 'object' || role.lastVerifiedBuild !== verifiedFm27Patch) {
            badBuildRoles.push(`${roleName} (${role?.lastVerifiedBuild ?? 'missing'})`);
          }
          if (!role || typeof role !== 'object' || role.patchVerified !== expectedPatchVerified) {
            badPatchRoles.push(`${roleName} (${role?.patchVerified ?? 'missing'})`);
          }
        }
        if (badBuildRoles.length > 0) {
          errors.push(
            `src/data/fm27Roles.json: ${badBuildRoles.length} role(s) have lastVerifiedBuild !== "${verifiedFm27Patch}" (e.g. ${badBuildRoles.slice(0, 3).join(', ')})`,
          );
        }
        if (badPatchRoles.length > 0) {
          errors.push(
            `src/data/fm27Roles.json: ${badPatchRoles.length} role(s) have patchVerified !== "${expectedPatchVerified}" (e.g. ${badPatchRoles.slice(0, 3).join(', ')})`,
          );
        }
      }
    }
  }

  // 13. Active build-gate fmsave version clauses in src/utils/decoderFieldCoverage.ts, docs/decoder-field-coverage.md, and docs/data-parity-contract-map.md (rows 103 & 109)
  const activeBuildGateVersionRe =
    /(?:disabled|empty|build-gated)\s+on\s+[^;)\n]*?\bin\s+`?fmsave\s+(\d+\.\d+\.\d+)`?/gi;

  for (const coverageFile of [
    'src/utils/decoderFieldCoverage.ts',
    'docs/decoder-field-coverage.md',
  ]) {
    const coverageSource = await readText(coverageFile);
    if (coverageSource !== null) {
      const gateVersions = [...coverageSource.matchAll(activeBuildGateVersionRe)].map((m) => m[1]);
      if (gateVersions.length === 0) {
        errors.push(`${coverageFile}: missing active build-gate fmsave <version> clauses`);
      } else {
        const drifted = [...new Set(gateVersions.filter((v) => v !== fmsaveVersion))];
        if (drifted.length > 0) {
          errors.push(
            `${coverageFile}: active build-gate fmsave version(s) (${drifted.join(', ')}) do not match manifest (${fmsaveVersion})`,
          );
        }
      }
    }
  }

  const parityMapDoc = await readText('docs/data-parity-contract-map.md');
  if (parityMapDoc !== null) {
    const parityRows = parseMarkdownTableRows(parityMapDoc);
    for (const rowId of ['103', '109']) {
      const row = parityRows.find((cells) => cells[0] === rowId);
      if (!row) {
        errors.push(`docs/data-parity-contract-map.md: missing parity row ${rowId}`);
        continue;
      }
      const rowText = row.join(' | ');
      const rowGateVersions = [...rowText.matchAll(activeBuildGateVersionRe)].map((m) => m[1]);
      if (rowGateVersions.length === 0) {
        errors.push(
          `docs/data-parity-contract-map.md: row ${rowId} is missing an active build-gate fmsave <version> clause`,
        );
      } else {
        const drifted = [...new Set(rowGateVersions.filter((v) => v !== fmsaveVersion))];
        if (drifted.length > 0) {
          errors.push(
            `docs/data-parity-contract-map.md: row ${rowId} active build-gate fmsave version(s) (${drifted.join(', ')}) do not match manifest (${fmsaveVersion})`,
          );
        }
      }
    }
  }

  return {
    ok: errors.length === 0,
    manifest,
    errors,
  };
}

const isDirectExecution = process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename;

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
