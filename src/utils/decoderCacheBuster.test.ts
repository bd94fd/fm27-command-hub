import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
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
  'public/fm-save-worker.js': 'e48dc8dcad84061cf89afc645fefdca1120b424ddf51ff9d9db3761e2ca4788d',
  'public/fm-save-mapper.py': 'd29f7971c37f80dcbb3d586ed1f412464f1846e913f51fb18e5c1107ba2e8b66',
  'public/fm_layout_patcher.py': '75a400bf07b4e0ca3d8b50e6515630a410c9bb8af6c2ebe4c128a51b9a4a1cf9',
};

const repoRoot = fileURLToPath(new URL('../../', import.meta.url));

function hashOf(relativePath: string): string {
  return createHash('sha256')
    .update(readFileSync(`${repoRoot}${relativePath}`))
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
  const mapperSrc = readFileSync(`${repoRoot}public/fm-save-mapper.py`, 'utf8');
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
