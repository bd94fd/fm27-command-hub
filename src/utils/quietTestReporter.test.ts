/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import quietReporter from '../../scripts/lib/quiet-test-reporter.mjs';

interface ReporterEvent {
  type: string;
  data?: Record<string, unknown>;
}

async function collectOutput(events: ReporterEvent[]): Promise<string> {
  async function* stream() {
    for (const event of events) yield event;
  }
  const chunks: string[] = [];
  for await (const chunk of quietReporter(stream())) {
    chunks.push(chunk);
  }
  return chunks.join('');
}

test('quietReporter prints concise pass summary and coverage totals without passing subtest spam', async () => {
  const output = await collectOutput([
    { type: 'test:pass', data: { name: 'subtest 1' } },
    { type: 'test:pass', data: { name: 'subtest 2' } },
    {
      type: 'test:coverage',
      data: {
        summary: {
          totals: {
            coveredLinePercent: 94.38,
            coveredBranchPercent: 81.24,
            coveredFunctionPercent: 91.33,
          },
        },
      },
    },
    {
      type: 'test:summary',
      data: {
        success: true,
        counts: { tests: 2, passed: 2, failed: 0, skipped: 0 },
        duration_ms: 1240,
      },
    },
  ]);

  assert.doesNotMatch(output, /subtest 1/);
  assert.match(output, /Coverage: 94\.38% lines \| 81\.24% branches \| 91\.33% functions/);
  assert.match(output, /PASS: 2 tests \(2 passed, 0 failed, 0 skipped\) in 1\.2s/);
});

test('quietReporter prints leaf test failures and top-level suite crashes while suppressing cascade suite wrappers', async () => {
  const output = await collectOutput([
    {
      type: 'test:fail',
      data: {
        file: 'src/utils/example.test.ts',
        line: 42,
        name: 'handles broken assertion',
        details: { type: 'test', error: new Error('expected 1 to equal 2') },
      },
    },
    {
      type: 'test:fail',
      data: {
        file: 'src/utils/example.test.ts',
        line: 10,
        name: 'example suite wrapper',
        details: { type: 'suite', error: { failureType: 'subtestsFailed' } },
      },
    },
    {
      type: 'test:fail',
      data: {
        file: 'src/utils/broken-import.test.ts',
        line: 1,
        name: 'broken-import.test.ts',
        details: {
          type: 'suite',
          error: { failureType: 'testCodeFailure', message: 'Cannot find module ./missing' },
        },
      },
    },
    {
      type: 'test:summary',
      data: {
        success: false,
        counts: { tests: 2, passed: 0, failed: 2, skipped: 0 },
        duration_ms: 500,
      },
    },
  ]);

  assert.match(output, /FAIL src\/utils\/example\.test\.ts:42 — handles broken assertion/);
  assert.match(output, /expected 1 to equal 2/);
  assert.doesNotMatch(output, /example suite wrapper/);
  assert.match(output, /FAIL src\/utils\/broken-import\.test\.ts:1 — broken-import\.test\.ts/);
  assert.match(output, /Cannot find module \.\/missing/);
  assert.match(output, /FAIL: 2 tests \(0 passed, 2 failed, 0 skipped\) in 0\.5s/);
});
