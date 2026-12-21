import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DECODE_TARGET_STORAGE_KEY,
  clearDecodeTarget,
  defaultDecodeTarget,
  isExplicitDecodeTarget,
  isMobileUserAgent,
  readStoredDecodeTarget,
  resolveDecodeTarget,
  resolveDecodeTargetState,
  resolveDecoderPrewarmMode,
  shouldPrewarmLocalDecoder,
  writeStoredDecodeTarget,
} from './decodeTarget.ts';

test('R640: on-device decode is the default on both desktop and mobile while server is opt-in', () => {
  assert.equal(defaultDecodeTarget(true), 'local');
  assert.equal(defaultDecodeTarget(false), 'local');
  assert.equal(resolveDecodeTarget('server', true), 'server');
  assert.equal(resolveDecodeTarget('server', false), 'server');
  assert.equal(resolveDecodeTarget('local', false), 'local');
  assert.equal(resolveDecodeTarget('garbage', true), 'local');
  assert.equal(resolveDecodeTarget('garbage', false), 'local');
  assert.equal(resolveDecodeTarget(null, false), 'local');
});

test('mobile user agents are detected', () => {
  assert.equal(isMobileUserAgent('Mozilla/5.0 (Linux; Android 15; Pixel 10 Pro XL)'), true);
  assert.equal(isMobileUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)'), true);
  assert.equal(isMobileUserAgent('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)'), false);
});

test('R572: local prewarm allows online desktop and low-RAM cache-only warming while skipping offline/data-saver/2g', () => {
  const base = { target: 'local' as const, online: true };
  assert.equal(shouldPrewarmLocalDecoder(base), true);
  assert.equal(shouldPrewarmLocalDecoder({ ...base, target: 'server' }), true);
  assert.equal(shouldPrewarmLocalDecoder({ ...base, online: false }), false);
  assert.equal(shouldPrewarmLocalDecoder({ ...base, saveData: true }), false);
  assert.equal(shouldPrewarmLocalDecoder({ ...base, effectiveType: '2g' }), false);
  assert.equal(shouldPrewarmLocalDecoder({ ...base, effectiveType: 'slow-2g' }), false);
  assert.equal(shouldPrewarmLocalDecoder({ ...base, deviceMemoryGb: 2 }), true);
  assert.equal(shouldPrewarmLocalDecoder({ ...base, deviceMemoryGb: 8 }), true);

  assert.equal(resolveDecoderPrewarmMode(base), 'resident');
  assert.equal(resolveDecoderPrewarmMode({ ...base, deviceMemoryGb: 8 }), 'resident');
  assert.equal(resolveDecoderPrewarmMode({ ...base, target: 'server' }), 'cache_only');
  assert.equal(
    resolveDecoderPrewarmMode({ ...base, target: 'server', deviceMemoryGb: 16 }),
    'cache_only',
  );
  assert.equal(resolveDecoderPrewarmMode({ ...base, deviceMemoryGb: 2 }), 'cache_only');
  assert.equal(resolveDecoderPrewarmMode({ ...base, deviceMemoryGb: 3.5 }), 'cache_only');
  assert.equal(resolveDecoderPrewarmMode({ ...base, online: false }), 'none');
  assert.equal(resolveDecoderPrewarmMode({ ...base, saveData: true }), 'none');
  assert.equal(resolveDecoderPrewarmMode({ ...base, effectiveType: '2g' }), 'none');
  assert.equal(resolveDecoderPrewarmMode({ ...base, effectiveType: 'slow-2g' }), 'none');
});

test('R485: clearDecodeTarget removes stored preference safely and handles missing or throwing storage', () => {
  const store = new Map<string, string>([[DECODE_TARGET_STORAGE_KEY, 'server']]);
  const removed = clearDecodeTarget({
    removeItem: (key: string) => {
      store.delete(key);
    },
  });
  assert.equal(removed, true);
  assert.equal(store.has(DECODE_TARGET_STORAGE_KEY), false);

  assert.equal(clearDecodeTarget(null), false);
  assert.equal(
    clearDecodeTarget({
      removeItem: () => {
        throw new Error('SecurityError');
      },
    }),
    false,
  );
});

test('R496: explicit decode target helpers distinguish unchosen defaults from user choices', () => {
  const store = new Map<string, string>();
  const storage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
  };

  assert.equal(isExplicitDecodeTarget('local'), true);
  assert.equal(isExplicitDecodeTarget('server'), true);
  assert.equal(isExplicitDecodeTarget(null), false);
  assert.equal(isExplicitDecodeTarget('auto'), false);

  // Unchosen desktop default is local, not explicit, and does not write to storage
  assert.equal(readStoredDecodeTarget(storage), null);
  assert.deepEqual(resolveDecodeTargetState(readStoredDecodeTarget(storage), false), {
    target: 'local',
    isExplicit: false,
  });
  assert.equal(store.size, 0);

  // Explicit server opt-in persists and marks isExplicit: true
  assert.equal(writeStoredDecodeTarget('server', storage), true);
  assert.equal(readStoredDecodeTarget(storage), 'server');
  assert.deepEqual(resolveDecodeTargetState(readStoredDecodeTarget(storage), false), {
    target: 'server',
    isExplicit: true,
  });

  // Explicit local selection also persists and marks isExplicit: true
  assert.equal(writeStoredDecodeTarget('local', storage), true);
  assert.equal(readStoredDecodeTarget(storage), 'local');
  assert.deepEqual(resolveDecodeTargetState(readStoredDecodeTarget(storage), false), {
    target: 'local',
    isExplicit: true,
  });

  // Missing or throwing storage is handled gracefully
  assert.equal(readStoredDecodeTarget(null), null);
  assert.equal(writeStoredDecodeTarget('server', null), false);
  assert.equal(
    readStoredDecodeTarget({
      getItem: () => {
        throw new Error('SecurityError');
      },
    }),
    null,
  );
  assert.equal(
    writeStoredDecodeTarget('server', {
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
    }),
    false,
  );
});
