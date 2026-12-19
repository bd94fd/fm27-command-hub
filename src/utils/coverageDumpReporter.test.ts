/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Direct unit tests for `scripts/lib/coverage-dump-reporter.mjs` (R513).
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import coverageDumpReporter from '../../scripts/lib/coverage-dump-reporter.mjs';

async function* asAsyncIterable<T>(items: T[]): AsyncGenerator<T> {
  for (const item of items) {
    yield item;
  }
}

test('coverageDumpReporter serializes test:coverage summaries and ignores non-coverage events', async () => {
  const summary1 = {
    files: [{ path: '/repo/src/a.ts', lines: [{ line: 1, count: 1 }] }],
  };
  const summary2 = {
    files: [{ path: '/repo/src/b.ts', lines: [{ line: 2, count: 0 }] }],
  };

  const events = [
    { type: 'test:start', data: { name: 'suite' } },
    { type: 'test:pass', data: { name: 'case 1' } },
    { type: 'test:coverage', data: {} },
    { type: 'test:coverage', data: { summary: summary1 } },
    { type: 'test:diagnostic', data: { message: 'info' } },
    { type: 'test:coverage', data: { summary: summary2 } },
    { type: 'test:fail', data: { name: 'case 2' } },
  ];

  const emitted: string[] = [];
  for await (const chunk of coverageDumpReporter(asAsyncIterable(events))) {
    emitted.push(chunk);
  }

  assert.equal(emitted.length, 2);
  assert.equal(emitted[0], `${JSON.stringify(summary1)}\n`);
  assert.equal(emitted[1], `${JSON.stringify(summary2)}\n`);
  assert.deepEqual(JSON.parse(emitted[0]), summary1);
  assert.deepEqual(JSON.parse(emitted[1]), summary2);
});
