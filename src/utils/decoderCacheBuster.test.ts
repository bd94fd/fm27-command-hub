import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { WORKER_CACHE_BUSTER } from './fmSaveHydrator';
import { normalizeDecoderVersionTag } from './decoderVersion';
import { DECODED_CACHE_SCHEMA_VERSION } from '../services/saveCache';

/**
 * The decoder lives outside the precache, so a phone can only be stopped from running an
 * old decoder by the `?v=` cache buster. Nothing in the build ties that buster to the
 * decoder files, so this guard does: if a decoder file changes and the buster does not,
 * the hashes below stop matching and this test fails.
 *
 * When it fails on purpose (a real decoder change), bump WORKER_CACHE_BUSTER here and
 * MAPPER_CACHE_BUSTER in public/fm-save-mapper.py, then paste the new hashes.
 */
const EXPECTED = {
  'public/fm-save-worker.js': 'a59e57732fd2e1991ffd3f44aeef1e9b12fdf6a463a20672dcb3cc6d0d1e8dee',
  'public/fm-save-mapper.py': 'b24a9c508939f5ad0e7e03e1b88001cac74a3728b4f88e9635b7b5222813414d',
  'public/fm_fmsave_adapter.py': '7552a0b49d9d2917d780ca3812e5f3466b69f361535ead7f3caabd243b47a0e7',
  'public/fm_layout_patcher.py': 'c9ff51652e679c33147f600e91a1281086322ae1963101186bf0030efd2753d0',
};

const repoRoot = path.resolve(import.meta.dirname, '..', '..');

function hashOf(relativePath: string): string {
  return createHash('sha256')
    .update(readFileSync(path.join(repoRoot, relativePath)))
    .digest('hex');
}

test('decoder files match the recorded hashes, so the cache buster is current', () => {
  for (const [file, expected] of Object.entries(EXPECTED)) {
    assert.equal(
      hashOf(file),
      expected,
      `${file} changed. Bump WORKER_CACHE_BUSTER and MAPPER_CACHE_BUSTER, then update the hash for ${file}.`,
    );
  }
});

test('the worker, mapper, and decoded-save cache schema versions agree', () => {
  const mapperSrc = readFileSync(path.join(repoRoot, 'public/fm-save-mapper.py'), 'utf8');
  const mapperMatch = mapperSrc.match(/MAPPER_CACHE_BUSTER\s*=\s*"(\?v=\d+)"/);
  assert.ok(mapperMatch, 'MAPPER_CACHE_BUSTER must be declared in public/fm-save-mapper.py');
  assert.equal(
    mapperMatch[1],
    WORKER_CACHE_BUSTER,
    'public/fm-save-mapper.py and WORKER_CACHE_BUSTER must use the same version',
  );
  assert.equal(
    DECODED_CACHE_SCHEMA_VERSION,
    `r15-${normalizeDecoderVersionTag(WORKER_CACHE_BUSTER)}`,
    'DECODED_CACHE_SCHEMA_VERSION must track WORKER_CACHE_BUSTER so decoder updates automatically re-decode re-uploaded saves',
  );
});
