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
  'public/fm-save-worker.js',
  '.github/workflows/ci.yml',
  'src/utils/fm27SaveCompatibility.ts',
  'src/data/fm27KnowledgeBase.ts',
  'docs/save-compatibility-matrix.md',
  'docs/upstream-fmsave-watch.md',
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

test('R224: check-fmsave-sync passes on the synced repository without network access', async () => {
  const result = await checkFmsaveSync(REPO_ROOT);
  assert.equal(result.ok, true, `Expected synced repo to pass, got: ${result.errors.join('; ')}`);
  assert.equal(result.manifest?.fmsaveVersion, '0.18.5');
  assert.equal(result.manifest?.verifiedFm27Patch, '27.1.1');
});

test('R224: check-fmsave-sync fails when a pin, matrix row, or doc drifts from the release manifest', async () => {
  const tmpDir = await copySyncedFixture();
  try {
    // 1. Mutate Dockerfile pin
    const dockerPath = path.join(tmpDir, 'Dockerfile');
    const dockerOriginal = await fs.readFile(dockerPath, 'utf8');
    await fs.writeFile(dockerPath, dockerOriginal.replace(/fmsave==0\.18\.5/g, 'fmsave==0.14.5'));
    const dockerFail = await checkFmsaveSync(tmpDir);
    assert.equal(dockerFail.ok, false);
    assert.ok(dockerFail.errors.some((e) => e.includes('Dockerfile')));
    await fs.writeFile(dockerPath, dockerOriginal);

    // 2. Mutate compatibility matrix row
    const compatPath = path.join(tmpDir, 'src/utils/fm27SaveCompatibility.ts');
    const compatOriginal = await fs.readFile(compatPath, 'utf8');
    await fs.writeFile(compatPath, compatOriginal.replace("id: '27.1.1'", "id: '27.1.9'"));
    const compatFail = await checkFmsaveSync(tmpDir);
    assert.equal(compatFail.ok, false);
    assert.ok(compatFail.errors.some((e) => e.includes('fm27SaveCompatibility.ts')));
    await fs.writeFile(compatPath, compatOriginal);

    // 3. Mutate docs/save-compatibility-matrix.md
    const docPath = path.join(tmpDir, 'docs/save-compatibility-matrix.md');
    const docOriginal = await fs.readFile(docPath, 'utf8');
    await fs.writeFile(docPath, docOriginal.replace(/0\.18\.5/g, '0.14.5'));
    const docFail = await checkFmsaveSync(tmpDir);
    assert.equal(docFail.ok, false);
    assert.ok(docFail.errors.some((e) => e.includes('docs/save-compatibility-matrix.md')));
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
