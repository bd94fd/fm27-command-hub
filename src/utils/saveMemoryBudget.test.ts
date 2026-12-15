import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BROWSER_WORKER_BUFFER_LIMIT_BYTES,
  isLargeSaveFile,
  isLowMemoryDevice,
  LARGE_SAVE_BYTES,
  resolveFallbackFastSync,
} from './saveMemoryBudget';

test('large save threshold covers 250-265 MB FM saves', () => {
  assert.equal(LARGE_SAVE_BYTES, 200 * 1024 * 1024);
  assert.equal(BROWSER_WORKER_BUFFER_LIMIT_BYTES, 64 * 1024 * 1024);
  assert.equal(isLargeSaveFile(10), false);
  assert.equal(isLargeSaveFile(199 * 1024 * 1024), false);
  assert.equal(isLargeSaveFile(250 * 1024 * 1024), true);
  assert.equal(isLargeSaveFile(Number.NaN), false);
});

test('low-memory detection includes 4 GB devices and ignores unknown or 8 GB+ devices', () => {
  assert.equal(isLowMemoryDevice(undefined), false);
  assert.equal(isLowMemoryDevice(0), false);
  assert.equal(isLowMemoryDevice(Number.NaN), false);
  assert.equal(isLowMemoryDevice(2), true);
  assert.equal(isLowMemoryDevice(4), true);
  assert.equal(isLowMemoryDevice(8), false);
});

test('a browser fallback keeps Full Sync on 8 GB devices and desktop browsers with unknown memory', () => {
  assert.equal(
    resolveFallbackFastSync({
      requestedFastSync: false,
      fileSizeBytes: 250 * 1024 * 1024,
      deviceMemoryGb: 8,
      isMobileDevice: true,
    }),
    false,
  );
  assert.equal(
    resolveFallbackFastSync({
      requestedFastSync: undefined,
      fileSizeBytes: 250 * 1024 * 1024,
      deviceMemoryGb: undefined,
      isMobileDevice: false,
    }),
    false,
  );
  assert.equal(
    resolveFallbackFastSync({
      requestedFastSync: false,
      fileSizeBytes: 250 * 1024 * 1024,
      deviceMemoryGb: undefined,
    }),
    false,
  );
  assert.equal(
    resolveFallbackFastSync({
      requestedFastSync: false,
      fileSizeBytes: 250 * 1024 * 1024,
      deviceMemoryGb: 0,
      isMobileDevice: false,
    }),
    false,
  );
});

test('a large save upgrades to Fast Sync on 2 GB, 4 GB, and unknown-memory mobile devices', () => {
  assert.equal(
    resolveFallbackFastSync({
      requestedFastSync: false,
      fileSizeBytes: 250 * 1024 * 1024,
      deviceMemoryGb: 2,
    }),
    true,
  );
  assert.equal(
    resolveFallbackFastSync({
      requestedFastSync: false,
      fileSizeBytes: 250 * 1024 * 1024,
      deviceMemoryGb: 4,
    }),
    true,
  );
  assert.equal(
    resolveFallbackFastSync({
      requestedFastSync: false,
      fileSizeBytes: 250 * 1024 * 1024,
      deviceMemoryGb: undefined,
      isMobileDevice: true,
    }),
    true,
  );
  assert.equal(
    resolveFallbackFastSync({
      requestedFastSync: false,
      fileSizeBytes: 250 * 1024 * 1024,
      deviceMemoryGb: 0,
      isMobileDevice: true,
    }),
    true,
  );
});

test('a small save keeps Full Sync even on low-memory or unknown-memory mobile devices', () => {
  assert.equal(
    resolveFallbackFastSync({
      requestedFastSync: false,
      fileSizeBytes: 20 * 1024 * 1024,
      deviceMemoryGb: 2,
    }),
    false,
  );
  assert.equal(
    resolveFallbackFastSync({
      requestedFastSync: false,
      fileSizeBytes: 199 * 1024 * 1024,
      deviceMemoryGb: undefined,
      isMobileDevice: true,
    }),
    false,
  );
});

test('an explicit Fast Sync request always stays Fast Sync', () => {
  assert.equal(
    resolveFallbackFastSync({
      requestedFastSync: true,
      fileSizeBytes: 20 * 1024 * 1024,
      deviceMemoryGb: 8,
    }),
    true,
  );
});
