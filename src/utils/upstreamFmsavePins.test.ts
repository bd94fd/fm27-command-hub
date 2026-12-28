import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { compareVersions, readPins } from '../../scripts/check-fmsave-upstream.mjs';
import { compareSemver } from '../../scripts/lib/upstream-watch.mjs';
import {
  checkGithubRepo,
  checkNpmOutdated,
  computeUpstreamDrift,
  formatSummaryMarkdown,
} from '../../scripts/check-upstream.mjs';
import { readWatchlistRepos } from '../../scripts/lib/watchlist.mjs';

function read(relativePath: string): string {
  return readFileSync(new URL(relativePath, import.meta.url), 'utf8');
}

test('compareVersions re-exports compareSemver and orders dotted numeric versions identically', () => {
  assert.equal(compareVersions, compareSemver);
  assert.ok(compareVersions('0.24.0', '0.25.0') < 0);
  assert.ok(compareVersions('0.25.0', '0.24.0') > 0);
  assert.ok(compareVersions('0.9.0', '0.10.0') < 0);
  assert.equal(compareVersions('0.25.0', '0.25.0'), 0);
  assert.equal(compareVersions('0.25', '0.25.0'), 0);
  assert.equal(compareVersions('', '0.0.0'), 0);
  assert.ok(compareVersions('27.2.1', '27.10.0') < 0);
});

test('fmsave pins agree across all 7 active pin sites including requirements-fmsave.txt and workflows', async () => {
  const dockerfile = read('../../Dockerfile').match(/fmsave==(\d+\.\d+\.\d+)/)?.[1];
  const requirementsFmsave = read('../../requirements-fmsave.txt').match(
    /fmsave==(\d+\.\d+\.\d+)/,
  )?.[1];
  const workerSrc = read('../../public/fm-save-worker.js');
  const workerVersion = workerSrc.match(/FMSAVE_VERSION\s*=\s*'(\d+\.\d+\.\d+)'/)?.[1];
  const workerWheel = workerSrc.match(
    /FMSAVE_WHEEL_URL\s*=\s*[\s\S]*?fmsave-(\d+\.\d+\.\d+)-py3-none-any\.whl/,
  )?.[1];
  const ciRefs = [
    ...read('../../.github/workflows/ci.yml').matchAll(/-r\s+requirements-fmsave\.txt\b/g),
  ];
  const smokeE2eRefs = [
    ...read('../../.github/workflows/smoke-e2e.yml').matchAll(/-r\s+requirements-fmsave\.txt\b/g),
  ];
  const releaseRefs = [
    ...read('../../.github/workflows/release.yml').matchAll(/-r\s+requirements-fmsave\.txt\b/g),
  ];

  assert.ok(dockerfile, 'Dockerfile must pin fmsave');
  assert.equal(requirementsFmsave, dockerfile, 'requirements-fmsave.txt must match Dockerfile');
  assert.equal(workerVersion, dockerfile, 'FMSAVE_VERSION must match Dockerfile');
  assert.equal(workerWheel, dockerfile, 'FMSAVE_WHEEL_URL must match Dockerfile');
  assert.ok(
    ciRefs.length >= 2,
    'ci.yml must install from requirements-fmsave.txt in verify and real-save-regression',
  );
  assert.ok(smokeE2eRefs.length >= 1, 'smoke-e2e.yml must install from requirements-fmsave.txt');
  assert.ok(releaseRefs.length >= 1, 'release.yml must install from requirements-fmsave.txt');

  const audit = await readPins(process.cwd());
  assert.equal(audit.pinMismatch, false);
  assert.deepEqual(audit.missingSites, []);
  assert.deepEqual(audit.uniquePinned, [dockerfile]);
  assert.equal(audit.pins.length, 7);
});

