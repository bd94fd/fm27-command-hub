import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { checkFmsaveSync } from '../../scripts/check-fmsave-sync.mjs';

const REPO_ROOT = process.cwd();

const SYNCED_FILES = [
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

async function copySyncedFixture(): Promise<string> {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'fm27-fmsave-sync-'));
  for (const rel of SYNCED_FILES) {
    const dest = path.join(tmpDir, rel);
    await fs.mkdir(path.dirname(dest), { recursive: true });
    await fs.copyFile(path.join(REPO_ROOT, rel), dest);
  }
  return tmpDir;
}

test('R224 / R273 / R302: check-fmsave-sync passes on the synced repository without network access', async () => {
  const result = await checkFmsaveSync(REPO_ROOT);
  assert.equal(result.ok, true, `Expected synced repo to pass, got: ${result.errors.join('; ')}`);
  assert.equal(result.manifest?.fmsaveVersion, '0.26.4');
  assert.equal(result.manifest?.pyodideVersion, '314.0.8');
  assert.equal(
    result.manifest?.wheelSha256,
    '448bada2263995b5865895da3dc90b69c16c51c8313da9e8e5190e7aad0d34c6',
  );
  assert.equal(result.manifest?.verifiedFm27Patch, '27.2.1');
  assert.ok(result.manifest?.verifiedBuilds?.includes('27.2.1+2536568'));
  assert.ok(result.manifest?.verifiedBuilds?.includes('27.2.0+2531741'));
});

