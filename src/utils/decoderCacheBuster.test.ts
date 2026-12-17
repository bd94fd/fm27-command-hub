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
  'public/fm-save-worker.js': '8ac19bf7b5e1b88c2cf37231677c853d7d49d416933539effe55334546563f3e',
  'public/fm-save-mapper.py': 'd5f09028846999fb4d06de93a841d7c052a583b47f2ab750932d46c87d5e96e4',
  'public/fm_fmsave_adapter.py': 'ed61b01da3e8473da2b21523315becd115a7430822de8d2e34aabb6c7748b706',
  'public/fm_layout_patcher.py': '21dc43c995c10152a80c0e3259350c7f1ad9e684ececf4aa25ba549f5722325a',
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
