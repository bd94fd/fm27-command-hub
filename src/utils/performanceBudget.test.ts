import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PERFORMANCE_BUDGETS,
  evaluateBundleBudget,
  type BundleMeasurement,
} from './performanceBudget';

const atBudget: BundleMeasurement = {
  totalDistBytes: PERFORMANCE_BUDGETS.bundle.totalDistBytes,
  totalJsGzipBytes: PERFORMANCE_BUDGETS.bundle.totalJsGzipBytes,
  entryJsGzipBytes: PERFORMANCE_BUDGETS.bundle.entryJsGzipBytes,
  initialCssGzipBytes: PERFORMANCE_BUDGETS.bundle.initialCssGzipBytes,
  initialShellGzipBytes: PERFORMANCE_BUDGETS.bundle.initialShellGzipBytes,
  largestAsyncJsGzipBytes: PERFORMANCE_BUDGETS.bundle.largestAsyncJsGzipBytes,
  fontBytes: PERFORMANCE_BUDGETS.bundle.fontBytes,
  precacheEntries: PERFORMANCE_BUDGETS.bundle.precacheEntries,
};

test('the bundle passes at the agreed budget', () => {
  assert.deepEqual(evaluateBundleBudget(atBudget), []);
});

test('every measurement over budget is reported with its unit', () => {
  const over: BundleMeasurement = {
    totalDistBytes: atBudget.totalDistBytes + 1,
    totalJsGzipBytes: atBudget.totalJsGzipBytes + 1,
    entryJsGzipBytes: atBudget.entryJsGzipBytes + 1,
    initialCssGzipBytes: atBudget.initialCssGzipBytes + 1,
    initialShellGzipBytes: atBudget.initialShellGzipBytes + 1,
    largestAsyncJsGzipBytes: atBudget.largestAsyncJsGzipBytes + 1,
    fontBytes: atBudget.fontBytes + 1,
    precacheEntries: atBudget.precacheEntries + 1,
  };

  const violations = evaluateBundleBudget(over);

  assert.equal(violations.length, 8);
  assert.ok(violations.some((message) => message.includes('total dist size')));
  assert.ok(violations.some((message) => message.includes('app JavaScript (gzip)')));
  assert.ok(violations.some((message) => message.includes('initial shell transfer (gzip)')));
  assert.ok(
    violations.some((message) =>
      message.includes(
        `service-worker precache entries ${atBudget.precacheEntries + 1} exceeds budget ${atBudget.precacheEntries}`,
      ),
    ),
  );
});

test('the budgets leave room between the shell parts, total code and the 512 MB host', () => {
  const { bundle, serverDecode } = PERFORMANCE_BUDGETS;

  assert.ok(bundle.initialShellGzipBytes > bundle.entryJsGzipBytes);
  assert.ok(bundle.initialShellGzipBytes > bundle.initialCssGzipBytes);
  assert.ok(bundle.entryJsGzipBytes < bundle.totalJsGzipBytes);
  assert.ok(bundle.largestAsyncJsGzipBytes < bundle.totalJsGzipBytes);
  assert.ok(serverDecode.peakHeapUsedMb < serverDecode.peakRssMb);
  assert.ok(serverDecode.peakRssMb < 512);
});
