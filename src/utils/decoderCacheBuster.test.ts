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
  'public/fm-save-worker.js': '02a8e6b818d6cb0e5b164a7a5dd0e3a84248037089a27711b3b6b78e92e2e830',
  'public/fm-save-mapper.py': '53c54cbf69c0a464ac9ff24eaae396ad38aaa47d311a9168f532405bc15ffe76',
  'public/fm_fmsave_adapter.py': '3904be5d859f1fbf1e9a28fe6dd348e79e5f9423f9139f6741ec8ee35fed837d',
  'public/fm_layout_patcher.py': 'dd21100d89dafc34730c3c05aaf360982298cd098a73c2241afb11b2e11fb0a6',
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
