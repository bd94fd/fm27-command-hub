import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { COMPANION_STORE_REGISTRY } from '../src/services/companionStores';
import { VERIFIED_FM27_PATCH_BASELINE } from '../src/utils/fm27SaveCompatibility';
import {
  CORE_CAMPAIGN_STORAGE_KEYS,
  getCanonicalCampaignStorageKeys,
  runPersistenceResilienceProbe,
} from '../scripts/probe-persistence-resilience.mjs';
import {
  extractEcosystemWatchlistTableSlugs,
  runConfigBaselinesProbe,
} from '../scripts/probe-config-baselines.mjs';
import { runKbBuildSyncProbe } from '../scripts/probe-kb-build-sync.mjs';
import {
  DEFAULT_VIEWPORT,
  DESKTOP_TABS,
  HEADING_INVERSIONS_EXPR,
  SUB12_DOM_PROBE_EXPR,
  aggregateTabMeasurements,
  measureVisualHierarchy,
  parseArgs,
} from '../scripts/probe-visual-hierarchy.mjs';

const REPO_ROOT = process.cwd();

test('package.json exposes all 4 standardized metric probe scripts', () => {
  const pkg = JSON.parse(readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8')) as {
    scripts?: Record<string, string>;
  };
  const scripts = pkg.scripts ?? {};
  assert.equal(
    scripts['probe:persistence-resilience'],
    'node --import tsx scripts/probe-persistence-resilience.mjs',
  );
  assert.equal(scripts['probe:config-baselines'], 'node scripts/probe-config-baselines.mjs');
  assert.equal(scripts['probe:kb-build-sync'], 'node --import tsx scripts/probe-kb-build-sync.mjs');
  assert.equal(scripts['probe:visual-hierarchy'], 'node scripts/probe-visual-hierarchy.mjs');
});

test('probe:persistence-resilience imports dynamic companion store keys and emits valid JSON schema', async () => {
  const canonicalKeys = getCanonicalCampaignStorageKeys();
  assert.equal(
    canonicalKeys.length,
    CORE_CAMPAIGN_STORAGE_KEYS.length + COMPANION_STORE_REGISTRY.length,
    'Canonical keys must equal 3 core keys plus all COMPANION_STORE_REGISTRY entries',
  );
  for (const entry of COMPANION_STORE_REGISTRY) {
    assert.ok(
      canonicalKeys.includes(entry.storageKey),
      `Canonical keys must include companion store key ${entry.storageKey}`,
    );
  }

  const directReport = await runPersistenceResilienceProbe();
  assert.equal(directReport.metric, 'persistence-fault-resilience-rate');
  assert.equal(directReport.total, 8);
  assert.equal(directReport.passed, 8);
  assert.equal(directReport.passRatePct, 100);
  assert.equal(directReport.companionStoreCount, COMPANION_STORE_REGISTRY.length);
  assert.equal(directReport.canonicalStorageKeysCount, canonicalKeys.length);
  assert.equal(directReport.checks.length, 8);
  for (const check of directReport.checks) {
    assert.equal(typeof check.id, 'string');
    assert.equal(typeof check.name, 'string');
    assert.equal(check.passed, true, `Probe ${check.id} failed: ${check.detail}`);
    assert.equal(typeof check.detail, 'string');
  }

  const cli = spawnSync(
    process.execPath,
    ['--import', 'tsx', path.join(REPO_ROOT, 'scripts/probe-persistence-resilience.mjs')],
    { cwd: REPO_ROOT, encoding: 'utf8' },
  );
  assert.equal(cli.status, 0, `CLI exited ${cli.status}: ${cli.stderr}`);
  const parsed = JSON.parse(cli.stdout) as typeof directReport;
  assert.equal(parsed.passRatePct, 100);
  assert.equal(parsed.passed, 8);
  assert.equal(parsed.total, 8);
});

