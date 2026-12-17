/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Wrapper around `quiet-test-reporter.mjs` that suppresses per-process
 * `test:coverage` lines when `scripts/run-tests.mjs` aggregates coverage
 * across `sharedTests` and `isolatedTests`.
 */

import quietReporter from './quiet-test-reporter.mjs';

async function* withoutCoverage(source) {
  for await (const event of source) {
    if (event.type !== 'test:coverage') {
      yield event;
    }
  }
}

export default async function* quietUnitReporter(source) {
  yield* quietReporter(withoutCoverage(source));
}
