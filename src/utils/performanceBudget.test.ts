import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BUDGET_UTILIZATION_WARNING_THRESHOLD,
  PERFORMANCE_BUDGETS,
  evaluateBundleBudget,
  evaluatePerformanceBudgetDocSync,
  findHighUtilizationWarnings,
  findStaleChunkPatterns,
  findUnguardedStandaloneViewChunks,
  formatBudgetValue,
  isStandaloneViewChunkCandidate,
  parseFormattedBudgetNumber,
  parsePerformanceBudgetDocTable,
  syncPerformanceBudgetDocTable,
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

test('findHighUtilizationWarnings flags gates at or above 95% without flagging over-budget or healthy gates', () => {
  assert.equal(BUDGET_UTILIZATION_WARNING_THRESHOLD, 0.95);
  const warnings = findHighUtilizationWarnings([
    { label: 'healthy', value: 90 * 1024, limit: 100 * 1024 },
    { label: 'at-threshold', value: 95 * 1024, limit: 100 * 1024 },
    { label: 'near-limit-count', value: 29, limit: 30, unit: 'count' },
    { label: 'over-limit', value: 105 * 1024, limit: 100 * 1024 },
    { label: 'invalid-limit', value: 10, limit: 0 },
  ]);

  assert.equal(warnings.length, 2);
  assert.equal(warnings[0].label, 'at-threshold');
  assert.match(warnings[0].message, /95\.0% of budget/);
  assert.match(warnings[0].message, /5\.0% headroom remaining/);
  assert.equal(warnings[1].label, 'near-limit-count');
  assert.match(warnings[1].message, /29 \/ 30/);
});

test('findStaleChunkPatterns returns regexes that match zero emitted chunks', () => {
  const stale = findStaleChunkPatterns(
    [/^shared-lazy-mentoring-engine-/, /^shared-lazy-training-planner-/, /^shared-lazy-playbook-/],
    ['shared-lazy-mentoring-engine-abc.js', 'shared-lazy-playbook-def.js'],
  );

  assert.equal(stale.length, 1);
  assert.equal(stale[0].source, '^shared-lazy-training-planner-');
});

test('findUnguardedStandaloneViewChunks flags standalone PascalCase and lazy-* chunks missing from guards and allowlist', () => {
  assert.equal(isStandaloneViewChunkCandidate('NewFeatureView-Ab12.js'), true);
  assert.equal(isStandaloneViewChunkCandidate('lazy-new-panel-Cd34.js'), true);
  assert.equal(isStandaloneViewChunkCandidate('shared-lazy-ui-Ef56.js'), false);
  assert.equal(isStandaloneViewChunkCandidate('index-Gh78.css'), false);

  const unguarded = findUnguardedStandaloneViewChunks(
    [
      'CommandHubApp-111.js',
      'SquadMedicalFitnessView-222.js',
      'AppOverlays-333.js',
      'shared-lazy-leaf-helpers-444.js',
      'NewUnguardedView-555.js',
      'lazy-unguarded-panel-666.js',
    ],
    ['CommandHubApp-', 'SquadMedicalFitnessView-'],
    ['AppOverlays-'],
  );

  assert.deepEqual(unguarded, ['NewUnguardedView-555.js', 'lazy-unguarded-panel-666.js']);
});

test('parseFormattedBudgetNumber and formatBudgetValue handle MB, KiB, B, and count units', () => {
  assert.equal(formatBudgetValue(5_800_000, 'bytes'), '5.53 MB');
  assert.equal(formatBudgetValue(73_500, 'bytes'), '71.8 KiB');
  assert.equal(formatBudgetValue(20, 'count'), '20');

  assert.equal(parseFormattedBudgetNumber('5.53 MB', 'bytes'), Math.round(5.53 * 1024 * 1024));
  assert.equal(parseFormattedBudgetNumber('73.5 KiB', 'bytes'), Math.round(73.5 * 1024));
  assert.equal(parseFormattedBudgetNumber('512 B', 'bytes'), 512);
  assert.equal(parseFormattedBudgetNumber('20', 'count'), 20);
  assert.equal(parseFormattedBudgetNumber('invalid', 'bytes'), null);
  assert.equal(parseFormattedBudgetNumber('invalid', 'count'), null);
});

test('evaluatePerformanceBudgetDocSync and syncPerformanceBudgetDocTable keep docs/performance-budgets.md aligned', () => {
  const sampleMeasurement: BundleMeasurement = {
    totalDistBytes: 5_447_577,
    totalJsGzipBytes: 1_299_703,
    entryJsGzipBytes: 75_264,
    initialCssGzipBytes: 24_576,
    initialShellGzipBytes: 100_557,
    largestAsyncJsGzipBytes: 42_496,
    fontBytes: 146_739,
    precacheEntries: 20,
  };

  const staleDoc = [
    '| Measurement | Budget | Build on 28 Nov 2026 |',
    '| --- | ---: | ---: |',
    '| Total `dist/` size | 5.20 MB | 3.81 MB |',
    '| App JavaScript, all chunks, gzip | 1.24 MB | 853.8 KiB |',
    '| Initial JavaScript, gzip | 138.7 KiB | 72.2 KiB |',
    '| Initial CSS, gzip | 26.9 KiB | 24.3 KiB |',
    '| Initial shell transfer, gzip | 175.8 KiB | 97.2 KiB |',
    '| Largest lazy JavaScript chunk, gzip | 43.9 KiB | 40.1 KiB |',
    '| Font files | 244.1 KiB | 148.2 KiB |',
    '| Service-worker precache entries | 30 | 87 |',
  ].join('\n');

  const staleIssues = evaluatePerformanceBudgetDocSync(staleDoc, sampleMeasurement);
  assert.ok(staleIssues.some((issue) => issue.includes('Total `dist/` size')));
  assert.ok(staleIssues.some((issue) => issue.includes('App JavaScript, all chunks, gzip')));
  assert.ok(staleIssues.some((issue) => issue.includes('Service-worker precache entries')));

  const syncedDoc = syncPerformanceBudgetDocTable(
    staleDoc,
    sampleMeasurement,
    PERFORMANCE_BUDGETS.bundle,
    '31 Dec 2026',
  );
  assert.match(syncedDoc, /Verified build \(31 Dec 2026\)/);
  assert.deepEqual(evaluatePerformanceBudgetDocSync(syncedDoc, sampleMeasurement), []);

  const parsedRows = parsePerformanceBudgetDocTable(syncedDoc);
  assert.equal(parsedRows.get('Total `dist/` size')?.budgetText, '5.77 MB');
  assert.equal(parsedRows.get('Service-worker precache entries')?.measuredText, '20');

  // Missing row and unparseable measured baseline are reported clearly.
  const brokenDoc = [
    '| Measurement | Budget | Verified build |',
    '| --- | ---: | ---: |',
    '| Total `dist/` size | 5.77 MB | n/a |',
  ].join('\n');
  const brokenIssues = evaluatePerformanceBudgetDocSync(brokenDoc, sampleMeasurement);
  assert.ok(brokenIssues.some((issue) => issue.includes('could not be parsed')));
  assert.ok(brokenIssues.some((issue) => issue.includes('missing summary row')));
});
