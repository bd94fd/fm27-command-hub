/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  auditTestDeterminismFile,
  buildTestDeterminismBaselineManifest,
  runTestDeterminismAudit,
} from '../../scripts/lib/test-determinism-audit.mjs';
import {
  createDeferred,
  flushMicrotasks,
  waitForCondition,
  yieldToEventLoop,
} from '../testUtils/asyncSync.ts';

test('auditTestDeterminismFile detects non-zero setTimeout/delay and Math.random while allowing 0ms yields', () => {
  const sample = [
    'const okZero = () => new Promise((r) => setTimeout(r, 0));',
    'const okDefault = () => setTimeout(() => {});',
    'const badSleep = () => new Promise((r) => setTimeout(r, 25));',
    'const badWindow = () => window.setTimeout(() => {}, 15);',
    'const badGlobal = () => globalThis.setTimeout(() => {}, +10);',
    'const badDelay = async () => { await delay(20); };',
    'const badRand = () => Math.random();',
  ].join('\n');

  const result = auditTestDeterminismFile('src/example.test.ts', sample);
  assert.equal(result.sleeps.length, 4);
  assert.deepEqual(
    result.sleeps.map((entry: { line: number; ms: number; kind: string }) => [
      entry.line,
      entry.ms,
      entry.kind,
    ]),
    [
      [3, 25, 'setTimeout'],
      [4, 15, 'setTimeout'],
      [5, 10, 'setTimeout'],
      [6, 20, 'delay'],
    ],
  );
  assert.deepEqual(
    result.mathRandomCalls.map((entry: { line: number }) => entry.line),
    [7],
  );
});

test('R958: auditTestDeterminismFile detects non-literal setTimeout expressions and local wrapper helpers while permitting zero-delay yields', () => {
  const sample = [
    'const okZero = () => new Promise((r) => setTimeout(r, 0));',
    'const okImmediate = () => new Promise((r) => setImmediate(r));',
    'const okDefault = () => setTimeout(() => {}, undefined);',
    'const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));',
    'function sleepMs(ms: number) { return new Promise((r) => setTimeout(r, ms)); }',
    'const directDynamic = (n: number) => setTimeout(() => {}, n + 10);',
    'const run = async () => {',
    '  await wait(0);',
    '  await wait(25);',
    '  await wait(BASE_MS + 20);',
    '  await sleepMs(45);',
    '  await sleepMs(dynamicDelay);',
    '};',
  ].join('\n');

  const result = auditTestDeterminismFile('src/wrappers.test.ts', sample);
  assert.deepEqual(
    result.sleeps.map((entry: { line: number; ms: number; kind: string; dynamic?: boolean }) => [
      entry.line,
      entry.ms,
      entry.kind,
      Boolean(entry.dynamic),
    ]),
    [
      [6, 0, 'setTimeout', true],
      [9, 25, 'wait', false],
      [10, 0, 'wait', true],
      [11, 45, 'sleepMs', false],
      [12, 0, 'sleepMs', true],
    ],
  );
});

test('runTestDeterminismAudit enforces baseline ratchet for new sleeps, regressions, stale caps, and Math.random', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'fm27-det-audit-'));
  try {
    fs.mkdirSync(path.join(tmpRoot, 'src'), { recursive: true });
    fs.mkdirSync(path.join(tmpRoot, 'server'), { recursive: true });
    fs.mkdirSync(path.join(tmpRoot, 'scripts'), { recursive: true });

    const baselinePath = path.join(tmpRoot, 'scripts', 'test-determinism-baseline.json');

    // 1. Baseline-capped legacy file passes
    fs.writeFileSync(
      path.join(tmpRoot, 'src', 'legacy.test.ts'),
      'export const f = () => setTimeout(() => {}, 25);\n',
      'utf8',
    );
    fs.writeFileSync(
      path.join(tmpRoot, 'server', 'clean.test.ts'),
      'export const ok = () => setTimeout(() => {}, 0);\n',
      'utf8',
    );
    fs.writeFileSync(
      baselinePath,
      JSON.stringify({ description: 'test', files: { 'src/legacy.test.ts': 1 } }, null, 2),
      'utf8',
    );

    const cleanAudit = runTestDeterminismAudit({ repoRoot: tmpRoot, baselinePath });
    assert.equal(cleanAudit.violations.length, 0);
    assert.equal(cleanAudit.totalSleeps, 1);
    assert.equal(cleanAudit.totalMathRandom, 0);

    const manifest = buildTestDeterminismBaselineManifest(cleanAudit);
    assert.deepEqual(manifest.files, { 'src/legacy.test.ts': 1 });

    // 2. Adding a new sleep to an unbaselined file fails
    fs.writeFileSync(
      path.join(tmpRoot, 'server', 'clean.test.ts'),
      'export const bad = () => setTimeout(() => {}, 30);\n',
      'utf8',
    );
    const newSleepAudit = runTestDeterminismAudit({ repoRoot: tmpRoot, baselinePath });
    assert.equal(newSleepAudit.violations.length, 1);
    assert.match(newSleepAudit.violations[0], /server\/clean\.test\.ts/);

    // 3. Regressing a baselined file above cap fails; adding Math.random fails
    fs.writeFileSync(
      path.join(tmpRoot, 'src', 'legacy.test.ts'),
      'export const a = () => setTimeout(() => {}, 25);\nexport const b = () => delay(10);\n',
      'utf8',
    );
    fs.writeFileSync(
      path.join(tmpRoot, 'server', 'clean.test.ts'),
      'export const r = () => Math.random();\n',
      'utf8',
    );
    const regressionAudit = runTestDeterminismAudit({ repoRoot: tmpRoot, baselinePath });
    assert.equal(regressionAudit.violations.length, 2);
    assert.ok(
      regressionAudit.violations.some((v: string) => v.includes('increased from baseline 1 to 2')),
    );
    assert.ok(regressionAudit.violations.some((v: string) => v.includes('unseeded Math.random()')));

    // 4. Stale baseline entry fails when sleeps are removed
    fs.writeFileSync(
      path.join(tmpRoot, 'src', 'legacy.test.ts'),
      'export const ok = () => Promise.resolve();\n',
      'utf8',
    );
    fs.writeFileSync(
      path.join(tmpRoot, 'server', 'clean.test.ts'),
      'export const ok = () => Promise.resolve();\n',
      'utf8',
    );
    const staleAudit = runTestDeterminismAudit({ repoRoot: tmpRoot, baselinePath });
    assert.equal(staleAudit.violations.length, 1);
    assert.match(staleAudit.violations[0], /baseline cap 1 is stale \(now 0\)/);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('asyncSync helpers support createDeferred, flushMicrotasks, yieldToEventLoop, and waitForCondition', async () => {
  const gate = createDeferred<string>();
  assert.equal(gate.isSettled(), false);
  let resolvedValue = '';
  const consumer = gate.promise.then((value) => {
    resolvedValue = value;
  });
  gate.resolve('ready');
  assert.equal(gate.isSettled(), true);
  await flushMicrotasks(4);
  await consumer;
  assert.equal(resolvedValue, 'ready');

  let ready = false;
  queueMicrotask(() => {
    setImmediate(() => {
      ready = true;
    });
  });
  await waitForCondition(() => ready, { message: 'Expected ready flag to flip' });
  assert.equal(ready, true);

  await yieldToEventLoop();

  await assert.rejects(
    () =>
      waitForCondition(() => false, {
        timeoutMs: 1,
        coverageTimeoutMs: 1,
        message: 'Expected timeout diagnostic',
      }),
    /Expected timeout diagnostic/,
  );
});
