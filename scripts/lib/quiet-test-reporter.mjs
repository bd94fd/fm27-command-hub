/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Concise failure-only reporter for `node --test`.
 * Suppresses verbose passing TAP lines and large per-file coverage tables while
 * always printing full failure details and the overall test + coverage summary.
 */

function formatFailureError(err) {
  if (!err) return '';
  if (typeof err === 'string') return err;
  const root = err.cause ?? err;
  if (root && typeof root === 'object') {
    if (root.stack) return String(root.stack);
    if (root.message) return String(root.message);
  }
  if (err.stack) return String(err.stack);
  if (err.message) return String(err.message);
  return String(err);
}

export default async function* quietReporter(source) {
  let printedFailures = 0;

  for await (const event of source) {
    if (event.type === 'test:fail') {
      const details = event.data?.details ?? {};
      const err = details.error;
      const isCascadeSuiteFailure =
        details.type === 'suite' && (!err || err.failureType === 'subtestsFailed');
      if (isCascadeSuiteFailure) {
        continue;
      }
      printedFailures += 1;
      const file = event.data?.file || '<test>';
      const line = event.data?.line ?? 0;
      const name = event.data?.name || 'unnamed test';
      const detail = formatFailureError(err);
      yield `FAIL ${file}:${line} — ${name}\n${detail ? `${detail}\n` : ''}`;
    } else if (event.type === 'test:coverage') {
      const totals = event.data?.summary?.totals;
      if (totals) {
        const lines = Number(totals.coveredLinePercent ?? 0).toFixed(2);
        const branches = Number(totals.coveredBranchPercent ?? 0).toFixed(2);
        const funcs = Number(totals.coveredFunctionPercent ?? 0).toFixed(2);
        yield `Coverage: ${lines}% lines | ${branches}% branches | ${funcs}% functions\n`;
      }
    } else if (event.type === 'test:summary' && !event.data?.file) {
      const counts = event.data?.counts ?? {};
      const durationSec = (Number(event.data?.duration_ms ?? 0) / 1000).toFixed(1);
      const label = event.data?.success ? 'PASS' : 'FAIL';
      yield `${label}: ${counts.tests ?? 0} tests (${counts.passed ?? 0} passed, ${
        counts.failed ?? 0
      } failed, ${counts.skipped ?? 0} skipped) in ${durationSec}s${
        printedFailures > 0 && event.data?.success ? '' : ''
      }\n`;
    }
  }
}