test('probe:config-baselines passes on repository and detects drift while exiting 0', () => {
  const directReport = runConfigBaselinesProbe(REPO_ROOT);
  assert.equal(directReport.metric, 'config-baseline-mismatches');
  assert.equal(directReport.totalMismatches, 0, JSON.stringify(directReport.checks));
  assert.equal(directReport.passed, true);
  assert.equal(directReport.checks.length, 4);
  assert.deepEqual(
    directReport.checks.map((c) => c.id),
    ['fmsave_pins', 'node_version_parity', 'python_version_parity', 'watchlist_repo_sync'],
  );

  const cli = spawnSync(
    process.execPath,
    [path.join(REPO_ROOT, 'scripts/probe-config-baselines.mjs')],
    { cwd: REPO_ROOT, encoding: 'utf8' },
  );
  assert.equal(cli.status, 0, `CLI exited ${cli.status}: ${cli.stderr}`);
  const parsed = JSON.parse(cli.stdout) as typeof directReport;
  assert.equal(parsed.totalMismatches, 0);
  assert.equal(parsed.checks.length, 4);

  // Drift detection check on an isolated temp fixture
  const tempRoot = mkdtempSync(path.join(tmpdir(), 'fm27-probe-config-'));
  try {
    mkdirSync(path.join(tempRoot, 'config'), { recursive: true });
    mkdirSync(path.join(tempRoot, 'public'), { recursive: true });
    mkdirSync(path.join(tempRoot, '.github', 'workflows'), { recursive: true });

    writeFileSync(
      path.join(tempRoot, 'config', 'fmsave-release.json'),
      JSON.stringify({ fmsaveVersion: '0.18.7' }),
    );
    writeFileSync(
      path.join(tempRoot, 'Dockerfile'),
      'FROM node:26-slim\nRUN uv venv --python 3.14 && uv pip install fmsave==0.18.7\n',
    );
    writeFileSync(path.join(tempRoot, '.nvmrc'), '26\n');
    writeFileSync(
      path.join(tempRoot, 'public', 'fm-save-worker.js'),
      "const FMSAVE_VERSION = '0.18.6';\nconst FMSAVE_WHEEL_URL = 'https://example.com/fmsave-0.18.6-py3-none-any.whl';\n",
    );
    writeFileSync(
      path.join(tempRoot, '.github', 'workflows', 'ci.yml'),
      "uses: actions/setup-node@v7\nwith:\n  node-version: '22'\npython-version: '3.13'\nrun: pip install fmsave==0.18.7\n",
    );
    writeFileSync(
      path.join(tempRoot, '.github', 'workflows', 'smoke-e2e.yml'),
      "python-version: '3.14'\nrun: pip install fmsave==0.18.7\n",
    );
    writeFileSync(
      path.join(tempRoot, '.github', 'workflows', 'release.yml'),
      "python-version: '3.14'\nrun: pip install fmsave==0.18.6\n",
    );
    writeFileSync(
      path.join(tempRoot, 'TOOLING-WATCHLIST.md'),
      '## FM27 ecosystem GitHub watchlist\n| Repository | Role |\n| --- | --- |\n| `rhiever/fmsave` | Decoder |\n',
    );

    const drifted = runConfigBaselinesProbe(tempRoot);
    assert.ok(
      drifted.totalMismatches >= 5,
      `Expected >=5 mismatches, got ${drifted.totalMismatches}`,
    );
    assert.equal(drifted.passed, false);
    const fmsaveCheck = drifted.checks.find((c) => c.id === 'fmsave_pins');
    assert.ok(fmsaveCheck, 'Expected fmsave_pins check in probe report');
    assert.ok(
      fmsaveCheck.details.some((detail) => detail.includes('.github/workflows/release.yml')),
      `Expected fmsave_pins details to report .github/workflows/release.yml, got: ${JSON.stringify(fmsaveCheck.details)}`,
    );
    assert.deepEqual(
      extractEcosystemWatchlistTableSlugs(
        readFileSync(path.join(tempRoot, 'TOOLING-WATCHLIST.md'), 'utf8'),
      ),
      ['rhiever/fmsave'],
    );
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('probe:kb-build-sync anchors on active verified build and detects build drift', () => {
  const directReport = runKbBuildSyncProbe({ rootDir: REPO_ROOT });
  assert.equal(directReport.metric, 'kb-build-sync-coverage-pct');
  assert.equal(directReport.activeBuild, VERIFIED_FM27_PATCH_BASELINE);
  assert.equal(directReport.total, 3);
  assert.equal(directReport.passed, 3);
  assert.equal(directReport.coveragePct, 100);
  assert.deepEqual(
    directReport.checks.map((c) => c.id),
    ['save_compatibility_matrix', 'knowledge_base', 'compatibility_matrix_doc'],
  );

  // Verify drift detection when evaluated against an unsynced future build
  const driftedReport = runKbBuildSyncProbe({
    rootDir: REPO_ROOT,
    activeBuild: '27.9.9',
  });
  assert.equal(driftedReport.activeBuild, '27.9.9');
  assert.equal(driftedReport.passed, 0);
  assert.equal(driftedReport.coveragePct, 0);

  const cli = spawnSync(
    process.execPath,
    ['--import', 'tsx', path.join(REPO_ROOT, 'scripts/probe-kb-build-sync.mjs')],
    { cwd: REPO_ROOT, encoding: 'utf8' },
  );
  assert.equal(cli.status, 0, `CLI exited ${cli.status}: ${cli.stderr}`);
  const parsed = JSON.parse(cli.stdout) as typeof directReport;
  assert.equal(parsed.activeBuild, VERIFIED_FM27_PATCH_BASELINE);
  assert.equal(parsed.coveragePct, 100);
});

test('probe:visual-hierarchy exports seeded desktop contract, aggregator, and CLI --help', () => {
  assert.deepEqual(DESKTOP_TABS, ['Hub', 'Squad', 'Tactics', 'Transfers', 'Matches', 'Staff']);
  assert.deepEqual(DEFAULT_VIEWPORT, { width: 1280, height: 800, deviceScaleFactor: 1 });
  assert.equal(typeof measureVisualHierarchy, 'function');
  assert.match(SUB12_DOM_PROBE_EXPR, /sub12pxTextSharePct/);
  assert.match(HEADING_INVERSIONS_EXPR, /visualHeadingInversions/);

  const parsedArgs = parseArgs([
    'node',
    'scripts/probe-visual-hierarchy.mjs',
    '--url=http://127.0.0.1:12000',
    '--cdp=http://127.0.0.1:9222',
  ]);
  assert.equal(parsedArgs.url, 'http://127.0.0.1:12000');
  assert.equal(parsedArgs.cdp, 'http://127.0.0.1:9222');
  assert.equal(parsedArgs.help, false);

  const aggregated = aggregateTabMeasurements([
    {
      tab: 'Hub',
      sub12Count: 2,
      totalTextElements: 20,
      axeHeadingViolations: 0,
      visualHeadingInversions: 0,
    },
    {
      tab: 'Tactics',
      sub12Count: 4,
      totalTextElements: 30,
      axeHeadingViolations: 1,
      visualHeadingInversions: 1,
    },
  ]);
  assert.equal(aggregated.seeded, true);
  assert.deepEqual(aggregated.viewport, { width: 1280, height: 800 });
  assert.equal(aggregated.sub12Count, 6);
  assert.equal(aggregated.totalTextElements, 50);
  assert.equal(aggregated.sub12pxTextSharePct, 12);
  assert.equal(aggregated.axeHeadingViolations, 1);
  assert.equal(aggregated.visualHeadingInversions, 1);
  assert.equal(aggregated.headingHierarchyViolations, 2);
  assert.equal(aggregated.tabs.length, 2);

  const helpCli = spawnSync(
    process.execPath,
    [path.join(REPO_ROOT, 'scripts/probe-visual-hierarchy.mjs'), '--help'],
    { cwd: REPO_ROOT, encoding: 'utf8' },
  );
  assert.equal(helpCli.status, 0, `CLI --help exited ${helpCli.status}: ${helpCli.stderr}`);
  assert.match(helpCli.stdout, /probe-visual-hierarchy\.mjs/);
});

test('R513: probe:visual-hierarchy parseArgs handles flags/errors and aggregateTabMeasurements handles empty and zero-element inputs', () => {
  const helpLong = parseArgs(['node', 'script.mjs', '--help']);
  assert.equal(helpLong.help, true);
  assert.equal(helpLong.url, null);

  const helpShort = parseArgs(['node', 'script.mjs', '-h']);
  assert.equal(helpShort.help, true);

  assert.throws(
    () => parseArgs(['node', 'script.mjs', '--unknown-flag']),
    /Unknown argument: --unknown-flag/,
  );
  assert.throws(() => parseArgs(['node', 'script.mjs', '--url']), /Unknown argument: --url/);
  assert.throws(() => parseArgs(['node', 'script.mjs', '--cdp=']), /Unknown argument: --cdp=/);

  const emptyAgg = aggregateTabMeasurements([]);
  assert.equal(emptyAgg.totalTextElements, 0);
  assert.equal(emptyAgg.sub12Count, 0);
  assert.equal(emptyAgg.sub12pxTextSharePct, 0);
  assert.equal(emptyAgg.headingHierarchyViolations, 0);
  assert.deepEqual(emptyAgg.tabs, []);

  const zeroElemAgg = aggregateTabMeasurements([
    {
      tab: 'Hub',
      sub12Count: 0,
      totalTextElements: 0,
      axeHeadingViolations: 0,
      visualHeadingInversions: 0,
    },
  ]);
  assert.equal(zeroElemAgg.sub12pxTextSharePct, 0);
  assert.equal(zeroElemAgg.tabs[0]?.sub12pxTextSharePct, 0);
  assert.deepEqual(zeroElemAgg.tabs[0]?.axeViolations, []);
  assert.deepEqual(zeroElemAgg.tabs[0]?.visualInversions, []);
  assert.deepEqual(zeroElemAgg.tabs[0]?.sub12Samples, []);
});

test('R513: probe:config-baselines handles missing files, malformed manifest/tables, and workflow edge cases', () => {
  // 1) Empty directory: missing Dockerfile, worker, workflows, and TOOLING-WATCHLIST.md
  const emptyRoot = mkdtempSync(path.join(tmpdir(), 'fm27-probe-empty-'));
  try {
    const emptyReport = runConfigBaselinesProbe(emptyRoot);
    assert.equal(emptyReport.passed, false);
    assert.ok(emptyReport.totalMismatches >= 4);
    const byId = new Map(emptyReport.checks.map((c) => [c.id, c]));
    assert.match(
      byId.get('fmsave_pins')?.details.join('\n') ?? '',
      /Unable to determine baseline fmsave version/,
    );
    assert.match(
      byId.get('node_version_parity')?.details.join('\n') ?? '',
      /missing FROM node:<major> stage/,
    );
    assert.match(
      byId.get('python_version_parity')?.details.join('\n') ?? '',
      /missing --python <major\.minor> pin/,
    );
    assert.match(
      byId.get('watchlist_repo_sync')?.details.join('\n') ?? '',
      /no ecosystem watchlist repo slugs found/,
    );
  } finally {
    rmSync(emptyRoot, { recursive: true, force: true });
  }

  // 2) Malformed fmsave-release.json falls back to Dockerfile pin, missing worker constants,
  //    inconsistent Dockerfile node stages, .nvmrc mismatch, and missing workflow files
  const edgeRoot = mkdtempSync(path.join(tmpdir(), 'fm27-probe-edge-'));
  try {
    mkdirSync(path.join(edgeRoot, 'config'), { recursive: true });
    mkdirSync(path.join(edgeRoot, 'public'), { recursive: true });
    mkdirSync(path.join(edgeRoot, '.github', 'workflows'), { recursive: true });

    writeFileSync(path.join(edgeRoot, 'config', 'fmsave-release.json'), '{not-valid-json');
    writeFileSync(
      path.join(edgeRoot, 'Dockerfile'),
      'FROM node:26-slim AS build\nFROM node:24-slim AS runtime\nRUN uv venv --python 3.14 && uv pip install fmsave==0.18.7\n',
    );
    writeFileSync(path.join(edgeRoot, '.nvmrc'), '22\n');
    writeFileSync(path.join(edgeRoot, 'public', 'fm-save-worker.js'), '// empty worker\n');
    writeFileSync(path.join(edgeRoot, 'requirements-fmsave.txt'), 'fmsave==0.18.5\n');
    writeFileSync(
      path.join(edgeRoot, '.github', 'workflows', 'ci.yml'),
      "uses: actions/setup-node@v7\nwith:\n  node-version-file: '.nvmrc'\nrun: echo no pin\n",
    );
    writeFileSync(
      path.join(edgeRoot, '.github', 'workflows', 'extra.yml'),
      'uses: actions/setup-node@v7\n',
    );

    const edgeReport = runConfigBaselinesProbe(edgeRoot);
    assert.equal(edgeReport.passed, false);
    const byId = new Map(edgeReport.checks.map((c) => [c.id, c]));
    const fmsaveMsg = byId.get('fmsave_pins')?.details.join('\n') ?? '';
    assert.match(fmsaveMsg, /missing FMSAVE_VERSION/);
    assert.match(fmsaveMsg, /missing FMSAVE_WHEEL_URL/);
    assert.match(fmsaveMsg, /requirements-fmsave\.txt: fmsave==0\.18\.5 !== 0\.18\.7/);
    assert.match(fmsaveMsg, /ci\.yml: missing fmsave==<version> pin/);
    assert.match(fmsaveMsg, /smoke-e2e\.yml: file missing/);

    const nodeMsg = byId.get('node_version_parity')?.details.join('\n') ?? '';
    assert.match(nodeMsg, /inconsistent node stage major 24 !== 26/);
    assert.match(nodeMsg, /\.nvmrc major \(22\) !== Dockerfile 26/);
    assert.match(nodeMsg, /extra\.yml: actions\/setup-node has no node-version or \.nvmrc/);
  } finally {
    rmSync(edgeRoot, { recursive: true, force: true });
  }

  // 3) extractEcosystemWatchlistTableSlugs handles malformed tables, duplicates, URLs, and section end
  assert.deepEqual(extractEcosystemWatchlistTableSlugs(''), []);
  const tableMd = [
    '## Unrelated section',
    '| `ignored/repo` | Should not match |',
    '## FM27 ecosystem GitHub watchlist',
    '| Repository | Link |',
    '| --- | --- |',
    '| `owner/Alpha` | primary |',
    '| `OWNER/alpha` | duplicate case-insensitive |',
    '| no slug here | https://github.com/org/Beta.git |',
    '| malformed row without slug | nothing |',
    '## Next section',
    '| `after/section` | ignored |',
  ].join('\n');
  assert.deepEqual(extractEcosystemWatchlistTableSlugs(tableMd), ['owner/Alpha', 'org/Beta']);
});
