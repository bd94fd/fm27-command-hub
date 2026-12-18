import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

const REPO_ROOT = process.cwd();

function read(relativePath: string): string {
  return readFileSync(path.join(REPO_ROOT, relativePath), 'utf8');
}

test('Node.js 26 baseline matches across Dockerfile, .nvmrc, package.json, devcontainer, and all workflows', () => {
  const dockerfile = read('Dockerfile');
  const nodeStages = [...dockerfile.matchAll(/^FROM\s+node:(\d+)-/gm)].map((m) => m[1]);
  assert.ok(nodeStages.length >= 2, 'Dockerfile must declare builder and runtime node stages');
  for (const major of nodeStages) {
    assert.equal(major, '26', `Dockerfile node stage expected 26, got ${major}`);
  }

  const nvmrc = read('.nvmrc').trim();
  assert.equal(nvmrc, '26', '.nvmrc must pin Node.js 26');

  const packageJson = JSON.parse(read('package.json')) as { engines?: { node?: string } };
  assert.ok(packageJson.engines?.node, 'package.json must declare engines.node');
  assert.match(packageJson.engines.node, /26/, 'package.json engines.node must target Node.js 26');

  const devcontainer = JSON.parse(read('.devcontainer/devcontainer.json')) as { image?: string };
  assert.ok(devcontainer.image, '.devcontainer/devcontainer.json must declare image');
  assert.match(
    devcontainer.image,
    /javascript-node:1-26-bookworm/,
    '.devcontainer/devcontainer.json must use Node.js 26 bookworm image',
  );

  const workflowDir = path.join(REPO_ROOT, '.github', 'workflows');
  const workflowFiles = readdirSync(workflowDir)
    .filter((file) => file.endsWith('.yml') || file.endsWith('.yaml'))
    .sort();
  assert.equal(workflowFiles.length, 7, 'Expected all 7 GitHub Actions workflows');

  for (const file of workflowFiles) {
    const content = read(path.join('.github', 'workflows', file));
    if (!content.includes('actions/setup-node')) continue;
    const usesNvmrc = /node-version-file:\s*['"]?\.nvmrc['"]?/.test(content);
    const usesNode26 = /node-version:\s*['"]?26['"]?/.test(content);
    assert.ok(
      usesNvmrc || usesNode26,
      `.github/workflows/${file} must use node-version-file: '.nvmrc' or node-version: '26'`,
    );
    assert.doesNotMatch(
      content,
      /node-version:\s*['"]?22['"]?/,
      `.github/workflows/${file} must not pin stale Node.js 22`,
    );
  }
});

test('Python 3.14 baseline matches across Dockerfile, Pyodide worker, and all Python CI workflows', () => {
  const dockerfile = read('Dockerfile');
  assert.match(
    dockerfile,
    /--python\s+3\.14\b/,
    'Dockerfile must provision Python 3.14 for fmsave',
  );

  const worker = read('public/fm-save-worker.js');
  assert.match(
    worker,
    /PYODIDE_VERSION\s*=\s*'314\./,
    'public/fm-save-worker.js must use Pyodide 314.x (Python 3.14)',
  );

  const pythonWorkflows = ['ci.yml', 'smoke-e2e.yml', 'release.yml'];
  for (const file of pythonWorkflows) {
    const content = read(path.join('.github', 'workflows', file));
    const versions = [...content.matchAll(/python-version:\s*['"](\d+\.\d+)['"]/g)].map(
      (m) => m[1],
    );
    assert.ok(versions.length >= 1, `.github/workflows/${file} must pin python-version`);
    for (const version of versions) {
      assert.equal(
        version,
        '3.14',
        `.github/workflows/${file} must pin Python 3.14, found ${version}`,
      );
    }
  }

  const ci = read('.github/workflows/ci.yml');
  assert.match(
    ci,
    /FM27_REQUIRE_FMSAVE:\s*['"]?1['"]?/,
    '.github/workflows/ci.yml verify job must enforce FM27_REQUIRE_FMSAVE=1',
  );

  const releaseProcessDoc = read('docs/release-process.md');
  assert.match(
    releaseProcessDoc,
    /Python 3\.14\b/,
    'docs/release-process.md must reference Python 3.14',
  );
  assert.doesNotMatch(
    releaseProcessDoc,
    /Python 3\.13\b/,
    'docs/release-process.md must not reference stale Python 3.13',
  );
});

test('ci.yml supports workflow_dispatch, scopes concurrency cancellation to PRs, and restricts real-save-regression to main', () => {
  const ci = read('.github/workflows/ci.yml');
  assert.match(ci, /^\s+workflow_dispatch:\s*$/m, 'ci.yml must support workflow_dispatch');
  assert.match(
    ci,
    /^\s+cancel-in-progress:\s*\$\{\{\s*github\.event_name\s*==\s*'pull_request'\s*\}\}\s*$/m,
    'ci.yml must scope concurrency cancel-in-progress to pull_request events so main runs queue',
  );

  const [, roadmapJob = ''] = ci.split(/^  roadmap:\s*$/m);
  assert.ok(roadmapJob.length > 0, 'ci.yml must define the roadmap job');
  const roadmapIfMatch = roadmapJob.match(/^\s+if:\s*(.+)$/m);
  assert.ok(roadmapIfMatch, 'roadmap job must declare an if condition');
  assert.match(
    roadmapIfMatch[1],
    /github\.event_name\s*==\s*'pull_request'/,
    "roadmap job must remain restricted to github.event_name == 'pull_request'",
  );

  const [, realSaveJob = ''] = ci.split(/^  real-save-regression:\s*$/m);
  assert.ok(realSaveJob.length > 0, 'ci.yml must define the real-save-regression job');

  const ifLineMatch = realSaveJob.match(/^\s+if:\s*(.+)$/m);
  assert.ok(ifLineMatch, 'real-save-regression job must declare an if condition');
  const condition = ifLineMatch[1];

  assert.match(
    condition,
    /\(github\.event_name\s*==\s*'push'\s*\|\|\s*\(github\.event_name\s*==\s*'workflow_dispatch'\s*&&\s*github\.ref\s*==\s*'refs\/heads\/main'\)\)/,
    'real-save-regression must only run on push or workflow_dispatch targeting refs/heads/main so untrusted pull requests cannot run on the self-hosted runner',
  );
  assert.match(
    condition,
    /vars\.FM27_REAL_SAVE_DIR\s*!=\s*''/,
    'real-save-regression must require non-empty vars.FM27_REAL_SAVE_DIR',
  );
  assert.match(
    condition,
    /vars\.FM27_REAL_SAVE_RUNNER\s*!=\s*''/,
    'real-save-regression must require non-empty vars.FM27_REAL_SAVE_RUNNER',
  );
  assert.doesNotMatch(
    condition,
    /github\.event_name\s*==\s*'pull_request'/,
    'real-save-regression must not run on pull_request events',
  );
});

test('auto-merge workflow safely squash-merges verified non-draft same-repo PRs after CI succeeds and dispatches CI on main', () => {
  const ci = read('.github/workflows/ci.yml');
  assert.match(ci, /^name:\s*CI\s*$/m, 'ci.yml must keep exact workflow name CI');
  assert.match(
    ci,
    /types:\s*\[[^\]]*\bready_for_review\b[^\]]*\]/,
    'ci.yml pull_request trigger must include ready_for_review so draft PRs re-run CI when marked ready',
  );

  const workflow = read('.github/workflows/auto-merge.yml');

  assert.match(workflow, /workflow_run:/, 'auto-merge.yml must trigger on workflow_run');
  assert.match(workflow, /workflows:\s*\[CI\]/, 'auto-merge.yml must target the CI workflow');
  assert.match(workflow, /types:\s*\[completed\]/, 'auto-merge.yml must trigger on completed');
  assert.doesNotMatch(
    workflow,
    /actions\/checkout/,
    'auto-merge.yml must never check out untrusted PR code',
  );
  assert.match(workflow, /actions:\s*write/, 'auto-merge.yml must declare actions: write');
  assert.match(workflow, /contents:\s*write/, 'auto-merge.yml must declare contents: write');
  assert.match(
    workflow,
    /pull-requests:\s*write/,
    'auto-merge.yml must declare pull-requests: write',
  );
  assert.match(
    workflow,
    /github\.event\.workflow_run\.event\s*==\s*'pull_request'/,
    'auto-merge.yml must restrict to pull_request workflow runs',
  );
  assert.match(
    workflow,
    /github\.event\.workflow_run\.conclusion\s*==\s*'success'/,
    'auto-merge.yml must require a successful CI conclusion',
  );
  assert.match(
    workflow,
    /github\.event\.workflow_run\.head_repository\.full_name\s*==\s*github\.repository/,
    'auto-merge.yml must guard against fork pull requests',
  );
  assert.match(
    workflow,
    /^concurrency:\s*\n\s+group:\s*auto-merge-main\s*\n\s+cancel-in-progress:\s*false\s*$/m,
    'auto-merge.yml must serialize runs on main using concurrency group auto-merge-main with cancel-in-progress: false',
  );
  assert.match(
    workflow,
    /^\s+timeout-minutes:\s*5\s*$/m,
    'auto-merge.yml must keep timeout-minutes: 5',
  );
  assert.match(
    workflow,
    /GH_TOKEN:\s*\$\{\{\s*secrets\.GITHUB_TOKEN\s*\}\}/,
    'auto-merge.yml must pass GITHUB_TOKEN via GH_TOKEN env var',
  );
  assert.match(
    workflow,
    /REPO:\s*\$\{\{\s*github\.repository\s*\}\}/,
    'auto-merge.yml must pass repository via REPO env var',
  );
  assert.match(
    workflow,
    /HEAD_SHA:\s*\$\{\{\s*github\.event\.workflow_run\.head_sha\s*\}\}/,
    'auto-merge.yml must pass head_sha via HEAD_SHA env var',
  );

  const runBlockMatch = workflow.match(/run:\s*\|\n([\s\S]*)$/);
  assert.ok(runBlockMatch, 'auto-merge.yml must define a run script block');
  const runBlock = runBlockMatch[1];
  assert.doesNotMatch(
    runBlock,
    /\$\{\{/,
    'auto-merge.yml run script must not interpolate GitHub expressions directly',
  );
  assert.match(
    runBlock,
    /\(\.state\s*\|\s*ascii_upcase\)\s*==\s*"OPEN"/,
    'auto-merge.yml must verify PR state is OPEN',
  );
  assert.match(runBlock, /\.draft\s*==\s*false/, 'auto-merge.yml must verify PR is not a draft');
  assert.match(runBlock, /\.base\.ref\s*==\s*"main"/, 'auto-merge.yml must verify PR targets main');
  assert.match(
    runBlock,
    /\.head\.repo\.full_name\s*\/\/\s*""\)\s*==\s*\$repo/,
    'auto-merge.yml must verify PR head repository matches github.repository',
  );
  assert.match(
    runBlock,
    /\.head\.sha\s*==\s*\$head_sha/,
    'auto-merge.yml must verify PR head SHA matches HEAD_SHA',
  );
  assert.match(
    runBlock,
    /if\s*\[\s*-z\s*"\$PR_NUMBER"\s*\];\s*then[\s\S]*exit 0/,
    'auto-merge.yml must exit 0 cleanly when no matching open non-draft PR is found',
  );
  const viewCmd =
    'gh pr view "$PR_NUMBER" --repo "$REPO" --json mergeable,mergeStateStatus,headRefOid';
  const autoMergeCmd =
    'gh pr merge "$PR_NUMBER" --repo "$REPO" --auto --squash --match-head-commit "$HEAD_SHA"';
  const mergeCmd =
    'gh pr merge "$PR_NUMBER" --repo "$REPO" --squash --match-head-commit "$HEAD_SHA"';
  const dispatchCmd = 'gh workflow run ci.yml --repo "$REPO" --ref main';
  const viewIndex = runBlock.indexOf(viewCmd);
  const autoMergeIndex = runBlock.indexOf(autoMergeCmd);
  const mergeIndex = runBlock.indexOf(mergeCmd);
  const dispatchIndex = runBlock.indexOf(dispatchCmd);
  assert.ok(
    viewIndex !== -1,
    'auto-merge.yml must inspect mergeable, mergeStateStatus, and headRefOid via gh pr view',
  );
  assert.ok(
    autoMergeIndex !== -1,
    'auto-merge.yml must enqueue via gh pr merge --auto --squash when allow_auto_merge is enabled',
  );
  assert.ok(
    mergeIndex !== -1,
    'auto-merge.yml must keep direct squash-merge fallback with --match-head-commit',
  );
  assert.ok(
    viewIndex < autoMergeIndex && autoMergeIndex < mergeIndex,
    'auto-merge.yml must check mergeability before attempting --auto merge and direct fallback',
  );
  assert.ok(
    dispatchIndex !== -1,
    'auto-merge.yml must dispatch ci.yml on main after direct squash-merge fallback',
  );
  assert.ok(
    dispatchIndex > mergeIndex,
    'auto-merge.yml must dispatch ci.yml only after direct gh pr merge succeeds',
  );
  assert.doesNotMatch(
    runBlock,
    /gh pr update-branch/,
    'auto-merge.yml must not call unreachable gh pr update-branch with GITHUB_TOKEN',
  );
});

test('auto-merge workflow script handles mergeability polling, conflicts, Merge Queue enqueue, direct fallback, head changes, and blocked PRs', () => {
  const workflow = read('.github/workflows/auto-merge.yml');
  const runBlockMatch = workflow.match(/run:\s*\|\n([\s\S]*)$/);
  assert.ok(runBlockMatch, 'auto-merge.yml must define a run script block');
  const script = runBlockMatch[1]
    .split('\n')
    .map((line) => line.replace(/^ {10}/, ''))
    .join('\n');

  const HEAD_SHA = '1111111111111111111111111111111111111111';
  const REPO = 'bd94fd/fm27-command-hub';

  function runScenario(options: {
    views: Array<{ mergeable: string; mergeStateStatus: string; headRefOid: string }>;
    allowAutoMerge?: boolean;
    autoMergeExitCode?: number;
  }) {
    const tempRoot = mkdtempSync(path.join(tmpdir(), 'fm27-auto-merge-'));
    try {
      const binDir = path.join(tempRoot, 'bin');
      mkdirSync(binDir, { recursive: true });
      const logFile = path.join(tempRoot, 'gh.log');
      const summaryFile = path.join(tempRoot, 'step-summary.md');
      const counterFile = path.join(tempRoot, 'view-count');
      const viewsFile = path.join(tempRoot, 'views.json');
      writeFileSync(counterFile, '0');
      writeFileSync(viewsFile, JSON.stringify(options.views));
      writeFileSync(summaryFile, '');
      writeFileSync(logFile, '');

      const fakeGh = `#!/usr/bin/env bash
set -euo pipefail
printf '%s\\n' "$*" >> "${logFile}"
if [ "$1" = "api" ] && [ "\${2:-}" = "repos/${REPO}" ]; then
  echo "${options.allowAutoMerge ? 'true' : 'false'}"
  exit 0
fi
if [ "$1" = "api" ]; then
  cat <<'EOF'
[{"number":605,"state":"open","draft":false,"base":{"ref":"main"},"head":{"sha":"${HEAD_SHA}","repo":{"full_name":"${REPO}"}}}]
EOF
  exit 0
fi
if [ "$1" = "pr" ] && [ "$2" = "view" ]; then
  idx="$(cat "${counterFile}")"
  next=$((idx + 1))
  printf '%s' "$next" > "${counterFile}"
  jq -c --argjson i "$idx" '.[$i] // .[-1]' "${viewsFile}"
  exit 0
fi
if [ "$1" = "pr" ] && [ "$2" = "merge" ] && [[ " $* " == *" --auto "* ]]; then
  exit ${options.autoMergeExitCode ?? 0}
fi
exit 0
`;
      writeFileSync(path.join(binDir, 'gh'), fakeGh, { mode: 0o755 });
      writeFileSync(path.join(binDir, 'sleep'), '#!/usr/bin/env bash\nexit 0\n', { mode: 0o755 });

      const result = spawnSync('bash', ['-c', script], {
        env: {
          ...process.env,
          PATH: `${binDir}:${process.env.PATH ?? ''}`,
          REPO,
          HEAD_SHA,
          GITHUB_STEP_SUMMARY: summaryFile,
        },
        encoding: 'utf8',
      });

      const ghCalls = readFileSync(logFile, 'utf8')
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean);
      const summary = readFileSync(summaryFile, 'utf8');
      const viewCount = Number(readFileSync(counterFile, 'utf8'));

      return { result, ghCalls, summary, viewCount };
    } finally {
      rmSync(tempRoot, { recursive: true, force: true });
    }
  }

  // 1. Transient UNKNOWN -> MERGEABLE + CLEAN (allow_auto_merge=false) falls back to direct merge + CI dispatch
  const cleanAfterPoll = runScenario({
    allowAutoMerge: false,
    views: [
      { mergeable: 'UNKNOWN', mergeStateStatus: 'UNKNOWN', headRefOid: HEAD_SHA },
      { mergeable: 'MERGEABLE', mergeStateStatus: 'UNKNOWN', headRefOid: HEAD_SHA },
      { mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', headRefOid: HEAD_SHA },
    ],
  });
  assert.equal(cleanAfterPoll.result.status, 0, cleanAfterPoll.result.stderr);
  assert.equal(cleanAfterPoll.viewCount, 3);
  assert.ok(
    cleanAfterPoll.ghCalls.includes(
      `pr merge 605 --repo ${REPO} --squash --match-head-commit ${HEAD_SHA}`,
    ),
    'clean PR when allow_auto_merge is false must run direct gh pr merge',
  );
  assert.ok(
    cleanAfterPoll.ghCalls.includes(`workflow run ci.yml --repo ${REPO} --ref main`),
    'clean PR direct fallback must dispatch ci.yml on main',
  );

  // 2. CONFLICTING / DIRTY emits notice, writes step summary, exits 0 without merging
  const conflicting = runScenario({
    views: [{ mergeable: 'CONFLICTING', mergeStateStatus: 'DIRTY', headRefOid: HEAD_SHA }],
  });
  assert.equal(conflicting.result.status, 0, conflicting.result.stderr);
  assert.match(conflicting.result.stdout, /::notice::/);
  assert.match(conflicting.summary, /CONFLICTING/);
  assert.ok(
    !conflicting.ghCalls.some((call) => call.startsWith('pr merge')),
    'conflicting PR must not call gh pr merge',
  );

  // 3. allow_auto_merge=true enqueues CLEAN or BEHIND PR via --auto --squash and skips manual ci.yml dispatch
  const queuedBehind = runScenario({
    allowAutoMerge: true,
    views: [{ mergeable: 'MERGEABLE', mergeStateStatus: 'BEHIND', headRefOid: HEAD_SHA }],
  });
  assert.equal(queuedBehind.result.status, 0, queuedBehind.result.stderr);
  assert.ok(
    queuedBehind.ghCalls.includes(
      `pr merge 605 --repo ${REPO} --auto --squash --match-head-commit ${HEAD_SHA}`,
    ),
    'BEHIND PR with allow_auto_merge=true must enqueue via --auto --squash',
  );
  assert.ok(
    !queuedBehind.ghCalls.some((call) => call.startsWith('workflow run ci.yml')),
    'Merge Queue enqueue must skip manual ci.yml dispatch',
  );

  // 4. allow_auto_merge=true where --auto fails (e.g. clean PR before Merge Queue enabled) falls back to direct merge
  const autoFallbackToDirect = runScenario({
    allowAutoMerge: true,
    autoMergeExitCode: 1,
    views: [{ mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', headRefOid: HEAD_SHA }],
  });
  assert.equal(autoFallbackToDirect.result.status, 0, autoFallbackToDirect.result.stderr);
  assert.ok(
    autoFallbackToDirect.ghCalls.includes(
      `pr merge 605 --repo ${REPO} --squash --match-head-commit ${HEAD_SHA}`,
    ),
    'failed --auto on CLEAN PR must fall back to direct squash merge',
  );
  assert.ok(
    autoFallbackToDirect.ghCalls.includes(`workflow run ci.yml --repo ${REPO} --ref main`),
    'direct squash merge fallback must dispatch ci.yml on main',
  );

  // 4b. allow_auto_merge=false with BEHIND PR skips cleanly with notice and summary
  const behindNoAutoMerge = runScenario({
    allowAutoMerge: false,
    views: [{ mergeable: 'MERGEABLE', mergeStateStatus: 'BEHIND', headRefOid: HEAD_SHA }],
  });
  assert.equal(behindNoAutoMerge.result.status, 0, behindNoAutoMerge.result.stderr);
  assert.match(behindNoAutoMerge.result.stdout, /::notice::/);
  assert.match(behindNoAutoMerge.summary, /BEHIND/);
  assert.ok(
    !behindNoAutoMerge.ghCalls.some((call) => call.startsWith('pr merge')),
    'BEHIND PR without allow_auto_merge must not call gh pr merge',
  );

  // 5. Head commit replaced during polling exits 0 with notice without merging
  const headChanged = runScenario({
    views: [
      { mergeable: 'UNKNOWN', mergeStateStatus: 'UNKNOWN', headRefOid: HEAD_SHA },
      {
        mergeable: 'MERGEABLE',
        mergeStateStatus: 'CLEAN',
        headRefOid: '2222222222222222222222222222222222222222',
      },
    ],
  });
  assert.equal(headChanged.result.status, 0, headChanged.result.stderr);
  assert.match(headChanged.result.stdout, /::notice::/);
  assert.match(headChanged.summary, /head commit changed/);
  assert.ok(
    !headChanged.ghCalls.some((call) => call.startsWith('pr merge')),
    'PR whose head changed during polling must not call gh pr merge',
  );

  // 6. Persistent UNKNOWN exhausts 5 attempts, emits notice, writes summary, exits 0
  const stuckUnknown = runScenario({
    views: [{ mergeable: 'UNKNOWN', mergeStateStatus: 'UNKNOWN', headRefOid: HEAD_SHA }],
  });
  assert.equal(stuckUnknown.result.status, 0, stuckUnknown.result.stderr);
  assert.equal(stuckUnknown.viewCount, 5);
  assert.match(stuckUnknown.result.stdout, /::notice::/);
  assert.match(stuckUnknown.summary, /UNKNOWN/);
  assert.ok(
    !stuckUnknown.ghCalls.some((call) => call.startsWith('pr merge')),
    'PR remaining UNKNOWN must not call gh pr merge',
  );

  // 7. BLOCKED state emits notice, writes summary, exits 0 without merging
  const blocked = runScenario({
    views: [{ mergeable: 'MERGEABLE', mergeStateStatus: 'BLOCKED', headRefOid: HEAD_SHA }],
  });
  assert.equal(blocked.result.status, 0, blocked.result.stderr);
  assert.match(blocked.result.stdout, /::notice::/);
  assert.match(blocked.summary, /BLOCKED/);
  assert.ok(
    !blocked.ghCalls.some((call) => call.startsWith('pr merge')),
    'blocked PR must not call gh pr merge',
  );
});

test('vercel.json restricts automatic Git deployments to main only', () => {
  const vercelConfig = JSON.parse(read('vercel.json')) as {
    git?: {
      deploymentEnabled?: boolean | Record<string, boolean>;
    };
  };

  assert.deepEqual(
    vercelConfig.git?.deploymentEnabled,
    {
      '**': false,
      main: true,
    },
    'vercel.json must disable automatic Vercel deployments on non-main branches and keep main enabled',
  );
});

test('Dockerfile caches prod-deps separately and keeps frontend packages and vite out of production dependencies', () => {
  const dockerfile = read('Dockerfile');
  assert.match(
    dockerfile,
    /^FROM\s+node:26-slim\s+AS\s+prod-deps$/m,
    'Dockerfile must define a node:26-slim prod-deps stage',
  );
  assert.match(
    dockerfile,
    /^FROM\s+node:26-slim\s+AS\s+builder$/m,
    'Dockerfile must define a node:26-slim builder stage',
  );
  assert.match(
    dockerfile,
    /^FROM\s+node:26-slim\s+AS\s+runtime$/m,
    'Dockerfile must define a node:26-slim runtime stage',
  );
  assert.doesNotMatch(
    dockerfile,
    /^COPY\s+package\.json\s+package-lock\.json\s+\.\//m,
    'Dockerfile must key npm ci stages on package-lock.json rather than full package.json',
  );
  const lockfileCopies = dockerfile.match(/^COPY\s+package-lock\.json\s+\.\//gm) ?? [];
  assert.equal(
    lockfileCopies.length,
    2,
    'Dockerfile must copy only package-lock.json in both prod-deps and builder stages',
  );
  assert.match(
    dockerfile,
    /npm\s+ci\s+--omit=dev\s+--ignore-scripts\b/,
    'Dockerfile prod-deps stage must install production dependencies with npm ci --omit=dev --ignore-scripts',
  );
  assert.match(
    dockerfile,
    /npm\s+ci\s+--ignore-scripts\b/,
    'Dockerfile builder stage must install dependencies with npm ci --ignore-scripts',
  );
  assert.match(
    dockerfile,
    /npm\s+run\s+build:server\b/,
    'Dockerfile builder stage must run npm run build:server',
  );
  assert.doesNotMatch(
    dockerfile,
    /--legacy-peer-deps\b/,
    'Dockerfile must not pass --legacy-peer-deps',
  );
  assert.doesNotMatch(
    dockerfile,
    /npm\s+prune/,
    'Dockerfile must not run uncached npm prune after copying source files',
  );
  assert.match(
    dockerfile,
    /COPY\s+--from=prod-deps\s+--chown=node:node\s+\/app\/node_modules\s+\.\/node_modules/,
    'Dockerfile runtime stage must copy /app/node_modules from prod-deps',
  );
  assert.match(
    dockerfile,
    /COPY\s+--from=builder\s+--chown=node:node\s+\/app\/dist-server\/server\.mjs\s+\.\/dist-server\/server\.mjs/,
    'Dockerfile runtime stage must copy the bundled dist-server/server.mjs from builder',
  );
  assert.match(
    dockerfile,
    /^CMD\s+\["node",\s*"dist-server\/server\.mjs"\]$/m,
    'Dockerfile runtime stage must boot with node dist-server/server.mjs',
  );
  const runtimeStageMatch = dockerfile.match(/^FROM\s+node:26-slim\s+AS\s+runtime$([\s\S]*)$/m);
  assert.ok(runtimeStageMatch, 'Dockerfile must define a runtime stage');
  const runtimeStage = runtimeStageMatch[1];
  for (const forbiddenCopy of [
    '/app/src',
    '/app/server',
    '/app/server.ts',
    '/app/package-lock.json',
  ]) {
    assert.ok(
      !runtimeStage.includes(forbiddenCopy),
      `Dockerfile runtime stage must not copy ${forbiddenCopy}`,
    );
  }

  const packageJson = JSON.parse(read('package.json')) as {
    scripts?: Record<string, string>;
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };
  const deps = Object.keys(packageJson.dependencies ?? {}).sort();
  const devDeps = new Set(Object.keys(packageJson.devDependencies ?? {}));

  assert.deepEqual(deps, [
    '@google/genai',
    '@opentelemetry/api-logs',
    '@opentelemetry/exporter-logs-otlp-http',
    '@opentelemetry/resources',
    '@opentelemetry/sdk-logs',
    '@posthog/ai',
    '@sentry/node',
    'compression',
    'dotenv',
    'express',
    'helmet',
    'posthog-node',
  ]);

  const frontendAndBuildPackages = [
    '@fontsource-variable/jetbrains-mono',
    '@fontsource-variable/outfit',
    '@fontsource-variable/plus-jakarta-sans',
    '@sentry/react',
    '@tailwindcss/vite',
    '@vercel/speed-insights',
    '@vitejs/plugin-react',
    'esbuild',
    'lucide-react',
    'posthog-js',
    'react',
    'react-dom',
    'tsx',
    'virtua',
    'vite',
    'vite-plugin-pwa',
  ];
  for (const pkg of frontendAndBuildPackages) {
    assert.ok(devDeps.has(pkg), `package.json devDependencies must include ${pkg}`);
  }
  assert.match(
    packageJson.scripts?.['build:server'] ?? '',
    /esbuild\s+server\.ts\b.*--bundle.*--platform=node.*--format=esm.*--packages=external.*--outfile=dist-server\/server\.mjs/,
    'package.json must define build:server using esbuild to output dist-server/server.mjs',
  );
  assert.match(
    packageJson.scripts?.clean ?? '',
    /\bdist-server\b/,
    'package.json clean script must remove dist-server',
  );
  const dockerignore = read('.dockerignore');
  assert.match(dockerignore, /^dist-server$/m, '.dockerignore must exclude dist-server');

  const serverSrc = read('server.ts');
  assert.doesNotMatch(
    serverSrc,
    /^import\s+[^\n]*from\s+['"]vite['"]/m,
    'server.ts must not statically import vite at top level',
  );
  assert.match(
    serverSrc,
    /await\s+import\(['"]vite['"]\)/,
    'server.ts must dynamically import vite inside the non-production branch',
  );
});

test('Dockerfile declares public VITE_* telemetry build args before npm run build without leaking server secrets', () => {
  const dockerfile = read('Dockerfile');
  const builderStageMatch = dockerfile.match(
    /^FROM\s+node:26-slim\s+AS\s+builder$([\s\S]*?)^FROM\s+node:26-slim\s+AS\s+runtime$/m,
  );
  assert.ok(builderStageMatch, 'Dockerfile must contain a builder stage before runtime');
  const builderStage = builderStageMatch[1];
  const buildIndex = builderStage.indexOf('RUN npm run build');
  assert.ok(buildIndex > -1, 'Dockerfile builder stage must execute RUN npm run build');
  const beforeBuild = builderStage.slice(0, buildIndex);

  for (const argName of [
    'VITE_POSTHOG_KEY',
    'VITE_POSTHOG_HOST',
    'VITE_SENTRY_DSN',
    'VITE_SENTRY_RELEASE',
    'VITE_APP_VERSION',
    'RENDER_GIT_COMMIT',
  ]) {
    assert.match(
      beforeBuild,
      new RegExp(`^ARG\\s+${argName}\\b`, 'm'),
      `Dockerfile builder stage must declare ARG ${argName} before RUN npm run build`,
    );
  }
  assert.match(
    builderStage,
    /find dist -type f -name '\*\.map' -delete/,
    'Dockerfile builder stage must strip hidden .map files from dist/ before runtime packaging',
  );

  for (const secretName of ['GEMINI_API_KEY', 'HUB_ACCESS_TOKEN']) {
    assert.doesNotMatch(
      dockerfile,
      new RegExp(`^ARG\\s+${secretName}\\b`, 'm'),
      `Dockerfile must never declare private secret ${secretName} as a build ARG`,
    );
  }
});

test('render.yaml aligns PostHog hosts to EU and declares all required telemetry environment variables', () => {
  const renderYaml = read('render.yaml');
  assert.doesNotMatch(
    renderYaml,
    /https:\/\/us\.i\.posthog\.com/,
    'render.yaml must not point PostHog to the US host',
  );
  assert.match(
    renderYaml,
    /- key:\s*POSTHOG_HOST\s*\n\s*value:\s*https:\/\/eu\.i\.posthog\.com\b/,
    'render.yaml must set POSTHOG_HOST to https://eu.i.posthog.com',
  );
  assert.match(
    renderYaml,
    /- key:\s*VITE_POSTHOG_HOST\s*\n\s*value:\s*https:\/\/eu\.i\.posthog\.com\b/,
    'render.yaml must set VITE_POSTHOG_HOST to https://eu.i.posthog.com',
  );
  for (const unsyncedKey of [
    'POSTHOG_API_KEY',
    'VITE_POSTHOG_KEY',
    'VITE_SENTRY_DSN',
    'VITE_APP_VERSION',
    'SENTRY_DSN',
  ]) {
    assert.match(
      renderYaml,
      new RegExp(`- key:\\s*${unsyncedKey}\\s*\\n\\s*sync:\\s*false\\b`),
      `render.yaml must declare ${unsyncedKey} with sync: false`,
    );
  }
});

test('render.yaml declares buildFilter.ignoredPaths for non-runtime paths while keeping render.yaml synced', () => {
  const renderYaml = read('render.yaml');
  const buildFilterMatch = renderYaml.match(
    /^\s{4}buildFilter:\n\s{6}ignoredPaths:\n((?:\s{8}-\s+.+\n)+)/m,
  );
  assert.ok(
    buildFilterMatch,
    'render.yaml must define a buildFilter.ignoredPaths list under the web service',
  );

  const ignoredPaths = buildFilterMatch[1]
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => line.replace(/^-\s+/, '').replace(/^["']|["']$/g, ''));

  const expectedIgnoredPaths = [
    'docs/**',
    'scripts/**',
    'tests/**',
    'evals/**',
    '.github/**',
    '.agents/**',
    '.agent/**',
    '.devcontainer/**',
    '.githooks/**',
    'src/test/**',
    '**/*.test.ts',
    '**/*.test.tsx',
    '**/*.md',
    'vercel.json',
  ];

  for (const expectedPath of expectedIgnoredPaths) {
    assert.ok(
      ignoredPaths.includes(expectedPath),
      `render.yaml buildFilter.ignoredPaths must include ${expectedPath}`,
    );
  }

  assert.ok(
    !ignoredPaths.includes('render.yaml'),
    'render.yaml must stay out of buildFilter.ignoredPaths so future Blueprint updates still sync',
  );
});

test('check-peer-deps-contract passes on the repository and fails when --legacy-peer-deps is added to active files', () => {
  const scriptPath = path.join(REPO_ROOT, 'scripts', 'check-peer-deps-contract.mjs');

  const cleanResult = spawnSync(process.execPath, [scriptPath], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  });
  assert.equal(
    cleanResult.status,
    0,
    `check-peer-deps-contract should pass on the repo, got stderr:\n${cleanResult.stderr}`,
  );
  assert.match(cleanResult.stdout, /0 violations/);

  const tempRoot = mkdtempSync(path.join(tmpdir(), 'fm27-peer-deps-check-'));
  try {
    mkdirSync(path.join(tempRoot, '.github', 'workflows'), { recursive: true });
    mkdirSync(path.join(tempRoot, '.devcontainer'), { recursive: true });
    mkdirSync(path.join(tempRoot, '.agent', 'rules'), { recursive: true });
    mkdirSync(path.join(tempRoot, 'docs'), { recursive: true });

    // Excluded files that legitimately document or archive the flag must be ignored
    writeFileSync(
      path.join(tempRoot, '.agent', 'rules', 'core.md'),
      'Never pass `--legacy-peer-deps` unless `npm install` hits `ERESOLVE`.\n',
    );
    writeFileSync(
      path.join(tempRoot, 'docs', 'roadmap-2026-12-06.md'),
      'Historical note mentioning --legacy-peer-deps.\n',
    );

    const cases: Array<{ rel: string; content: string; expectedLine: number }> = [
      {
        rel: '.github/workflows/ci.yml',
        content: 'steps:\n  - name: Install\n    run: npm ci --legacy-peer-deps\n',
        expectedLine: 3,
      },
      {
        rel: 'Dockerfile',
        content: 'FROM node:26-slim\nRUN npm ci --legacy-peer-deps\n',
        expectedLine: 2,
      },
      {
        rel: '.devcontainer/devcontainer.json',
        content: '{\n  "postCreateCommand": "npm install --legacy-peer-deps"\n}\n',
        expectedLine: 2,
      },
      {
        rel: 'README.md',
        content: '# Setup\n\n```bash\nnpm install --legacy-peer-deps\n```\n',
        expectedLine: 4,
      },
    ];

    for (const testCase of cases) {
      const target = path.join(tempRoot, testCase.rel);
      writeFileSync(target, testCase.content);
      const res = spawnSync(process.execPath, [scriptPath], {
        cwd: tempRoot,
        encoding: 'utf8',
      });
      assert.notEqual(
        res.status,
        0,
        `check-peer-deps-contract should fail when ${testCase.rel} contains --legacy-peer-deps`,
      );
      assert.match(
        res.stderr,
        new RegExp(
          `${testCase.rel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}:${testCase.expectedLine}\\b`,
        ),
        `stderr should report exact file path and line number for ${testCase.rel}`,
      );
      rmSync(target);
    }

    const ignoredOnlyResult = spawnSync(process.execPath, [scriptPath], {
      cwd: tempRoot,
      encoding: 'utf8',
    });
    assert.equal(
      ignoredOnlyResult.status,
      0,
      'check-peer-deps-contract must ignore .agent/rules/core.md and historical roadmap archives',
    );
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
});
