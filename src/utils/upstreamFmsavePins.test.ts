import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readPins } from '../../scripts/check-fmsave-upstream.mjs';
import { readWatchlistRepos } from '../../scripts/lib/watchlist.mjs';

function read(relativePath: string): string {
  return readFileSync(new URL(relativePath, import.meta.url), 'utf8');
}

test('fmsave pins agree across all 6 active pin sites including release workflow', async () => {
  const dockerfile = read('../../Dockerfile').match(/fmsave==(\d+\.\d+\.\d+)/)?.[1];
  const workerSrc = read('../../public/fm-save-worker.js');
  const workerVersion = workerSrc.match(/FMSAVE_VERSION\s*=\s*'(\d+\.\d+\.\d+)'/)?.[1];
  const workerWheel = workerSrc.match(
    /FMSAVE_WHEEL_URL\s*=\s*[\s\S]*?fmsave-(\d+\.\d+\.\d+)-py3-none-any\.whl/,
  )?.[1];
  const ciPins = [
    ...read('../../.github/workflows/ci.yml').matchAll(/fmsave==(\d+\.\d+\.\d+)/g),
  ].map((m) => m[1]);
  const smokeE2e = read('../../.github/workflows/smoke-e2e.yml').match(
    /fmsave==(\d+\.\d+\.\d+)/,
  )?.[1];
  const release = read('../../.github/workflows/release.yml').match(/fmsave==(\d+\.\d+\.\d+)/)?.[1];

  assert.ok(dockerfile, 'Dockerfile must pin fmsave');
  assert.equal(workerVersion, dockerfile, 'FMSAVE_VERSION must match Dockerfile');
  assert.equal(workerWheel, dockerfile, 'FMSAVE_WHEEL_URL must match Dockerfile');
  assert.ok(ciPins.length >= 2, 'ci.yml must pin fmsave in verify and real-save-regression');
  for (const ciPin of ciPins) {
    assert.equal(ciPin, dockerfile, 'ci.yml fmsave pins must match Dockerfile');
  }
  assert.equal(smokeE2e, dockerfile, 'smoke-e2e.yml fmsave pin must match Dockerfile');
  assert.equal(release, dockerfile, 'release.yml fmsave pin must match Dockerfile');

  const audit = await readPins(process.cwd());
  assert.equal(audit.pinMismatch, false);
  assert.deepEqual(audit.missingSites, []);
  assert.deepEqual(audit.uniquePinned, [dockerfile]);
  assert.equal(audit.pins.length, 6);
});

test('readPins flags divergence when any single pin site drifts', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'fm27-pin-audit-'));
  const files = [
    'Dockerfile',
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

    const smokePath = path.join(tmpDir, '.github/workflows/smoke-e2e.yml');
    const smokeOriginal = await fs.readFile(smokePath, 'utf8');
    await fs.writeFile(smokePath, smokeOriginal.replace(/fmsave==\d+\.\d+\.\d+/, 'fmsave==0.18.0'));

    const smokeDrifted = await readPins(tmpDir);
    assert.equal(smokeDrifted.pinMismatch, true);
    assert.equal(smokeDrifted.uniquePinned.length, 2);
    await fs.writeFile(smokePath, smokeOriginal);

    const releasePath = path.join(tmpDir, '.github/workflows/release.yml');
    const releaseOriginal = await fs.readFile(releasePath, 'utf8');
    await fs.writeFile(
      releasePath,
      releaseOriginal.replace(/fmsave==\d+\.\d+\.\d+/, 'fmsave==0.18.0'),
    );

    const releaseDrifted = await readPins(tmpDir);
    assert.equal(releaseDrifted.pinMismatch, true);
    assert.equal(releaseDrifted.uniquePinned.length, 2);

    await fs.writeFile(releasePath, releaseOriginal.replace(/fmsave==\d+\.\d+\.\d+/, 'fmsave'));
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
  assert.match(upstreamCheckJob, /uses:\s*actions\/upload-artifact@v7/);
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
  assert.match(reportDriftJob, /uses:\s*actions\/download-artifact@v7/);
  assert.match(reportDriftJob, /upstream-report\.json/);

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
