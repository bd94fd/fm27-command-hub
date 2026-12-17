/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Minimal node:test reporter that serializes the `test:coverage` summary event
 * to JSON so `scripts/run-tests.mjs` can aggregate V8 coverage across isolated
 * test processes without sacrificing memory-isolation guarantees.
 */

export default async function* coverageDumpReporter(source) {
  for await (const event of source) {
    if (event.type === 'test:coverage' && event.data?.summary) {
      yield `${JSON.stringify(event.data.summary)}\n`;
    }
  }
}
