import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { GIT_SHA_RE, normalizeSentryRelease, SAFE_SENTRY_RELEASE_RE } from './sentryRelease';

describe('sentryRelease', () => {
  test('shortens 40-character hex git SHAs to 12 lowercase characters', () => {
    const upperSha = 'ABCDEF0123456789ABCDEF0123456789ABCDEF01';
    assert.equal(GIT_SHA_RE.test(upperSha), true);
    assert.equal(normalizeSentryRelease(upperSha), 'abcdef012345');
    assert.equal(normalizeSentryRelease(`  ${upperSha.toLowerCase()}  `), 'abcdef012345');
  });

  test('preserves valid 1-to-32 character release strings unchanged after trimming', () => {
    assert.equal(normalizeSentryRelease('v1.2.3-rc.1_build'), 'v1.2.3-rc.1_build');
    assert.equal(normalizeSentryRelease('  2026.12.19  '), '2026.12.19');
    const maxLen = 'a'.repeat(32);
    assert.equal(SAFE_SENTRY_RELEASE_RE.test(maxLen), true);
    assert.equal(normalizeSentryRelease(maxLen), maxLen);
  });

  test('sanitizes special characters, collapses separators, and caps overlong strings at 32 chars', () => {
    assert.equal(normalizeSentryRelease('release / v1.0.0 @ prod!'), 'release-v1.0.0-prod');
    assert.equal(normalizeSentryRelease('---v1.0.0---'), '---v1.0.0---');
    assert.equal(normalizeSentryRelease('  ***v1.0.0***  '), 'v1.0.0');

    const overlong = 'release-name-with-more-than-thirty-two-characters-total';
    const normalized = normalizeSentryRelease(overlong);
    assert.equal(normalized, 'release-name-with-more-than-thir');
    assert.ok(normalized && normalized.length <= 32);
    assert.equal(SAFE_SENTRY_RELEASE_RE.test(normalized!), true);

    // Trailing hyphens introduced by 32-char slicing are stripped
    const trailingDashAtBoundary = `${'a'.repeat(31)}!extra`;
    assert.equal(normalizeSentryRelease(trailingDashAtBoundary), 'a'.repeat(31));
  });

  test('returns undefined for empty, whitespace, non-string, or unsanitizable values', () => {
    assert.equal(normalizeSentryRelease(undefined), undefined);
    assert.equal(normalizeSentryRelease(null), undefined);
    assert.equal(normalizeSentryRelease(12345), undefined);
    assert.equal(normalizeSentryRelease({}), undefined);
    assert.equal(normalizeSentryRelease(true), undefined);
    assert.equal(normalizeSentryRelease(''), undefined);
    assert.equal(normalizeSentryRelease('   \t\n  '), undefined);
    assert.equal(normalizeSentryRelease('///!!!@@@'), undefined);
  });
});