test('R224 / R273: check-fmsave-sync fails when any pin, patcher core, matrix row, KB entry, workflow, or doc drifts from the release manifest', async () => {
  const tmpDir = await copySyncedFixture();
  try {
    // 1. Mutate Dockerfile pin
    const dockerPath = path.join(tmpDir, 'Dockerfile');
    const dockerOriginal = await fs.readFile(dockerPath, 'utf8');
    await fs.writeFile(dockerPath, dockerOriginal.replace(/fmsave==0\.26\.4/g, 'fmsave==0.14.5'));
    const dockerFail = await checkFmsaveSync(tmpDir);
    assert.equal(dockerFail.ok, false);
    assert.ok(dockerFail.errors.some((e) => e.includes('Dockerfile')));
    await fs.writeFile(dockerPath, dockerOriginal);

    // 2. Mutate public/fm_layout_patcher.py _VERIFIED_FM27_BUILD_CORES
    const patcherPath = path.join(tmpDir, 'public/fm_layout_patcher.py');
    const patcherOriginal = await fs.readFile(patcherPath, 'utf8');
    await fs.writeFile(patcherPath, patcherOriginal.replace(', "27.2.1"', ''));
    const patcherFail = await checkFmsaveSync(tmpDir);
    assert.equal(patcherFail.ok, false);
    assert.ok(patcherFail.errors.some((e) => e.includes('public/fm_layout_patcher.py')));
    await fs.writeFile(patcherPath, patcherOriginal);

    // 3. Mutate compatibility matrix buildPrefixes and verified level
    const compatPath = path.join(tmpDir, 'src/utils/fm27SaveCompatibility.ts');
    const compatOriginal = await fs.readFile(compatPath, 'utf8');
    await fs.writeFile(
      compatPath,
      compatOriginal.replace("buildPrefixes: ['27.2.0', '27.2.1']", "buildPrefixes: ['27.2.0']"),
    );
    const compatPrefixFail = await checkFmsaveSync(tmpDir);
    assert.equal(compatPrefixFail.ok, false);
    assert.ok(compatPrefixFail.errors.some((e) => e.includes('fm27SaveCompatibility.ts')));
    await fs.writeFile(
      compatPath,
      compatOriginal.replace(
        "buildPrefixes: ['27.2.0', '27.2.1'],\n    layoutBase: '27.2',\n    level: 'verified',",
        "buildPrefixes: ['27.2.0', '27.2.1'],\n    layoutBase: '27.2',\n    level: 'untested',",
      ),
    );
    const compatLevelFail = await checkFmsaveSync(tmpDir);
    assert.equal(compatLevelFail.ok, false);
    assert.ok(compatLevelFail.errors.some((e) => e.includes('expected "verified"')));
    await fs.writeFile(compatPath, compatOriginal);

    // 4. Mutate FM27_KNOWLEDGE_BASE dedicated patch entry
    const kbPath = path.join(tmpDir, 'src/data/fm27KnowledgeBase.ts');
    const kbOriginal = await fs.readFile(kbPath, 'utf8');
    await fs.writeFile(
      kbPath,
      kbOriginal.replace("id: 'patch-27-2-1-hotfix'", "id: 'patch-27-2-0-other'"),
    );
    const kbFail = await checkFmsaveSync(tmpDir);
    assert.equal(kbFail.ok, false);
    assert.ok(kbFail.errors.some((e) => e.includes('fm27KnowledgeBase.ts')));
    await fs.writeFile(kbPath, kbOriginal);

    // 5. Mutate docs/save-compatibility-matrix.md status from Verified to Untested
    const docPath = path.join(tmpDir, 'docs/save-compatibility-matrix.md');
    const docOriginal = await fs.readFile(docPath, 'utf8');
    await fs.writeFile(
      docPath,
      docOriginal.replace(
        '| FM27 27.2.0 / 27.2.1 (`27.2.0+2531741`, `27.2.1+2536568`) | Verified |',
        '| FM27 27.2.0 / 27.2.1 (`27.2.0+2531741`, `27.2.1+2536568`) | Untested |',
      ),
    );
    const docStatusFail = await checkFmsaveSync(tmpDir);
    assert.equal(docStatusFail.ok, false);
    assert.ok(docStatusFail.errors.some((e) => e.includes('docs/save-compatibility-matrix.md')));
    await fs.writeFile(docPath, docOriginal);

    // 6. Mutate requirements-fmsave.txt pin (drift and missing)
    const reqPath = path.join(tmpDir, 'requirements-fmsave.txt');
    const reqOriginal = await fs.readFile(reqPath, 'utf8');
    await fs.writeFile(reqPath, reqOriginal.replace(/fmsave==0\.26\.4/g, 'fmsave==0.18.5'));
    const reqFail = await checkFmsaveSync(tmpDir);
    assert.equal(reqFail.ok, false);
    assert.ok(reqFail.errors.some((e) => e.includes('requirements-fmsave.txt')));
    await fs.writeFile(reqPath, 'fmsave\n');
    const reqMissingFail = await checkFmsaveSync(tmpDir);
    assert.equal(reqMissingFail.ok, false);
    assert.ok(
      reqMissingFail.errors.some(
        (e) => e.includes('requirements-fmsave.txt') && e.includes('missing fmsave==<version> pin'),
      ),
    );
    await fs.writeFile(reqPath, reqOriginal);

    // 6b. Mutate .github/workflows/ci.yml requirements-fmsave.txt reference
    const ciPath = path.join(tmpDir, '.github/workflows/ci.yml');
    const ciOriginal = await fs.readFile(ciPath, 'utf8');
    await fs.writeFile(ciPath, ciOriginal.replace(/-r requirements-fmsave\.txt/, 'fmsave==0.18.5'));
    const ciFail = await checkFmsaveSync(tmpDir);
    assert.equal(ciFail.ok, false);
    assert.ok(ciFail.errors.some((e) => e.includes('ci.yml')));
    await fs.writeFile(ciPath, ciOriginal);

    // 6c. Mutate .github/workflows/smoke-e2e.yml requirements-fmsave.txt reference (drift and missing)
    const smokePath = path.join(tmpDir, '.github/workflows/smoke-e2e.yml');
    const smokeOriginal = await fs.readFile(smokePath, 'utf8');
    await fs.writeFile(
      smokePath,
      smokeOriginal.replace(/-r requirements-fmsave\.txt/g, 'fmsave==0.18.5'),
    );
    const smokeFail = await checkFmsaveSync(tmpDir);
    assert.equal(smokeFail.ok, false);
    assert.ok(smokeFail.errors.some((e) => e.includes('smoke-e2e.yml')));
    await fs.writeFile(smokePath, smokeOriginal.replace(/-r requirements-fmsave\.txt/g, 'fmsave'));
    const smokeMissingFail = await checkFmsaveSync(tmpDir);
    assert.equal(smokeMissingFail.ok, false);
    assert.ok(
      smokeMissingFail.errors.some(
        (e) => e.includes('smoke-e2e.yml') && e.includes('-r requirements-fmsave.txt'),
      ),
    );
    await fs.writeFile(smokePath, smokeOriginal);

    // 7. Mutate .github/workflows/release.yml requirements-fmsave.txt reference (drift and missing)
    const releasePath = path.join(tmpDir, '.github/workflows/release.yml');
    const releaseOriginal = await fs.readFile(releasePath, 'utf8');
    await fs.writeFile(
      releasePath,
      releaseOriginal.replace(/-r requirements-fmsave\.txt/g, 'fmsave==0.18.5'),
    );
    const releaseFail = await checkFmsaveSync(tmpDir);
    assert.equal(releaseFail.ok, false);
    assert.ok(releaseFail.errors.some((e) => e.includes('release.yml')));
    await fs.writeFile(
      releasePath,
      releaseOriginal.replace(/-r requirements-fmsave\.txt/g, 'fmsave'),
    );
    const releaseMissingFail = await checkFmsaveSync(tmpDir);
    assert.equal(releaseMissingFail.ok, false);
    assert.ok(
      releaseMissingFail.errors.some(
        (e) => e.includes('release.yml') && e.includes('-r requirements-fmsave.txt'),
      ),
    );
    await fs.writeFile(releasePath, releaseOriginal);

    // 8. Mutate src/data/fm27PatchVersion.ts VERIFIED_FM27_PATCH
    const patchVersionPath = path.join(tmpDir, 'src/data/fm27PatchVersion.ts');
    const patchVersionOriginal = await fs.readFile(patchVersionPath, 'utf8');
    await fs.writeFile(
      patchVersionPath,
      patchVersionOriginal.replace(
        "VERIFIED_FM27_PATCH = '27.2.1'",
        "VERIFIED_FM27_PATCH = '27.1.0'",
      ),
    );
    const patchVersionFail = await checkFmsaveSync(tmpDir);
    assert.equal(patchVersionFail.ok, false);
    assert.ok(patchVersionFail.errors.some((e) => e.includes('fm27PatchVersion.ts')));
    await fs.writeFile(patchVersionPath, patchVersionOriginal);

    // 9. Mutate public/fm-save-worker.js PYODIDE_VERSION and FMSAVE_WHEEL_SHA256
    const workerPath = path.join(tmpDir, 'public/fm-save-worker.js');
    const workerOriginal = await fs.readFile(workerPath, 'utf8');
    await fs.writeFile(
      workerPath,
      workerOriginal.replace("PYODIDE_VERSION = '314.0.8'", "PYODIDE_VERSION = '314.0.7'"),
    );
    const pyodideDriftFail = await checkFmsaveSync(tmpDir);
    assert.equal(pyodideDriftFail.ok, false);
    assert.ok(
      pyodideDriftFail.errors.some(
        (e) => e.includes('public/fm-save-worker.js') && e.includes('PYODIDE_VERSION'),
      ),
    );
    await fs.writeFile(
      workerPath,
      workerOriginal.replace(
        '448bada2263995b5865895da3dc90b69c16c51c8313da9e8e5190e7aad0d34c6',
        '0000000000000000000000000000000000000000000000000000000000000000',
      ),
    );
    const wheelShaDriftFail = await checkFmsaveSync(tmpDir);
    assert.equal(wheelShaDriftFail.ok, false);
    assert.ok(
      wheelShaDriftFail.errors.some(
        (e) => e.includes('public/fm-save-worker.js') && e.includes('FMSAVE_WHEEL_SHA256'),
      ),
    );
    await fs.writeFile(workerPath, workerOriginal);

    // 10. Mutate config/fmsave-release.json pyodideVersion and wheelSha256 to invalid values
    const manifestPath = path.join(tmpDir, 'config/fmsave-release.json');
    const manifestOriginal = await fs.readFile(manifestPath, 'utf8');
    const parsedManifest = JSON.parse(manifestOriginal) as Record<string, unknown>;
    await fs.writeFile(
      manifestPath,
      JSON.stringify({ ...parsedManifest, wheelSha256: 'not-a-sha256' }, null, 2),
    );
    const invalidShaFail = await checkFmsaveSync(tmpDir);
    assert.equal(invalidShaFail.ok, false);
    assert.ok(invalidShaFail.errors.some((e) => e.includes('invalid wheelSha256')));
    await fs.writeFile(manifestPath, manifestOriginal);

    // 11. Mutate src/data/fm27Roles.json lastVerifiedBuild and patchVerified
    const rolesPath = path.join(tmpDir, 'src/data/fm27Roles.json');
    const rolesOriginal = await fs.readFile(rolesPath, 'utf8');
    const parsedRoles = JSON.parse(rolesOriginal) as Array<Record<string, unknown>>;
    const driftedBuildRoles = parsedRoles.map((role, index) =>
      index === 0 ? { ...role, lastVerifiedBuild: '27.1.1' } : role,
    );
    await fs.writeFile(rolesPath, JSON.stringify(driftedBuildRoles, null, 2));
    const roleBuildFail = await checkFmsaveSync(tmpDir);
    assert.equal(roleBuildFail.ok, false);
    assert.ok(
      roleBuildFail.errors.some(
        (e) => e.includes('src/data/fm27Roles.json') && e.includes('lastVerifiedBuild'),
      ),
    );
    const driftedPatchRoles = parsedRoles.map((role, index) =>
      index === 0 ? { ...role, patchVerified: 'FM27 27.1.1' } : role,
    );
    await fs.writeFile(rolesPath, JSON.stringify(driftedPatchRoles, null, 2));
    const rolePatchFail = await checkFmsaveSync(tmpDir);
    assert.equal(rolePatchFail.ok, false);
    assert.ok(
      rolePatchFail.errors.some(
        (e) => e.includes('src/data/fm27Roles.json') && e.includes('patchVerified'),
      ),
    );
    await fs.writeFile(rolesPath, rolesOriginal);

    // 12. Mutate docs/release-process.md and AGENTS.md fmsave== pins
    const releaseDocPath = path.join(tmpDir, 'docs/release-process.md');
    const releaseDocOriginal = await fs.readFile(releaseDocPath, 'utf8');
    await fs.writeFile(
      releaseDocPath,
      releaseDocOriginal.replace(/fmsave==0\.26\.4/g, 'fmsave==0.18.5'),
    );
    const releaseDocFail = await checkFmsaveSync(tmpDir);
    assert.equal(releaseDocFail.ok, false);
    assert.ok(releaseDocFail.errors.some((e) => e.includes('docs/release-process.md')));
    await fs.writeFile(releaseDocPath, releaseDocOriginal);

    const agentsDocPath = path.join(tmpDir, 'AGENTS.md');
    const agentsDocOriginal = await fs.readFile(agentsDocPath, 'utf8');
    await fs.writeFile(
      agentsDocPath,
      agentsDocOriginal.replace(/fmsave==0\.26\.4/g, 'fmsave==0.18.5'),
    );
    const agentsDocFail = await checkFmsaveSync(tmpDir);
    assert.equal(agentsDocFail.ok, false);
    assert.ok(agentsDocFail.errors.some((e) => e.includes('AGENTS.md')));
    await fs.writeFile(agentsDocPath, agentsDocOriginal);

    // 13. Mutate active build-gate version labels in decoderFieldCoverage.ts, decoder-field-coverage.md, and data-parity-contract-map.md
    const decoderCoveragePath = path.join(tmpDir, 'src/utils/decoderFieldCoverage.ts');
    const decoderCoverageOriginal = await fs.readFile(decoderCoveragePath, 'utf8');
    await fs.writeFile(
      decoderCoveragePath,
      decoderCoverageOriginal.replace(
        'empty on 27.2.0 and 27.2.1 in fmsave 0.26.4',
        'empty on 27.2.0 and 27.2.1 in fmsave 0.21.0',
      ),
    );
    const decoderCoverageFail = await checkFmsaveSync(tmpDir);
    assert.equal(decoderCoverageFail.ok, false);
    assert.ok(
      decoderCoverageFail.errors.some(
        (e) => e.includes('src/utils/decoderFieldCoverage.ts') && e.includes('0.21.0'),
      ),
    );
    await fs.writeFile(decoderCoveragePath, decoderCoverageOriginal);

    const decoderCoverageDocPath = path.join(tmpDir, 'docs/decoder-field-coverage.md');
    const decoderCoverageDocOriginal = await fs.readFile(decoderCoverageDocPath, 'utf8');
    await fs.writeFile(
      decoderCoverageDocPath,
      decoderCoverageDocOriginal.replace(
        'empty on 27.2.0 and 27.2.1 in fmsave 0.26.4',
        'empty on 27.2.0 and 27.2.1 in fmsave 0.21.0',
      ),
    );
    const decoderCoverageDocFail = await checkFmsaveSync(tmpDir);
    assert.equal(decoderCoverageDocFail.ok, false);
    assert.ok(
      decoderCoverageDocFail.errors.some(
        (e) => e.includes('docs/decoder-field-coverage.md') && e.includes('0.21.0'),
      ),
    );
    await fs.writeFile(decoderCoverageDocPath, decoderCoverageDocOriginal);

    const parityMapPath = path.join(tmpDir, 'docs/data-parity-contract-map.md');
    const parityMapOriginal = await fs.readFile(parityMapPath, 'utf8');
    await fs.writeFile(
      parityMapPath,
      parityMapOriginal.replace(
        'empty on `27.2.0` and `27.2.1` in `fmsave 0.26.4`',
        'empty on `27.2.0` and `27.2.1` in `fmsave 0.21.0`',
      ),
    );
    const parityMapFail = await checkFmsaveSync(tmpDir);
    assert.equal(parityMapFail.ok, false);
    assert.ok(
      parityMapFail.errors.some(
        (e) => e.includes('docs/data-parity-contract-map.md') && e.includes('row 103'),
      ),
    );
    await fs.writeFile(parityMapPath, parityMapOriginal);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
