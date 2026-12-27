/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  createLazyModuleLoader,
  injectLazyModuleFault,
  resetLazyModuleFaults,
} from './lazyModuleCache';

describe('R627: createLazyModuleLoader', () => {
  test('deduplicates concurrent in-flight loads and caches resolved results', async () => {
    let calls = 0;
    let resolveLoad!: (value: { ok: boolean }) => void;
    const loader = createLazyModuleLoader(() => {
      calls += 1;
      return new Promise<{ ok: boolean }>((resolve) => {
        resolveLoad = resolve;
      });
    });

    const p1 = loader.load();
    const p2 = loader.load();
    assert.equal(p1, p2);
    assert.equal(calls, 1);

    const resolved = { ok: true };
    resolveLoad(resolved);
    const [r1, r2] = await Promise.all([p1, p2]);
    assert.equal(r1, resolved);
    assert.equal(r2, resolved);

    const r3 = await loader.load();
    assert.equal(r3, resolved);
    assert.equal(calls, 1);
  });

  test('evicts rejected promises and synchronous throws so subsequent retries succeed', async () => {
    let attempt = 0;
    const loader = createLazyModuleLoader(() => {
      attempt += 1;
      if (attempt === 1) {
        return Promise.reject(new Error('Chunk fetch failed'));
      }
      if (attempt === 2) {
        throw new Error('Sync loader throw');
      }
      return Promise.resolve('loaded-module');
    });

    await assert.rejects(() => loader.load(), /Chunk fetch failed/);
    await assert.rejects(() => loader.load(), /Sync loader throw/);

    const result = await loader.load();
    assert.equal(result, 'loaded-module');
    assert.equal(attempt, 3);

    // Resolved value remains cached
    assert.equal(await loader.load(), 'loaded-module');
    assert.equal(attempt, 3);
  });

  test('uses promise-identity guard so a stale rejection never clears a newer load', async () => {
    let rejectFirst!: (err: Error) => void;
    let resolveSecond!: (val: string) => void;
    let attempt = 0;

    const loader = createLazyModuleLoader(() => {
      attempt += 1;
      if (attempt === 1) {
        return new Promise<string>((_resolve, reject) => {
          rejectFirst = reject;
        });
      }
      return new Promise<string>((resolve) => {
        resolveSecond = resolve;
      });
    });

    const first = loader.load();
    loader.reset();
    const second = loader.load();
    assert.notEqual(first, second);
    assert.equal(attempt, 2);

    rejectFirst(new Error('Stale network failure'));
    await assert.rejects(() => first, /Stale network failure/);

    // Newer in-flight promise must still be cached and returned on subsequent load() calls
    assert.equal(loader.load(), second);

    resolveSecond('fresh-module');
    assert.equal(await second, 'fresh-module');
    assert.equal(await loader.load(), 'fresh-module');
    assert.equal(attempt, 2);
  });
});

describe('R653: createRetryableLazy hygiene', () => {
  test('no non-test src/ file calls bare lazy( outside lazyModuleCache.ts and App.tsx createLazyCommandHubApp', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const srcRoot = path.join(process.cwd(), 'src');
    const bareLazyRx = /\b(?:React\.)?lazy\s*\(/;
    const offenders: string[] = [];

    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(fullPath);
          continue;
        }
        if (!/\.(ts|tsx)$/.test(entry.name) || /\.test\.(ts|tsx)$/.test(entry.name)) {
          continue;
        }
        const rel = path.relative(srcRoot, fullPath).replace(/\\/g, '/');
        if (rel === 'utils/lazyModuleCache.ts') continue;
        const content = fs.readFileSync(fullPath, 'utf8');
        if (!bareLazyRx.test(content)) continue;
        if (rel === 'App.tsx') {
          const matches = content.match(/\b(?:React\.)?lazy\s*\(/g) ?? [];
          if (matches.length === 1 && content.includes('const CommandHubApp = lazy(() =>')) {
            continue;
          }
        }
        offenders.push(rel);
      }
    };

    walk(srcRoot);
    assert.deepEqual(
      offenders,
      [],
      `Expected all module-level lazy imports to use createRetryableLazy, found: ${offenders.join(', ')}`,
    );
  });
});

describe('R888: lazyModuleCache fault-injection registry', () => {
  test('intercepts createLazyModuleLoader by key and recovers cleanly after times exhaustion', async () => {
    let calls = 0;
    const loader = createLazyModuleLoader(() => {
      calls += 1;
      return Promise.resolve({ loaded: calls });
    }, 'demoModule');

    try {
      // Prime cache before injecting fault to verify cacheEpoch invalidation
      assert.deepEqual(await loader.load(), { loaded: 1 });
      assert.equal(calls, 1);

      injectLazyModuleFault({
        kind: 'module',
        key: 'demoModule',
        error: new Error('Offline chunk miss'),
        times: 1,
      });

      await assert.rejects(() => loader.load(), /Offline chunk miss/);
      assert.equal(calls, 1);

      // Retry after 1-shot fault expires succeeds cleanly
      assert.deepEqual(await loader.load(), { loaded: 2 });
      assert.equal(calls, 2);
    } finally {
      resetLazyModuleFaults();
    }
  });

  test('supports predicate matching, error factories, default error messages, and disposer cleanup', async () => {
    const keyed = createLazyModuleLoader(() => Promise.resolve('keyed-ok'), 'alpha:chunk');
    const unkeyed = createLazyModuleLoader(() => Promise.resolve('unkeyed-ok'));

    try {
      // Non-matching kind/key rules are skipped; predicate rule matches
      const disposeComponentOnly = injectLazyModuleFault({
        kind: 'component',
        key: 'alpha:chunk',
      });
      const disposeOtherKey = injectLazyModuleFault({
        key: 'beta:chunk',
      });
      let factoryCalls = 0;
      const disposePredicate = injectLazyModuleFault({
        match: (ctx) => ctx.kind === 'module' && Boolean(ctx.key?.startsWith('alpha:')),
        error: () => {
          factoryCalls += 1;
          return new Error(`Dynamic fault #${factoryCalls}`);
        },
        times: 2,
      });

      await assert.rejects(() => keyed.load(), /Dynamic fault #1/);
      disposePredicate();
      // Removing the rule early lets subsequent loads succeed immediately
      assert.equal(await keyed.load(), 'keyed-ok');

      // Default error messages include key when present and omit it when absent
      injectLazyModuleFault({ key: 'alpha:chunk' });
      await assert.rejects(() => keyed.load(), /Simulated lazy chunk failure: alpha:chunk/);

      injectLazyModuleFault({
        match: (ctx) => ctx.kind === 'module' && ctx.key === undefined,
      });
      await assert.rejects(() => unkeyed.load(), /^Error: Simulated lazy chunk failure$/);

      // Zero-times rule is inert and disposer is idempotent
      const disposeZero = injectLazyModuleFault({ key: 'alpha:chunk', times: 0 });
      assert.equal(await keyed.load(), 'keyed-ok');
      disposeZero();
      disposeComponentOnly();
      disposeOtherKey();
    } finally {
      resetLazyModuleFaults();
    }
  });
});