test('readPins flags divergence when any single pin site drifts', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'fm27-pin-audit-'));
  const files = [
    'Dockerfile',
    'requirements-fmsave.txt',
    'public/fm-save-worker.js',
    '.github/workflows/ci.yml',
    '.github/workflows/smoke-e2e.yml',
    '.github/workflows/release.yml',
  ];
  try {
    for (const rel of files) {
      const dest = path.join(tmpDir, rel);
      await fs.mkdir(path.dirname(dest), { recursive: true });
      await fs.copyFile(path.join(process.cwd(), rel), dest);
    }

    const reqPath = path.join(tmpDir, 'requirements-fmsave.txt');
    const reqOriginal = await fs.readFile(reqPath, 'utf8');
    await fs.writeFile(reqPath, reqOriginal.replace(/fmsave==\d+\.\d+\.\d+/, 'fmsave==0.18.0'));

    const reqDrifted = await readPins(tmpDir);
    assert.equal(reqDrifted.pinMismatch, true);
    assert.equal(reqDrifted.uniquePinned.length, 2);
    await fs.writeFile(reqPath, reqOriginal);

    const smokePath = path.join(tmpDir, '.github/workflows/smoke-e2e.yml');
    const smokeOriginal = await fs.readFile(smokePath, 'utf8');
    await fs.writeFile(
      smokePath,
      smokeOriginal.replace(/-r requirements-fmsave\.txt/, 'fmsave==0.18.0'),
    );

    const smokeDrifted = await readPins(tmpDir);
    assert.equal(smokeDrifted.pinMismatch, true);
    assert.equal(smokeDrifted.uniquePinned.length, 2);
    await fs.writeFile(smokePath, smokeOriginal);

    const releasePath = path.join(tmpDir, '.github/workflows/release.yml');
    const releaseOriginal = await fs.readFile(releasePath, 'utf8');
    await fs.writeFile(
      releasePath,
      releaseOriginal.replace(/-r requirements-fmsave\.txt/, 'fmsave==0.18.0'),
    );

    const releaseDrifted = await readPins(tmpDir);
    assert.equal(releaseDrifted.pinMismatch, true);
    assert.equal(releaseDrifted.uniquePinned.length, 2);

    await fs.writeFile(
      releasePath,
      releaseOriginal.replace(/-r requirements-fmsave\.txt/, 'fmsave'),
    );
    const releaseMissing = await readPins(tmpDir);
    assert.equal(releaseMissing.pinMismatch, true);
    assert.ok(releaseMissing.missingSites.some((s) => s.includes('.github/workflows/release.yml')));
    await fs.writeFile(releasePath, releaseOriginal);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('upstream check script and weekly workflow are wired with watchlist parser and alerts', () => {
  const packageJson = JSON.parse(read('../../package.json')) as {
    scripts?: Record<string, string>;
  };
  assert.ok(packageJson.scripts?.['check:fmsave']?.includes('check-fmsave-upstream'));

  const ci = read('../../.github/workflows/ci.yml');
  assert.match(ci, /npm run check:fmsave/);
  assert.match(ci, /continue-on-error: true/);

  const weekly = read('../../.github/workflows/weekly-upstream-check.yml');
  const [topLevel, jobsSection = ''] = weekly.split(/^jobs:\s*$/m);
  const [upstreamCheckJob = '', reportDriftJob = ''] = jobsSection.split(/^  report-drift:\s*$/m);

  assert.match(topLevel, /permissions:\s*\n\s*contents:\s*read/);
  assert.doesNotMatch(
    topLevel,
    /issues:\s*write/,
    'top-level permissions must not grant issues: write',
  );
  assert.match(
    topLevel,
    /concurrency:\s*\n\s*group:\s*\$\{\{\s*github\.workflow\s*\}\}-\$\{\{\s*github\.ref\s*\}\}\s*\n\s*cancel-in-progress:\s*false/,
  );

  assert.match(upstreamCheckJob, /timeout-minutes:\s*15/);
  assert.doesNotMatch(
    upstreamCheckJob,
    /issues:\s*write/,
    'upstream-check job must not hold issues: write',
  );
  assert.match(
    upstreamCheckJob,
    /has_report:\s*\$\{\{\s*steps\.upstream\.outputs\.has_report\s*\}\}/,
  );
  assert.match(upstreamCheckJob, /uses:\s*actions\/upload-artifact@[0-9a-f]{40}\s+#\s+v7\b/);
  assert.match(upstreamCheckJob, /retention-days:\s*1/);
  assert.match(upstreamCheckJob, /upstream-report\.json/);
  assert.match(
    upstreamCheckJob,
    /\[\s*"\$UPSTREAM_EXIT_CODE"\s*!=\s*"0"\s*\]\s*&&\s*\[\s*"\$UPSTREAM_EXIT_CODE"\s*!=\s*"1"\s*\]/,
  );
  assert.match(upstreamCheckJob, /exit "\$\{UPSTREAM_EXIT_CODE:-1\}"/);

  assert.match(reportDriftJob, /needs:\s*upstream-check/);
  assert.match(
    reportDriftJob,
    /if:\s*\$\{\{[^}]*!cancelled\(\)[^}]*needs\.upstream-check\.outputs\.has_report == 'true'/,
  );
  assert.match(reportDriftJob, /timeout-minutes:\s*5/);
  assert.match(reportDriftJob, /permissions:\s*\n\s*issues:\s*write/);
  assert.match(reportDriftJob, /uses:\s*actions\/download-artifact@[0-9a-f]{40}\s+#\s+v8\b/);
  assert.match(reportDriftJob, /upstream-report\.json/);
  assert.doesNotMatch(
    weekly,
    /hashFiles\([^)]*\/tmp\/[^)]*\)/,
    'weekly-upstream-check.yml must not pass /tmp/ paths to hashFiles()',
  );
  assert.match(reportDriftJob, /fs\.existsSync\(reportPath\)/);
  assert.match(reportDriftJob, /github\.rest\.issues\.createComment/);
  assert.match(reportDriftJob, /state:\s*'closed'/);
  assert.match(reportDriftJob, /!pypiError/);
  assert.match(
    reportDriftJob,
    /const patchIssueTitle\s*=\s*'\[Upstream Watch\] FM27 patch drift detected'/,
  );
  assert.match(reportDriftJob, /const patchError\s*=\s*report\.fm27Patch\?\.error/);
  assert.match(
    reportDriftJob,
    /else if \(!patchError\)[\s\S]*existingPatchIssue[\s\S]*verifiedFm27Patch[\s\S]*runUrl[\s\S]*github\.rest\.issues\.createComment[\s\S]*state:\s*'closed'/,
  );
  assert.match(reportDriftJob, /Archived watched repositories/);
  assert.match(reportDriftJob, /Watched repository lookup errors/);
  assert.match(reportDriftJob, /PyPI lookup error/);

  const watchedRepos = readWatchlistRepos(process.cwd());
  assert.equal(watchedRepos.length, 13, 'Expected 12 FM27 ecosystem repos + pbakaus/impeccable');
  assert.ok(watchedRepos.includes('rhiever/fmsave'));
  assert.ok(watchedRepos.includes('pbakaus/impeccable'));
  assert.ok(watchedRepos.includes('iinatee/half-space'));
  assert.ok(watchedRepos.includes('tmdavid/dugout'));

  const checkUpstreamSrc = read('../../scripts/check-upstream.mjs');
  const radarSrc = read(
    '../../.agents/skills/fm27-improvement-radar/scripts/improvement-radar.mjs',
  );
  assert.doesNotMatch(checkUpstreamSrc, /const\s+WATCHED_GITHUB_REPOS\s*=/);
  assert.doesNotMatch(radarSrc, /const\s+WATCHED_GITHUB_REPOS\s*=/);
});

test('R301: checkNpmOutdated returns skipped result without invoking npm when node_modules is absent', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'fm27-no-node-modules-'));
  let spawned = false;
  try {
    const result = checkNpmOutdated(tmpDir, {
      spawnSyncImpl: (() => {
        spawned = true;
        throw new Error('spawnSync must not be called when node_modules is missing');
      }) as never,
    });
    assert.equal(spawned, false);
    assert.equal(result.count, 0);
    assert.deepEqual(result.packages, {});
    assert.equal(result.skipped, true);
    assert.match(result.reason ?? '', /node_modules/);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('R301: checkGithubRepo records archived flag and HTTP/network lookup errors', async () => {
  const archivedFetch = (async () =>
    new Response(
      JSON.stringify({
        pushed_at: '2026-10-12T08:00:00Z',
        stargazers_count: 42,
        archived: true,
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    )) as typeof fetch;

  const archivedRepo = await checkGithubRepo('example/archived-tool', {
    fetchImpl: archivedFetch,
    token: '',
  });
  assert.equal(archivedRepo.archived, true);
  assert.equal(archivedRepo.error, null);
  assert.equal(archivedRepo.stars, 42);
  assert.match(archivedRepo.status, /pushed 2026-10-12 \(archived\)/);

  const healthyFetch = (async () =>
    new Response(
      JSON.stringify({
        pushed_at: '2026-12-01T12:00:00Z',
        stargazers_count: 99,
        archived: false,
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    )) as typeof fetch;

  const healthyRepo = await checkGithubRepo('example/active-tool', {
    fetchImpl: healthyFetch,
    token: '',
  });
  assert.equal(healthyRepo.archived, false);
  assert.equal(healthyRepo.error, null);
  assert.equal(healthyRepo.status, 'pushed 2026-12-01');

  const httpFailFetch = (async () => new Response('Rate limited', { status: 403 })) as typeof fetch;
  const httpErrorRepo = await checkGithubRepo('example/rate-limited', {
    fetchImpl: httpFailFetch,
    token: '',
  });
  assert.equal(httpErrorRepo.archived, false);
  assert.equal(httpErrorRepo.error, 'HTTP 403');
  assert.equal(httpErrorRepo.status, 'HTTP 403');

  const networkFailFetch = (async () => {
    throw new Error('fetch failed: ENOTFOUND');
  }) as typeof fetch;
  const networkErrorRepo = await checkGithubRepo('example/offline-repo', {
    fetchImpl: networkFailFetch,
    token: '',
  });
  assert.equal(networkErrorRepo.archived, false);
  assert.match(networkErrorRepo.error ?? '', /ENOTFOUND/);
  assert.match(networkErrorRepo.status, /error:.*ENOTFOUND/);
});

test('R301: computeUpstreamDrift and formatSummaryMarkdown propagate pypiError, archived repos, and lookup errors', () => {
  const baseFmsave = {
    pins: [{ site: 'Dockerfile', version: '0.18.6' }],
    missingSites: [],
    uniquePinned: ['0.18.6'],
    pinMismatch: false,
    latest: '0.18.6',
    behind: false,
    pypiError: null as string | null,
  };
  const basePatch = {
    appId: 4530370,
    verifiedPatch: '27.2.1',
    latestPatch: '27.2.1',
    behind: false,
    announcements: [],
    forumUrls: [],
    error: null,
  };
  const clean = computeUpstreamDrift({
    fmsave: baseFmsave,
    watchedRepos: [{ slug: 'rhiever/fmsave', archived: false, error: null }],
    fm27Patch: basePatch,
  });
  assert.equal(clean.hasDrift, false);
  assert.equal(clean.hasPypiError, false);
  assert.equal(clean.hasWatchedRepoIssues, false);

  const fmsaveWithPypiError = {
    ...baseFmsave,
    latest: null,
    pypiError: 'PyPI returned HTTP 503',
  };

  const withPypiError = computeUpstreamDrift({
    fmsave: fmsaveWithPypiError,
    watchedRepos: [],
    fm27Patch: basePatch,
  });
  assert.equal(withPypiError.hasDrift, true);
  assert.equal(withPypiError.hasPypiError, true);

  const watchedRepos = [
    {
      slug: 'example/archived-tool',
      status: 'pushed 2026-10-12 (archived)',
      stars: 12,
      archived: true,
      error: null,
    },
    {
      slug: 'example/unreachable',
      status: 'HTTP 404',
      stars: null,
      archived: false,
      error: 'HTTP 404',
    },
  ];
  const withRepoIssues = computeUpstreamDrift({
    fmsave: fmsaveWithPypiError,
    watchedRepos,
    fm27Patch: basePatch,
  });
  assert.equal(withRepoIssues.hasDrift, true);
  assert.equal(withRepoIssues.hasWatchedRepoIssues, true);
  assert.equal(withRepoIssues.archivedWatchedRepos.length, 1);
  assert.equal(withRepoIssues.failedWatchedRepos.length, 1);

  const summary = formatSummaryMarkdown({
    hasFmsaveDrift: false,
    fmsave: fmsaveWithPypiError,
    watchedRepos,
    npmOutdated: { count: 0, packages: [], skipped: true, reason: 'node_modules not installed' },
    fm27Patch: basePatch,
  });
  assert.match(summary, /PyPI Lookup Error.*PyPI returned HTTP 503/);
  assert.match(summary, /Archived repositories.*`example\/archived-tool`/);
  assert.match(summary, /Lookup errors.*`example\/unreachable` \(HTTP 404\)/);
  assert.match(summary, /Skipped \(node_modules not installed\)/);
  assert.match(summary, /Internal Pin Status:\*\*\s*All 1 sites synced/);
});

test('R452: formatSummaryMarkdown reports dynamic pin-site count (All 6 sites synced) and preserves mismatch branch', () => {
  const sixPins = [
    { site: 'Dockerfile', version: '0.18.7' },
    { site: 'public/fm-save-worker.js', version: '0.18.7' },
    { site: '.github/workflows/ci.yml (verify)', version: '0.18.7' },
    { site: '.github/workflows/ci.yml (real-save-regression)', version: '0.18.7' },
    { site: '.github/workflows/smoke-e2e.yml', version: '0.18.7' },
    { site: '.github/workflows/release.yml', version: '0.18.7' },
  ];
  const basePatch = {
    appId: 4530370,
    verifiedPatch: '27.2.1',
    latestPatch: '27.2.1',
    behind: false,
    announcements: [],
    forumUrls: [],
    error: null,
  };

  const syncedSummary = formatSummaryMarkdown({
    hasFmsaveDrift: false,
    fmsave: {
      pins: sixPins,
      missingSites: [],
      uniquePinned: ['0.18.7'],
      pinMismatch: false,
      latest: '0.18.7',
      behind: false,
      pypiError: null,
    },
    watchedRepos: [],
    npmOutdated: { count: 0, packages: [] },
    fm27Patch: basePatch,
  });
  assert.match(syncedSummary, /Internal Pin Status:\*\*\s*All 6 sites synced/);
  assert.doesNotMatch(syncedSummary, /All 5 sites synced/);

  const mismatchedSummary = formatSummaryMarkdown({
    hasFmsaveDrift: true,
    fmsave: {
      pins: sixPins,
      missingSites: [],
      uniquePinned: ['0.18.6', '0.18.7'],
      pinMismatch: true,
      latest: '0.18.7',
      behind: false,
      pypiError: null,
    },
    watchedRepos: [],
    npmOutdated: { count: 0, packages: [] },
    fm27Patch: basePatch,
  });
  assert.match(mismatchedSummary, /Internal Pin Status:\*\*\s*MISMATCH \/ MISSING/);
});
