import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { load as loadYaml } from 'js-yaml';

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
  assert.equal(workflowFiles.length, 9, 'Expected all 9 GitHub Actions workflows');

  for (const file of workflowFiles) {
    const content = read(path.join('.github', 'workflows', file));
    assert.doesNotMatch(
      content,
      /^\s*cache:\s*['"]?npm['"]?\s*$/m,
      `.github/workflows/${file} must not enable actions/setup-node cache: 'npm'`,
    );
    if (!/(?<![./])actions\/setup-node(?:@|\s|$)/.test(content)) continue;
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

  const setupNodeDepsAction = read('.github/actions/setup-node-deps/action.yml');
  assert.match(
    setupNodeDepsAction,
    /actions\/setup-node@[0-9a-f]{40}\s+#\s+v\d+(?:\.\d+)*/,
    '.github/actions/setup-node-deps/action.yml must invoke SHA-pinned actions/setup-node',
  );
  assert.match(
    setupNodeDepsAction,
    /node-version-file:\s*['"]?\.nvmrc['"]?/,
    '.github/actions/setup-node-deps/action.yml must use node-version-file: .nvmrc',
  );
  assert.doesNotMatch(
    setupNodeDepsAction,
    /^\s*cache:\s*['"]?npm['"]?\s*$/m,
    '.github/actions/setup-node-deps/action.yml must omit cache: npm',
  );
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

test('ci.yml supports workflow_dispatch, excludes edited PR triggers, scopes concurrency cancellation to PRs, and restricts real-save-regression to main; roadmap-check.yml owns the roadmap job', () => {
  const ci = read('.github/workflows/ci.yml');
  const parsedCi = loadYaml(ci) as {
    on?: { pull_request?: { branches?: string[]; types?: string[] } };
    jobs?: Record<string, unknown>;
  };
  assert.match(ci, /^\s+workflow_dispatch:\s*$/m, 'ci.yml must support workflow_dispatch');
  assert.match(
    ci,
    /^\s+cancel-in-progress:\s*\$\{\{\s*github\.event_name\s*==\s*'pull_request'\s*\}\}\s*$/m,
    'ci.yml must scope concurrency cancel-in-progress to pull_request events so main runs queue',
  );
  const ciPrTypes = parsedCi.on?.pull_request?.types ?? [];
  assert.ok(
    !ciPrTypes.includes('edited'),
    'ci.yml pull_request.types must exclude edited so PR title/body edits do not cancel active CI runs',
  );
  assert.deepEqual(
    ciPrTypes,
    ['opened', 'synchronize', 'reopened', 'ready_for_review'],
    'ci.yml pull_request.types must remain [opened, synchronize, reopened, ready_for_review]',
  );
  assert.ok(
    !('roadmap' in (parsedCi.jobs ?? {})),
    'ci.yml must not define a duplicate roadmap job after extraction to roadmap-check.yml',
  );

  const roadmapWorkflow = read('.github/workflows/roadmap-check.yml');
  const parsedRoadmap = loadYaml(roadmapWorkflow) as {
    name?: string;
    on?: {
      pull_request?: { branches?: string[]; types?: string[] };
      merge_group?: unknown;
    };
    permissions?: Record<string, string>;
    concurrency?: { group?: string; 'cancel-in-progress'?: string };
    jobs?: Record<string, unknown>;
  };
  assert.equal(
    parsedRoadmap.name,
    'Roadmap Check',
    'roadmap-check.yml must keep exact workflow name Roadmap Check',
  );
  assert.deepEqual(
    parsedRoadmap.permissions,
    { contents: 'read' },
    'roadmap-check.yml must request only read-only contents: read permission',
  );
  assert.doesNotMatch(
    roadmapWorkflow,
    /actions\/checkout/,
    'roadmap-check.yml must not check out repository code',
  );
  assert.deepEqual(
    parsedRoadmap.on?.pull_request?.branches,
    ['main'],
    'roadmap-check.yml must target pull_request on main',
  );
  assert.deepEqual(
    parsedRoadmap.on?.pull_request?.types,
    ['opened', 'edited', 'synchronize', 'reopened', 'ready_for_review'],
    'roadmap-check.yml must run on opened, edited, synchronize, reopened, and ready_for_review',
  );
  assert.ok(
    parsedRoadmap.on && 'merge_group' in parsedRoadmap.on,
    'roadmap-check.yml must listen on merge_group',
  );
  assert.equal(
    parsedRoadmap.concurrency?.group,
    '${{ github.workflow }}-${{ github.ref }}',
    'roadmap-check.yml must scope concurrency to workflow + ref',
  );
  assert.equal(
    parsedRoadmap.concurrency?.['cancel-in-progress'],
    "${{ github.event_name == 'pull_request' }}",
    'roadmap-check.yml must scope cancel-in-progress to pull_request events',
  );
  assert.deepEqual(
    Object.keys(parsedRoadmap.jobs ?? {}),
    ['roadmap'],
    'roadmap-check.yml must define a single job with exact job ID roadmap',
  );

  const [, roadmapJob = ''] = roadmapWorkflow.split(/^  roadmap:\s*$/m);
  assert.ok(roadmapJob.length > 0, 'roadmap-check.yml must define the roadmap job');
  const roadmapIfMatch = roadmapJob.match(/^\s+if:\s*(.+)$/m);
  assert.ok(roadmapIfMatch, 'roadmap job must declare an if condition');
  assert.match(
    roadmapIfMatch[1],
    /github\.event_name\s*==\s*'pull_request'\s*\|\|\s*github\.event_name\s*==\s*'merge_group'/,
    'roadmap job must run on pull_request and merge_group',
  );
  assert.match(
    roadmapJob,
    /Roadmap:\[\[:space:\]\]\*R\[0-9\]\{2,3\}/,
    'roadmap job must validate Roadmap: R[0-9]{2,3}',
  );
  assert.match(roadmapJob, /dependabot\[bot\]/, 'roadmap job must preserve Dependabot exemption');
  assert.match(
    roadmapJob,
    /github\.event_name\s*==\s*'merge_group'/,
    'roadmap job must preserve merge_group pass-through step',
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
  const roadmapWorkflow = read('.github/workflows/roadmap-check.yml');
  assert.match(
    roadmapWorkflow,
    /^name:\s*Roadmap Check\s*$/m,
    'roadmap-check.yml must keep exact workflow name Roadmap Check',
  );

  const workflow = read('.github/workflows/auto-merge.yml');

  assert.match(workflow, /workflow_run:/, 'auto-merge.yml must trigger on workflow_run');
  assert.match(
    workflow,
    /workflows:\s*\[CI,\s*Roadmap Check\]/,
    'auto-merge.yml must target both CI and Roadmap Check workflows',
  );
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
  const ciRunsApiCmd =
    'gh api "repos/${REPO}/actions/workflows/ci.yml/runs?head_sha=${HEAD_SHA}&event=pull_request"';
  const viewCmd =
    'gh pr view "$PR_NUMBER" --repo "$REPO" --json mergeable,mergeStateStatus,headRefOid';
  const autoMergeCmd =
    'gh pr merge "$PR_NUMBER" --repo "$REPO" --auto --squash --match-head-commit "$HEAD_SHA"';
  const mergeCmd =
    'gh pr merge "$PR_NUMBER" --repo "$REPO" --squash --match-head-commit "$HEAD_SHA"';
  const helperDef = 'dispatch_post_merge_workflows() {';
  const helperCall = 'dispatch_post_merge_workflows ';
  const dispatchCmd = 'gh workflow run ci.yml --repo "$REPO" --ref main';
  const filesApiCmd = 'gh api --paginate "repos/${REPO}/pulls/${PR_NUMBER}/files"';
  const posthogDispatchCmd =
    'gh workflow run posthog-dashboard-sync.yml --repo "$REPO" --ref main -f dry_run=false';
  const cacheListApiCmd =
    'gh api --paginate "repos/${REPO}/actions/caches?ref=refs/pull/${PR_NUMBER}/merge&per_page=100"';
  const cacheDeleteApiCmd = 'gh api --method DELETE "repos/${REPO}/actions/caches/${cache_id}"';
  const ciRunsApiIndex = runBlock.indexOf(ciRunsApiCmd);
  const viewIndex = runBlock.indexOf(viewCmd);
  const autoMergeIndex = runBlock.indexOf(autoMergeCmd);
  const mergeIndex = runBlock.indexOf(mergeCmd);
  const helperDefIndex = runBlock.indexOf(helperDef);
  const firstHelperCallIndex = runBlock.indexOf(helperCall);
  const lastHelperCallIndex = runBlock.lastIndexOf(helperCall);
  assert.ok(
    ciRunsApiIndex !== -1,
    'auto-merge.yml must query ci.yml pull_request runs for HEAD_SHA before merging',
  );
  assert.match(
    runBlock,
    /"\$CI_RUN_STATUS"\s*!=\s*"completed"\s*\]\s*\|\|\s*\[\s*"\$CI_RUN_CONCLUSION"\s*!=\s*"success"/,
    'auto-merge.yml must require latest CI run status == completed and conclusion == success',
  );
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
    ciRunsApiIndex < viewIndex && viewIndex < autoMergeIndex && autoMergeIndex < mergeIndex,
    'auto-merge.yml must verify CI completion before checking mergeability and attempting merge',
  );
  assert.ok(
    helperDefIndex !== -1,
    'auto-merge.yml must define a shared dispatch_post_merge_workflows helper',
  );
  assert.ok(
    firstHelperCallIndex > autoMergeIndex && lastHelperCallIndex > mergeIndex,
    'auto-merge.yml must invoke dispatch_post_merge_workflows only after immediate --auto merge confirmation or direct gh pr merge succeeds',
  );
  assert.ok(
    runBlock.includes(dispatchCmd),
    'auto-merge.yml must dispatch ci.yml on main after automated merges complete',
  );
  assert.ok(
    runBlock.includes(filesApiCmd),
    'auto-merge.yml must query changed PR files with gh api --paginate before dispatching posthog-dashboard-sync.yml',
  );
  assert.ok(
    runBlock.includes(posthogDispatchCmd),
    'auto-merge.yml must dispatch posthog-dashboard-sync.yml on main with dry_run=false when watched files change',
  );
  assert.ok(
    runBlock.includes(cacheListApiCmd),
    'auto-merge.yml must query refs/pull/${PR_NUMBER}/merge Actions caches inline after automated merges complete',
  );
  assert.ok(
    runBlock.includes(cacheDeleteApiCmd),
    'auto-merge.yml must delete returned PR Actions caches inline via gh api --method DELETE',
  );
  assert.doesNotMatch(
    runBlock,
    /gh workflow run cache-cleanup\.yml/,
    'auto-merge.yml must not dispatch cache-cleanup.yml via workflow_dispatch on every merge',
  );

  // Path-filter parity between posthog-dashboard-sync.yml and auto-merge.yml
  const posthogWorkflow = loadYaml(read('.github/workflows/posthog-dashboard-sync.yml')) as {
    on?: { push?: { paths?: string[] } };
  };
  const watchedPosthogPaths = posthogWorkflow.on?.push?.paths ?? [];
  assert.ok(
    watchedPosthogPaths.length >= 4,
    'posthog-dashboard-sync.yml must declare its watched on.push.paths allowlist',
  );
  for (const watchedPath of watchedPosthogPaths) {
    assert.ok(
      runBlock.includes(watchedPath),
      `auto-merge.yml must check watched PostHog path "${watchedPath}" from posthog-dashboard-sync.yml`,
    );
  }
  assert.doesNotMatch(
    runBlock,
    /gh pr update-branch/,
    'auto-merge.yml must not call unreachable gh pr update-branch with GITHUB_TOKEN',
  );
});

test('auto-merge workflow script handles mergeability polling, conflicts, Merge Queue enqueue, direct fallback, head changes, blocked PRs, and post-merge dispatches', () => {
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
    ciRuns?: Array<{
      status: string;
      conclusion: string | null;
      run_number?: number;
      created_at?: string;
      id?: number;
    }>;
    allowAutoMerge?: boolean;
    autoMergeExitCode?: number;
    postAutoMergeState?: string;
    changedFiles?: string[];
    filesApiExitCode?: number;
    posthogDispatchExitCode?: number;
    prCaches?: Array<{ id: number }>;
    cachesListApiExitCode?: number;
    cacheDeleteFailures?: Record<number, { exitCode: number; stderr?: string }>;
  }) {
    const tempRoot = mkdtempSync(path.join(tmpdir(), 'fm27-auto-merge-'));
    try {
      const binDir = path.join(tempRoot, 'bin');
      mkdirSync(binDir, { recursive: true });
      const logFile = path.join(tempRoot, 'gh.log');
      const summaryFile = path.join(tempRoot, 'step-summary.md');
      const counterFile = path.join(tempRoot, 'view-count');
      const viewsFile = path.join(tempRoot, 'views.json');
      const filesFile = path.join(tempRoot, 'pr-files.json');
      const cachesFile = path.join(tempRoot, 'pr-caches.json');
      const cacheDeleteFailuresFile = path.join(tempRoot, 'cache-delete-failures.json');
      const ciRunsFile = path.join(tempRoot, 'ci-runs.json');
      const prCaches = options.prCaches ?? [];
      writeFileSync(counterFile, '0');
      writeFileSync(viewsFile, JSON.stringify(options.views));
      writeFileSync(
        filesFile,
        JSON.stringify((options.changedFiles ?? ['src/App.tsx']).map((filename) => ({ filename }))),
      );
      writeFileSync(
        cachesFile,
        JSON.stringify({ total_count: prCaches.length, actions_caches: prCaches }),
      );
      writeFileSync(cacheDeleteFailuresFile, JSON.stringify(options.cacheDeleteFailures ?? {}));
      writeFileSync(
        ciRunsFile,
        JSON.stringify({
          workflow_runs: options.ciRuns ?? [
            {
              id: 100,
              run_number: 1,
              created_at: '2026-12-22T00:00:00Z',
              status: 'completed',
              conclusion: 'success',
            },
          ],
        }),
      );
      writeFileSync(summaryFile, '');
      writeFileSync(logFile, '');

      const fakeGh = `#!/usr/bin/env bash
set -euo pipefail
printf '%s\\n' "$*" >> "${logFile}"
if [ "$1" = "api" ] && [ "\${2:-}" = "repos/${REPO}" ]; then
  echo "${options.allowAutoMerge ? 'true' : 'false'}"
  exit 0
fi
if [ "$1" = "api" ] && [ "\${2:-}" = "repos/${REPO}/actions/workflows/ci.yml/runs?head_sha=${HEAD_SHA}&event=pull_request" ]; then
  cat "${ciRunsFile}"
  exit 0
fi
if [ "$1" = "api" ] && [[ " $* " == *" repos/${REPO}/pulls/605/files"* ]]; then
  if [ "${options.filesApiExitCode ?? 0}" -ne 0 ]; then
    exit ${options.filesApiExitCode ?? 0}
  fi
  cat "${filesFile}"
  exit 0
fi
if [ "$1" = "api" ] && [[ " $* " == *" repos/${REPO}/actions/caches?ref=refs/pull/605/merge&per_page=100"* ]]; then
  if [ "${options.cachesListApiExitCode ?? 0}" -ne 0 ]; then
    exit ${options.cachesListApiExitCode ?? 0}
  fi
  cat "${cachesFile}"
  exit 0
fi
if [ "$1" = "api" ] && [ "\${2:-}" = "--method" ] && [ "\${3:-}" = "DELETE" ] && [[ "\${4:-}" == repos/${REPO}/actions/caches/* ]]; then
  cache_id="\${4##*/}"
  fail_code="$(jq -r --arg id "$cache_id" '.[$id].exitCode // 0' "${cacheDeleteFailuresFile}")"
  if [ "$fail_code" -ne 0 ]; then
    fail_stderr="$(jq -r --arg id "$cache_id" '.[$id].stderr // empty' "${cacheDeleteFailuresFile}")"
    if [ -n "$fail_stderr" ]; then
      printf '%s\\n' "$fail_stderr" >&2
    fi
    exit "$fail_code"
  fi
  exit 0
fi
if [ "$1" = "api" ]; then
  cat <<'EOF'
[{"number":605,"state":"open","draft":false,"base":{"ref":"main"},"head":{"sha":"${HEAD_SHA}","repo":{"full_name":"${REPO}"}}}]
EOF
  exit 0
fi
if [ "$1" = "pr" ] && [ "$2" = "view" ] && [[ " $* " == *" --json state "* ]]; then
  echo "${options.postAutoMergeState ?? 'UNKNOWN'}"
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
if [ "$1" = "workflow" ] && [ "$2" = "run" ] && [ "$3" = "posthog-dashboard-sync.yml" ]; then
  exit ${options.posthogDispatchExitCode ?? 0}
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

  const cacheListCall = `api --paginate repos/${REPO}/actions/caches?ref=refs/pull/605/merge&per_page=100`;

  // 1. Transient UNKNOWN -> MERGEABLE + CLEAN (allow_auto_merge=false, unrelated PR, zero caches) falls back to direct merge + CI + inline cache check, skips PostHog sync and cache-cleanup.yml dispatch
  const cleanAfterPoll = runScenario({
    allowAutoMerge: false,
    changedFiles: ['src/App.tsx'],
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
  assert.ok(
    !cleanAfterPoll.ghCalls.some((call) =>
      call.startsWith('workflow run posthog-dashboard-sync.yml'),
    ),
    'unrelated PR direct fallback must skip posthog-dashboard-sync.yml dispatch',
  );
  assert.ok(
    !cleanAfterPoll.ghCalls.some((call) => call.startsWith('workflow run cache-cleanup.yml')),
    'clean PR direct fallback must not dispatch cache-cleanup.yml',
  );
  assert.ok(
    cleanAfterPoll.ghCalls.includes(cacheListCall),
    'clean PR direct fallback must query PR Actions caches inline',
  );
  assert.ok(
    !cleanAfterPoll.ghCalls.some((call) => call.startsWith('api --method DELETE')),
    'zero-cache merge must not issue any DELETE cache API calls',
  );
  assert.match(cleanAfterPoll.summary, /skipped .*posthog-dashboard-sync\.yml/);
  assert.match(cleanAfterPoll.summary, /no Actions caches found for `refs\/pull\/605\/merge`/);

  // 2. CONFLICTING / DIRTY emits notice, writes step summary, exits 0 without merging or dispatching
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
  assert.ok(
    !conflicting.ghCalls.some((call) => call.startsWith('workflow run')),
    'conflicting PR must not dispatch any post-merge workflow',
  );

  // 3. allow_auto_merge=true enqueues CLEAN or BEHIND PR via --auto --squash and skips all post-merge dispatches and inline cache cleanup
  const queuedBehind = runScenario({
    allowAutoMerge: true,
    prCaches: [{ id: 901 }],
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
  assert.ok(
    !queuedBehind.ghCalls.some((call) =>
      call.startsWith('workflow run posthog-dashboard-sync.yml'),
    ),
    'Merge Queue enqueue must skip premature posthog-dashboard-sync.yml dispatch',
  );
  assert.ok(
    !queuedBehind.ghCalls.some((call) => call.startsWith('workflow run cache-cleanup.yml')),
    'Merge Queue enqueue must not dispatch cache-cleanup.yml',
  );
  assert.ok(
    !queuedBehind.ghCalls.includes(cacheListCall),
    'Merge Queue enqueue must skip premature inline PR cache lookup',
  );
  assert.ok(
    !queuedBehind.ghCalls.some((call) => call.startsWith('api --method DELETE')),
    'Merge Queue enqueue must skip premature inline PR cache deletion',
  );

  // 3b. allow_auto_merge=true with immediate MERGED confirmation (unrelated PR) dispatches ci.yml + inline cache check and skips PostHog sync
  const mergedImmediately = runScenario({
    allowAutoMerge: true,
    postAutoMergeState: 'MERGED',
    changedFiles: ['README.md'],
    views: [{ mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', headRefOid: HEAD_SHA }],
  });
  assert.equal(mergedImmediately.result.status, 0, mergedImmediately.result.stderr);
  assert.ok(
    mergedImmediately.ghCalls.includes(`workflow run ci.yml --repo ${REPO} --ref main`),
    'immediate --auto merge must dispatch ci.yml on main',
  );
  assert.ok(
    !mergedImmediately.ghCalls.some((call) =>
      call.startsWith('workflow run posthog-dashboard-sync.yml'),
    ),
    'immediate --auto merge for unrelated PR must skip posthog-dashboard-sync.yml',
  );
  assert.ok(
    !mergedImmediately.ghCalls.some((call) => call.startsWith('workflow run cache-cleanup.yml')),
    'immediate --auto merge must not dispatch cache-cleanup.yml',
  );
  assert.ok(
    mergedImmediately.ghCalls.includes(cacheListCall),
    'immediate --auto merge must query PR Actions caches inline',
  );

  // 4. allow_auto_merge=true where --auto fails (e.g. clean PR before Merge Queue enabled) falls back to direct merge
  const autoFallbackToDirect = runScenario({
    allowAutoMerge: true,
    autoMergeExitCode: 1,
    changedFiles: ['src/utils/telemetry.ts'],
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
  assert.ok(
    !autoFallbackToDirect.ghCalls.some((call) =>
      call.startsWith('workflow run posthog-dashboard-sync.yml'),
    ),
    'direct squash merge fallback for unrelated PR must skip posthog-dashboard-sync.yml',
  );
  assert.ok(
    !autoFallbackToDirect.ghCalls.some((call) => call.startsWith('workflow run cache-cleanup.yml')),
    'direct squash merge fallback must not dispatch cache-cleanup.yml',
  );
  assert.ok(
    autoFallbackToDirect.ghCalls.includes(cacheListCall),
    'direct squash merge fallback must query PR Actions caches inline',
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
  assert.ok(
    !behindNoAutoMerge.ghCalls.some((call) => call.startsWith('workflow run')),
    'BEHIND PR without allow_auto_merge must not dispatch workflows',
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

  // 8-11. Post-merge path gating, fail-open file lookup, and non-fatal dispatch error isolation across BOTH merge paths
  const mergePaths = [
    {
      label: 'immediate --auto merge',
      allowAutoMerge: true,
      postAutoMergeState: 'MERGED',
    },
    {
      label: 'direct squash-merge fallback',
      allowAutoMerge: false,
      postAutoMergeState: undefined,
    },
  ];

  for (const mergePath of mergePaths) {
    // 8. Matching PostHog watched file + multiple PR caches dispatches ci.yml, posthog-dashboard-sync.yml, and deletes all PR caches inline
    const matchedPosthog = runScenario({
      allowAutoMerge: mergePath.allowAutoMerge,
      postAutoMergeState: mergePath.postAutoMergeState,
      changedFiles: ['src/App.tsx', 'config/posthog-dashboards.json'],
      prCaches: [{ id: 101 }, { id: 202 }],
      views: [{ mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', headRefOid: HEAD_SHA }],
    });
    assert.equal(matchedPosthog.result.status, 0, matchedPosthog.result.stderr);
    assert.ok(
      matchedPosthog.ghCalls.includes(`workflow run ci.yml --repo ${REPO} --ref main`),
      `${mergePath.label}: matching PostHog PR must dispatch ci.yml`,
    );
    assert.ok(
      matchedPosthog.ghCalls.includes(
        `workflow run posthog-dashboard-sync.yml --repo ${REPO} --ref main -f dry_run=false`,
      ),
      `${mergePath.label}: matching PostHog PR must dispatch posthog-dashboard-sync.yml`,
    );
    assert.ok(
      !matchedPosthog.ghCalls.some((call) => call.startsWith('workflow run cache-cleanup.yml')),
      `${mergePath.label}: must not dispatch cache-cleanup.yml`,
    );
    assert.ok(
      matchedPosthog.ghCalls.includes(cacheListCall),
      `${mergePath.label}: matching PostHog PR must query PR Actions caches inline`,
    );
    assert.ok(
      matchedPosthog.ghCalls.includes(`api --method DELETE repos/${REPO}/actions/caches/101`),
      `${mergePath.label}: multi-cache merge must delete cache 101 inline`,
    );
    assert.ok(
      matchedPosthog.ghCalls.includes(`api --method DELETE repos/${REPO}/actions/caches/202`),
      `${mergePath.label}: multi-cache merge must delete cache 202 inline`,
    );
    assert.match(matchedPosthog.summary, /config\/posthog-dashboards\.json/);
    assert.match(
      matchedPosthog.summary,
      /deleted 2 Actions cache\(s\) for `refs\/pull\/605\/merge` \(0 skipped\)/,
    );

    // 9. Changed-files API failure fails open with ::warning:: and still runs inline cache cleanup
    const filesApiError = runScenario({
      allowAutoMerge: mergePath.allowAutoMerge,
      postAutoMergeState: mergePath.postAutoMergeState,
      filesApiExitCode: 1,
      views: [{ mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', headRefOid: HEAD_SHA }],
    });
    assert.equal(filesApiError.result.status, 0, filesApiError.result.stderr);
    assert.match(filesApiError.result.stdout, /::warning::.*Failed to fetch changed files/);
    assert.ok(
      filesApiError.ghCalls.includes(
        `workflow run posthog-dashboard-sync.yml --repo ${REPO} --ref main -f dry_run=false`,
      ),
      `${mergePath.label}: changed-files API error must fail open and dispatch posthog-dashboard-sync.yml`,
    );
    assert.ok(
      filesApiError.ghCalls.includes(cacheListCall),
      `${mergePath.label}: changed-files API error must still query PR Actions caches inline`,
    );

    // 10. Non-fatal posthog-dashboard-sync.yml dispatch failure emits ::warning::, continues to inline cache cleanup (ignoring 404 evicted caches), and exits 0
    const posthogDispatchFailed = runScenario({
      allowAutoMerge: mergePath.allowAutoMerge,
      postAutoMergeState: mergePath.postAutoMergeState,
      changedFiles: ['.github/workflows/posthog-dashboard-sync.yml'],
      posthogDispatchExitCode: 1,
      prCaches: [{ id: 301 }, { id: 302 }],
      cacheDeleteFailures: {
        302: { exitCode: 1, stderr: 'gh: Not Found (HTTP 404)' },
      },
      views: [{ mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', headRefOid: HEAD_SHA }],
    });
    assert.equal(posthogDispatchFailed.result.status, 0, posthogDispatchFailed.result.stderr);
    assert.match(
      posthogDispatchFailed.result.stdout,
      /::warning::.*Failed to dispatch posthog-dashboard-sync\.yml/,
    );
    assert.doesNotMatch(
      posthogDispatchFailed.result.stdout,
      /::warning::.*Failed to delete Actions cache 302/,
      `${mergePath.label}: HTTP 404 evicted cache must be counted as skipped without warning`,
    );
    assert.match(posthogDispatchFailed.summary, /failed to dispatch .*posthog-dashboard-sync\.yml/);
    assert.ok(
      posthogDispatchFailed.ghCalls.includes(
        `api --method DELETE repos/${REPO}/actions/caches/301`,
      ),
      `${mergePath.label}: PostHog dispatch failure must not prevent inline cache deletion`,
    );
    assert.ok(
      posthogDispatchFailed.ghCalls.includes(
        `api --method DELETE repos/${REPO}/actions/caches/302`,
      ),
      `${mergePath.label}: inline cleanup must attempt to delete evicted cache 302`,
    );
    assert.match(
      posthogDispatchFailed.summary,
      /deleted 1 Actions cache\(s\) for `refs\/pull\/605\/merge` \(1 skipped\)/,
    );

    // 11. Non-fatal cache list API failure emits ::warning::, skips DELETE calls, records summary, and exits 0
    const cacheListFailed = runScenario({
      allowAutoMerge: mergePath.allowAutoMerge,
      postAutoMergeState: mergePath.postAutoMergeState,
      changedFiles: ['src/App.tsx'],
      cachesListApiExitCode: 1,
      views: [{ mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', headRefOid: HEAD_SHA }],
    });
    assert.equal(cacheListFailed.result.status, 0, cacheListFailed.result.stderr);
    assert.match(
      cacheListFailed.result.stdout,
      /::warning::.*Failed to list Actions caches for PR #605/,
    );
    assert.match(
      cacheListFailed.summary,
      /failed to list Actions caches for `refs\/pull\/605\/merge`/,
    );
    assert.ok(
      !cacheListFailed.ghCalls.some((call) => call.startsWith('api --method DELETE')),
      `${mergePath.label}: cache list API error must not call DELETE`,
    );
  }

  // 12. CI still in progress (e.g. Roadmap Check completed while browser-suite is running) skips cleanly without merging
  const ciInProgress = runScenario({
    allowAutoMerge: true,
    ciRuns: [
      {
        id: 201,
        run_number: 2,
        created_at: '2026-12-22T01:00:00Z',
        status: 'in_progress',
        conclusion: null,
      },
    ],
    views: [{ mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', headRefOid: HEAD_SHA }],
  });
  assert.equal(ciInProgress.result.status, 0, ciInProgress.result.stderr);
  assert.match(ciInProgress.result.stdout, /::notice::.*not completed\/success/);
  assert.match(ciInProgress.summary, /status=in_progress/);
  assert.equal(ciInProgress.viewCount, 0, 'in-progress CI must exit before polling gh pr view');
  assert.ok(
    !ciInProgress.ghCalls.some((call) => call.startsWith('pr merge')),
    'in-progress CI must not call gh pr merge',
  );
  assert.ok(
    !ciInProgress.ghCalls.some((call) => call.startsWith('workflow run')),
    'in-progress CI must not dispatch post-merge workflows',
  );

  // 13. Latest CI run failed skips cleanly without merging
  const ciFailed = runScenario({
    allowAutoMerge: true,
    ciRuns: [
      {
        id: 202,
        run_number: 2,
        created_at: '2026-12-22T01:00:00Z',
        status: 'completed',
        conclusion: 'failure',
      },
    ],
    views: [{ mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', headRefOid: HEAD_SHA }],
  });
  assert.equal(ciFailed.result.status, 0, ciFailed.result.stderr);
  assert.match(ciFailed.result.stdout, /::notice::.*not completed\/success/);
  assert.match(ciFailed.summary, /conclusion=failure/);
  assert.ok(
    !ciFailed.ghCalls.some((call) => call.startsWith('pr merge')),
    'failed CI must not call gh pr merge',
  );

  // 14. Missing CI run for HEAD_SHA skips cleanly without merging
  const ciMissing = runScenario({
    allowAutoMerge: true,
    ciRuns: [],
    views: [{ mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', headRefOid: HEAD_SHA }],
  });
  assert.equal(ciMissing.result.status, 0, ciMissing.result.stderr);
  assert.match(ciMissing.summary, /status=missing/);
  assert.ok(
    !ciMissing.ghCalls.some((call) => call.startsWith('pr merge')),
    'missing CI run must not call gh pr merge',
  );

  // 15. Older failed CI run superseded by a newer successful CI run proceeds to merge
  const ciRecovered = runScenario({
    allowAutoMerge: false,
    ciRuns: [
      {
        id: 210,
        run_number: 2,
        created_at: '2026-12-22T01:10:00Z',
        status: 'completed',
        conclusion: 'success',
      },
      {
        id: 205,
        run_number: 1,
        created_at: '2026-12-22T01:00:00Z',
        status: 'completed',
        conclusion: 'failure',
      },
    ],
    views: [{ mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', headRefOid: HEAD_SHA }],
  });
  assert.equal(ciRecovered.result.status, 0, ciRecovered.result.stderr);
  assert.ok(
    ciRecovered.ghCalls.includes(
      `pr merge 605 --repo ${REPO} --squash --match-head-commit ${HEAD_SHA}`,
    ),
    'latest successful CI run must allow merge even if an earlier run on HEAD_SHA failed',
  );
});

test('cache-cleanup workflow validates targeted pr_number dispatches and preserves daily sweep guardrails', () => {
  const rawWorkflow = read('.github/workflows/cache-cleanup.yml');
  const workflow = loadYaml(rawWorkflow) as {
    on?: {
      pull_request?: { types?: string[] };
      schedule?: Array<{ cron?: string }>;
      workflow_dispatch?: {
        inputs?: {
          pr_number?: {
            required?: boolean;
            type?: string;
            default?: string;
          };
        };
      };
    };
    concurrency?: { group?: string; 'cancel-in-progress'?: boolean };
    jobs?: {
      cleanup?: {
        steps?: Array<{ name?: string; if?: string; run?: string }>;
      };
    };
  };

  assert.ok(
    workflow.on?.pull_request?.types?.includes('closed'),
    'cache-cleanup.yml must keep pull_request closed trigger',
  );
  assert.equal(
    workflow.on?.schedule?.[0]?.cron,
    '17 3 * * *',
    'cache-cleanup.yml must preserve daily 17 3 * * * cron schedule',
  );
  const prNumberInput = workflow.on?.workflow_dispatch?.inputs?.pr_number;
  assert.ok(prNumberInput, 'cache-cleanup.yml must declare workflow_dispatch input pr_number');
  assert.equal(prNumberInput.required, false, 'pr_number input must be optional');
  assert.equal(prNumberInput.type, 'string', 'pr_number input must have type string');
  assert.equal(prNumberInput.default, '', 'pr_number input must default to empty string');
  assert.equal(
    workflow.concurrency?.group,
    'cache-cleanup',
    'cache-cleanup.yml must preserve concurrency group cache-cleanup',
  );
  assert.equal(
    workflow.concurrency?.['cancel-in-progress'],
    false,
    'cache-cleanup.yml must keep cancel-in-progress: false',
  );
  assert.doesNotMatch(rawWorkflow, /actions\/checkout/, 'cache-cleanup.yml must not checkout code');

  const steps = workflow.jobs?.cleanup?.steps ?? [];
  const targetedStep = steps.find(
    (step) => step.name === 'Delete closed pull request Actions caches',
  );
  const sweepStep = steps.find(
    (step) => step.name === 'Sweep stale closed pull request Actions caches',
  );
  assert.ok(targetedStep?.run, 'cache-cleanup.yml must define targeted deletion step');
  assert.ok(sweepStep?.run, 'cache-cleanup.yml must define full sweep step');
  assert.doesNotMatch(
    targetedStep.run,
    /\$\{\{/,
    'targeted cleanup run script must not interpolate GitHub expressions directly',
  );
  assert.doesNotMatch(
    sweepStep.run,
    /\$\{\{/,
    'sweep cleanup run script must not interpolate GitHub expressions directly',
  );
  assert.match(
    targetedStep.if ?? '',
    /github\.event_name == 'pull_request' \|\| \(github\.event_name == 'workflow_dispatch' && inputs\.pr_number != ''\)/,
    'targeted cleanup step must run on pull_request or workflow_dispatch with non-empty pr_number',
  );
  assert.match(
    sweepStep.if ?? '',
    /github\.event_name == 'schedule' \|\| \(github\.event_name == 'workflow_dispatch' && inputs\.pr_number == ''\)/,
    'full sweep step must run on schedule or workflow_dispatch with empty pr_number',
  );

  const REPO = 'bd94fd/fm27-command-hub';
  const targetedRunScript = targetedStep.run;

  function runTargetedCleanup(options: {
    eventName: 'workflow_dispatch' | 'pull_request';
    prNumber: string;
    prState?: string;
    cacheIds?: string[];
  }) {
    const tempRoot = mkdtempSync(path.join(tmpdir(), 'fm27-cache-cleanup-'));
    try {
      const binDir = path.join(tempRoot, 'bin');
      mkdirSync(binDir, { recursive: true });
      const logFile = path.join(tempRoot, 'gh.log');
      const summaryFile = path.join(tempRoot, 'step-summary.md');
      writeFileSync(logFile, '');
      writeFileSync(summaryFile, '');

      const cacheIdsOutput = (options.cacheIds ?? []).join('\n');
      const fakeGh = `#!/usr/bin/env bash
set -euo pipefail
printf '%s\\n' "$*" >> "${logFile}"
if [ "$1" = "api" ] && [ "\${2:-}" = "repos/${REPO}/pulls/${options.prNumber}" ]; then
  echo "${options.prState ?? 'unknown'}"
  exit 0
fi
if [ "$1" = "api" ] && [ "\${2:-}" = "--paginate" ]; then
  printf '%s\\n' "${cacheIdsOutput}"
  exit 0
fi
if [ "$1" = "api" ] && [ "\${2:-}" = "--method" ] && [ "\${3:-}" = "DELETE" ]; then
  exit 0
fi
exit 0
`;
      writeFileSync(path.join(binDir, 'gh'), fakeGh, { mode: 0o755 });

      const result = spawnSync('bash', ['-c', targetedRunScript], {
        env: {
          ...process.env,
          PATH: `${binDir}:${process.env.PATH ?? ''}`,
          REPO,
          EVENT_NAME: options.eventName,
          PR_NUMBER: options.prNumber,
          GITHUB_STEP_SUMMARY: summaryFile,
        },
        encoding: 'utf8',
      });

      const ghCalls = readFileSync(logFile, 'utf8')
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean);
      const summary = readFileSync(summaryFile, 'utf8');
      return { result, ghCalls, summary };
    } finally {
      rmSync(tempRoot, { recursive: true, force: true });
    }
  }

  // 1. Non-numeric pr_number is rejected safely without calling GitHub API
  for (const invalidPr of ['abc', '805/../main', ' 805 ']) {
    const invalidRun = runTargetedCleanup({
      eventName: 'workflow_dispatch',
      prNumber: invalidPr,
    });
    assert.equal(invalidRun.result.status, 0, invalidRun.result.stderr);
    assert.match(invalidRun.result.stdout, /::warning::.*invalid pr_number/);
    assert.equal(
      invalidRun.ghCalls.length,
      0,
      `invalid pr_number "${invalidPr}" must not invoke gh api`,
    );
    assert.match(invalidRun.summary, /skipped \(invalid `pr_number`/);
  }

  // 2. Open PR on workflow_dispatch is rejected safely without deleting caches
  const openPrRun = runTargetedCleanup({
    eventName: 'workflow_dispatch',
    prNumber: '805',
    prState: 'open',
    cacheIds: ['12455729534'],
  });
  assert.equal(openPrRun.result.status, 0, openPrRun.result.stderr);
  assert.match(openPrRun.result.stdout, /::warning::.*not confirmed closed/);
  assert.ok(
    !openPrRun.ghCalls.some((call) => call.includes('--method DELETE')),
    'open PR must never delete caches',
  );
  assert.ok(
    !openPrRun.ghCalls.some((call) => call.includes('actions/caches')),
    'open PR must not query or delete caches',
  );

  // 3. Closed PR on workflow_dispatch verifies state and deletes only refs/pull/805/merge caches
  const closedPrRun = runTargetedCleanup({
    eventName: 'workflow_dispatch',
    prNumber: '805',
    prState: 'closed',
    cacheIds: ['12455729534', '12455729535'],
  });
  assert.equal(closedPrRun.result.status, 0, closedPrRun.result.stderr);
  assert.ok(
    closedPrRun.ghCalls.some((call) => call.includes(`repos/${REPO}/pulls/805`)),
    'workflow_dispatch targeted cleanup must verify PR state before deleting caches',
  );
  assert.ok(
    closedPrRun.ghCalls.some((call) =>
      call.includes(`repos/${REPO}/actions/caches?ref=refs/pull/805/merge&per_page=100`),
    ),
    'closed PR cleanup must scope cache lookup strictly to refs/pull/805/merge',
  );
  assert.ok(
    closedPrRun.ghCalls.includes(`api --method DELETE repos/${REPO}/actions/caches/12455729534`) &&
      closedPrRun.ghCalls.includes(`api --method DELETE repos/${REPO}/actions/caches/12455729535`),
    'closed PR cleanup must delete all caches for refs/pull/805/merge',
  );
  assert.match(closedPrRun.summary, /Deleted caches: 2/);

  // 4. Native pull_request closed event deletes caches for refs/pull/805/merge directly
  const prCloseRun = runTargetedCleanup({
    eventName: 'pull_request',
    prNumber: '805',
    cacheIds: ['12455729534'],
  });
  assert.equal(prCloseRun.result.status, 0, prCloseRun.result.stderr);
  assert.ok(
    prCloseRun.ghCalls.includes(`api --method DELETE repos/${REPO}/actions/caches/12455729534`),
    'pull_request closed event must delete PR caches',
  );
  assert.match(prCloseRun.summary, /Cache cleanup summary \(`pull_request`\)/);
});

test('vercel.json restricts automatic Git deployments to main only and codifies installCommand and ignoreCommand', () => {
  const vercelConfig = JSON.parse(read('vercel.json')) as {
    installCommand?: string;
    ignoreCommand?: string;
    git?: {
      deploymentEnabled?: boolean | Record<string, boolean>;
    };
  };

  assert.equal(
    vercelConfig.installCommand,
    'npm ci',
    'vercel.json must pin installCommand to "npm ci" to match CI and Docker lockfile checks',
  );
  assert.equal(
    vercelConfig.ignoreCommand,
    'node scripts/vercel-ignore-build.mjs',
    'vercel.json must wire ignoreCommand to "node scripts/vercel-ignore-build.mjs"',
  );
  assert.deepEqual(
    vercelConfig.git?.deploymentEnabled,
    {
      '**': false,
      main: true,
    },
    'vercel.json must disable automatic Vercel deployments on non-main branches and keep main enabled',
  );
});

test('scripts/vercel-ignore-build.mjs skips non-main branches and non-frontend diffs, builds frontend diffs, and fails open on git errors', async () => {
  const {
    evaluateVercelIgnoreBuild,
    FRONTEND_NON_PRODUCTION_SRC_PREFIXES,
    FRONTEND_NON_PRODUCTION_SRC_SEGMENTS,
    FRONTEND_NON_PRODUCTION_SRC_SUFFIXES,
    isFrontendProductionPath,
    shouldBuildForChangedFiles,
  } = await import('../scripts/vercel-ignore-build.mjs');
  const scriptPath = path.join(REPO_ROOT, 'scripts', 'vercel-ignore-build.mjs');

  assert.ok(
    FRONTEND_NON_PRODUCTION_SRC_PREFIXES.includes('src/test/'),
    'vercel-ignore-build.mjs must export src/test/ in FRONTEND_NON_PRODUCTION_SRC_PREFIXES',
  );
  assert.ok(
    FRONTEND_NON_PRODUCTION_SRC_PREFIXES.includes('src/testUtils/'),
    'vercel-ignore-build.mjs must export src/testUtils/ in FRONTEND_NON_PRODUCTION_SRC_PREFIXES',
  );
  assert.ok(
    FRONTEND_NON_PRODUCTION_SRC_SEGMENTS.includes('/__fixtures__/'),
    'vercel-ignore-build.mjs must export /__fixtures__/ in FRONTEND_NON_PRODUCTION_SRC_SEGMENTS',
  );
  assert.ok(
    FRONTEND_NON_PRODUCTION_SRC_SUFFIXES.includes('.test.ts') &&
      FRONTEND_NON_PRODUCTION_SRC_SUFFIXES.includes('.test.tsx'),
    'vercel-ignore-build.mjs must export .test.ts and .test.tsx in FRONTEND_NON_PRODUCTION_SRC_SUFFIXES',
  );

  // 1. Path classification unit checks
  const deployablePaths = [
    'index.html',
    'src/App.tsx',
    'src/index.css',
    'src/utils/clubFinances.ts',
    'src/testHelpers.ts',
    'public/fm-save-mapper.py',
    'public/fm-save-worker.js',
    'public/manifest.json',
    'vite.config.ts',
    'tsconfig.json',
    'package.json',
    'package-lock.json',
    'vercel.json',
    '.nvmrc',
    'scripts/vercel-ignore-build.mjs',
  ];
  for (const file of deployablePaths) {
    assert.equal(
      isFrontendProductionPath(file),
      true,
      `Expected frontend production path to trigger build: ${file}`,
    );
  }

  const nonDeployablePaths = [
    'docs/release-process.md',
    'ROADMAP.md',
    'README.md',
    '.github/workflows/ci.yml',
    '.githooks/pre-commit',
    '.devcontainer/devcontainer.json',
    'evals/analyst/promptfooconfig.yaml',
    'src/test/domTestHarness.ts',
    'src/testUtils/timingGuardrail.ts',
    'src/utils/__fixtures__/sample.json',
    'src/__fixtures__/sample.ts',
    'src/utils/clubFinances.test.ts',
    'src/components/AppHeader.test.tsx',
    'config/posthog-dashboards.json',
    'server/config.ts',
    'server/__fixtures__/sample.json',
    'server/runtimeBaselineParity.test.ts',
    'server.ts',
    'tests/python/test_mapper.py',
    'Dockerfile',
    'render.yaml',
    'requirements-fmsave.txt',
    'scripts/check-peer-deps-contract.mjs',
  ];
  for (const file of nonDeployablePaths) {
    assert.equal(
      isFrontendProductionPath(file),
      false,
      `Expected non-deployable path to be ignored: ${file}`,
    );
  }

  assert.deepEqual(
    shouldBuildForChangedFiles(['docs/release-process.md', 'src/App.tsx', 'Dockerfile']),
    {
      shouldBuild: true,
      matchedFiles: ['src/App.tsx'],
    },
  );
  assert.deepEqual(
    shouldBuildForChangedFiles(['docs/release-process.md', '.github/workflows/ci.yml']),
    {
      shouldBuild: false,
      matchedFiles: [],
    },
  );
  // Regression checks for commits d4f50110 (PR #899) and d024cd26 (PR #891)
  assert.deepEqual(
    shouldBuildForChangedFiles([
      'ROADMAP.md',
      'scripts/run-python-tests.py',
      'server/geminiService.test.ts',
      'src/services/fmSaveReader.test.ts',
      'src/testUtils/timingGuardrail.ts',
      'src/utils/leagueProjections.test.ts',
      'src/utils/r544ShellAndChatPerf.test.tsx',
      'src/utils/r605MentoringMapAndMarket.test.ts',
      'src/utils/shortlistAdviceEngine.test.ts',
      'tests/python/test_job_market_and_staff_market.py',
      'tests/python/test_r722_critical_stage_coverage.py',
    ]),
    {
      shouldBuild: false,
      matchedFiles: [],
    },
  );
  assert.deepEqual(
    shouldBuildForChangedFiles([
      'ROADMAP.md',
      'config/posthog-dashboards.json',
      'src/utils/posthogDashboards.test.ts',
    ]),
    {
      shouldBuild: false,
      matchedFiles: [],
    },
  );

  // 2. Branch gate checks (exit 0 on any non-main or unset branch without invoking git)
  for (const branch of ['feature/test', 'stitch/pr-assets', 'gh-readonly-queue/main/pr-1', '']) {
    let gitCalled = false;
    const decision = evaluateVercelIgnoreBuild({
      env: { VERCEL_GIT_COMMIT_REF: branch },
      runGitDiff: () => {
        gitCalled = true;
        return { status: 0, stdout: 'src/App.tsx\n', stderr: '', error: undefined };
      },
    });
    assert.equal(decision.exitCode, 0, `Expected branch "${branch}" to skip build`);
    assert.equal(gitCalled, false, `Expected branch "${branch}" to skip without calling git`);
  }

  // 3. Git error / shallow history fail-open checks
  const gitFailureDecision = evaluateVercelIgnoreBuild({
    env: { VERCEL_GIT_COMMIT_REF: 'main', VERCEL_GIT_PREVIOUS_SHA: 'deadbeef' },
    runGitDiff: () => ({
      status: 128,
      stdout: '',
      stderr: 'fatal: bad object deadbeef',
      error: undefined,
    }),
  });
  assert.equal(gitFailureDecision.exitCode, 1, 'Git non-zero exit must fail open (exit 1)');

  const spawnErrorDecision = evaluateVercelIgnoreBuild({
    env: { VERCEL_GIT_COMMIT_REF: 'main', VERCEL_GIT_PREVIOUS_SHA: 'deadbeef' },
    runGitDiff: () => ({
      status: null,
      stdout: '',
      stderr: '',
      error: new Error('spawnSync git ENOENT'),
    }),
  });
  assert.equal(spawnErrorDecision.exitCode, 1, 'Git spawn error must fail open (exit 1)');

  // 4. Missing or all-zero previous SHA falls back to HEAD^
  let capturedBaseRef = '';
  const fallbackDecision = evaluateVercelIgnoreBuild({
    env: {
      VERCEL_GIT_COMMIT_REF: 'main',
      VERCEL_GIT_PREVIOUS_SHA: '0000000000000000000000000000000000000000',
    },
    runGitDiff: (baseRef) => {
      capturedBaseRef = baseRef;
      return { status: 0, stdout: 'docs/release-process.md\n', stderr: '', error: undefined };
    },
  });
  assert.equal(capturedBaseRef, 'HEAD^');
  assert.equal(fallbackDecision.exitCode, 0);

  // 5. Real temporary git repository CLI checks (zero-dependency execution)
  const tempRepo = mkdtempSync(path.join(tmpdir(), 'fm27-vercel-ignore-'));
  try {
    const git = (args: string[]): string => {
      const res = spawnSync('git', args, { cwd: tempRepo, encoding: 'utf8' });
      assert.equal(res.status, 0, `git ${args.join(' ')} failed: ${res.stderr}`);
      return (res.stdout ?? '').trim();
    };

    git(['init', '-b', 'main']);
    git(['config', 'user.email', 'test@example.com']);
    git(['config', 'user.name', 'Test User']);

    // Initial single commit: missing previous SHA falls back to HEAD^ which does not exist -> fail open (1)
    mkdirSync(path.join(tempRepo, 'docs'), { recursive: true });
    writeFileSync(path.join(tempRepo, 'docs', 'notes.md'), '# Initial\n');
    git(['add', '.']);
    git(['commit', '-m', 'initial commit']);
    const sha1 = git(['rev-parse', 'HEAD']);

    const initialDeploy = spawnSync(process.execPath, [scriptPath], {
      cwd: tempRepo,
      env: { ...process.env, VERCEL_GIT_COMMIT_REF: 'main', VERCEL_GIT_PREVIOUS_SHA: '' },
      encoding: 'utf8',
    });
    assert.equal(
      initialDeploy.status,
      1,
      `Initial single-commit deploy with no previous SHA must fail open (1), got ${initialDeploy.status}`,
    );

    // Non-main branch via CLI -> skip (0)
    const nonMainCli = spawnSync(process.execPath, [scriptPath], {
      cwd: tempRepo,
      env: {
        ...process.env,
        VERCEL_GIT_COMMIT_REF: 'stitch/pr-assets',
        VERCEL_GIT_PREVIOUS_SHA: sha1,
      },
      encoding: 'utf8',
    });
    assert.equal(nonMainCli.status, 0, 'Non-main CLI invocation must exit 0');

    // Commit 2: docs + CI + test-only changes -> skip (0) both with explicit previous SHA and HEAD^ fallback
    mkdirSync(path.join(tempRepo, '.github', 'workflows'), { recursive: true });
    mkdirSync(path.join(tempRepo, 'src', 'utils'), { recursive: true });
    writeFileSync(path.join(tempRepo, 'docs', 'notes.md'), '# Updated docs\n');
    writeFileSync(path.join(tempRepo, '.github', 'workflows', 'ci.yml'), 'name: CI\n');
    writeFileSync(path.join(tempRepo, 'src', 'utils', 'sample.test.ts'), 'export {};\n');
    writeFileSync(path.join(tempRepo, 'Dockerfile'), 'FROM node:26-slim\n');
    git(['add', '.']);
    git(['commit', '-m', 'docs and ci only']);
    const sha2 = git(['rev-parse', 'HEAD']);

    const docsOnlyExplicit = spawnSync(process.execPath, [scriptPath], {
      cwd: tempRepo,
      env: { ...process.env, VERCEL_GIT_COMMIT_REF: 'main', VERCEL_GIT_PREVIOUS_SHA: sha1 },
      encoding: 'utf8',
    });
    assert.equal(docsOnlyExplicit.status, 0, 'Docs/CI/test-only diff on main must exit 0');

    const docsOnlyFallback = spawnSync(process.execPath, [scriptPath], {
      cwd: tempRepo,
      env: { ...process.env, VERCEL_GIT_COMMIT_REF: 'main', VERCEL_GIT_PREVIOUS_SHA: '' },
      encoding: 'utf8',
    });
    assert.equal(
      docsOnlyFallback.status,
      0,
      'Docs/CI/test-only diff with missing previous SHA must fall back to HEAD^ and exit 0',
    );

    // Commit 3: frontend production file changed -> build (1)
    writeFileSync(path.join(tempRepo, 'src', 'App.tsx'), 'export const App = () => null;\n');
    git(['add', '.']);
    git(['commit', '-m', 'update App.tsx']);

    const frontendChange = spawnSync(process.execPath, [scriptPath], {
      cwd: tempRepo,
      env: { ...process.env, VERCEL_GIT_COMMIT_REF: 'main', VERCEL_GIT_PREVIOUS_SHA: sha2 },
      encoding: 'utf8',
    });
    assert.equal(frontendChange.status, 1, 'Frontend production diff on main must exit 1');

    // Invalid previous SHA on main -> fail open (1)
    const invalidSha = spawnSync(process.execPath, [scriptPath], {
      cwd: tempRepo,
      env: {
        ...process.env,
        VERCEL_GIT_COMMIT_REF: 'main',
        VERCEL_GIT_PREVIOUS_SHA: '1111111111111111111111111111111111111111',
      },
      encoding: 'utf8',
    });
    assert.equal(invalidSha.status, 1, 'Unreadable previous SHA on main must fail open (exit 1)');
  } finally {
    rmSync(tempRepo, { recursive: true, force: true });
  }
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
    /^COPY\s+package-lock\.json\s+\.\//m,
    'Dockerfile must copy normalized lockfiles from manifest stage rather than raw package-lock.json',
  );
  const nonManifestStages = dockerfile.slice(dockerfile.indexOf('AS prod-deps'));
  assert.doesNotMatch(
    nonManifestStages,
    /^COPY\s+package\.json\s+package-lock\.json\s+\.\//m,
    'Dockerfile npm ci stages must copy normalized manifests from manifest rather than raw package.json and package-lock.json',
  );
  assert.match(
    dockerfile,
    /^COPY\s+--from=manifest\s+\/manifest\/package-lock\.prod\.json\s+\.\/package-lock\.json$/m,
    'Dockerfile prod-deps stage must copy normalized package-lock.prod.json from manifest',
  );
  assert.match(
    dockerfile,
    /^COPY\s+--from=manifest\s+\/manifest\/package-lock\.min\.json\s+\.\/package-lock\.json$/m,
    'Dockerfile builder stage must copy normalized package-lock.min.json from manifest',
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
  const injectCmd = 'npx --no-install @sentry/cli sourcemaps inject dist/assets';
  const stripCmd = "find dist -type f -name '*.map' -delete";
  const injectIndex = builderStage.indexOf(injectCmd);
  const stripIndex = builderStage.indexOf(stripCmd);
  assert.ok(
    injectIndex > buildIndex,
    'Dockerfile builder stage must inject Sentry debug IDs into dist/assets after npm run build',
  );
  assert.match(
    builderStage,
    /RUN npm run build && npm run build:server && if \[ -n "\$\{?VITE_SENTRY_DSN(?::-)?\}?" \]; then npx --no-install @sentry\/cli sourcemaps inject dist\/assets; fi && find dist -type f -name '\*\.map' -delete/,
    'Dockerfile builder stage must guard @sentry/cli sourcemaps inject dist/assets on non-empty VITE_SENTRY_DSN while always running build, build:server, and .map cleanup',
  );
  assert.ok(
    stripIndex > injectIndex,
    'Dockerfile builder stage must strip hidden .map files from dist/ after injecting Sentry debug IDs and before runtime packaging',
  );

  for (const secretName of ['GEMINI_API_KEY', 'HUB_ACCESS_TOKEN']) {
    assert.doesNotMatch(
      dockerfile,
      new RegExp(`^ARG\\s+${secretName}\\b`, 'm'),
      `Dockerfile must never declare private secret ${secretName} as a build ARG`,
    );
  }
});

test('Dockerfile uses python-runtime for builder compaction, slims runtime copies, strips p.version from package.min.json, uses BuildKit npm cache mounts, and vite.config.ts gates hidden sourcemaps on VITE_SENTRY_DSN', () => {
  const dockerfile = read('Dockerfile');

  assert.match(
    dockerfile,
    /^# syntax=docker\/dockerfile:1\r?\n/,
    'Dockerfile must declare # syntax=docker/dockerfile:1 at the top for BuildKit mounts',
  );

  const manifestStageMatch = dockerfile.match(
    /^FROM\s+node:26-slim\s+AS\s+manifest$([\s\S]*?)^FROM\s+node:26-slim\s+AS\s+prod-deps$/m,
  );
  assert.ok(manifestStageMatch, 'Dockerfile must define a manifest stage before prod-deps');
  const manifestStage = manifestStageMatch[1];
  assert.match(
    manifestStage,
    /^COPY\s+package\.json\s+package-lock\.json\s+\.\//m,
    'Dockerfile manifest stage must copy both package.json and package-lock.json',
  );
  assert.doesNotMatch(
    manifestStage,
    /\bp\.version\b/,
    'Dockerfile manifest stage must omit p.version from package.min.json so version bumps do not bust npm ci caches',
  );
  assert.match(
    manifestStage,
    /version:\s*['"]0\.0\.0['"]/,
    'Dockerfile manifest stage must write a static 0.0.0 version placeholder into package.min.json',
  );
  assert.match(
    manifestStage,
    /package\.prod\.json/,
    'Dockerfile manifest stage must emit package.prod.json without devDependencies',
  );
  assert.match(
    manifestStage,
    /package-lock\.min\.json/,
    'Dockerfile manifest stage must emit normalized package-lock.min.json',
  );
  assert.match(
    manifestStage,
    /package-lock\.prod\.json/,
    'Dockerfile manifest stage must emit filtered package-lock.prod.json',
  );
  assert.match(
    manifestStage,
    /entry\.dev\s*===\s*true/,
    'Dockerfile manifest stage must filter only strict dev === true entries so devOptional packages remain intact',
  );

  const prodDepsStageMatch = dockerfile.match(
    /^FROM\s+node:26-slim\s+AS\s+prod-deps$([\s\S]*?)^FROM\s+node:26-slim\s+AS\s+python-runtime$/m,
  );
  assert.ok(prodDepsStageMatch, 'Dockerfile must define prod-deps before python-runtime');
  assert.match(
    prodDepsStageMatch[1],
    /^COPY\s+--from=manifest\s+\/manifest\/package-lock\.prod\.json\s+\.\/package-lock\.json$/m,
    'Dockerfile prod-deps stage must copy package-lock.prod.json from manifest',
  );
  assert.match(
    prodDepsStageMatch[1],
    /^COPY\s+--from=manifest\s+\/manifest\/package\.prod\.json\s+\.\/package\.json$/m,
    'Dockerfile prod-deps stage must copy package.prod.json from manifest',
  );
  assert.match(
    prodDepsStageMatch[1],
    /RUN\s+--mount=type=cache,target=\/root\/\.npm\s+npm\s+ci\s+--omit=dev\s+--ignore-scripts\b/,
    'Dockerfile prod-deps stage must use a BuildKit /root/.npm cache mount for npm ci',
  );

  const pythonRuntimeStageMatch = dockerfile.match(
    /^FROM\s+node:26-slim\s+AS\s+python-runtime$([\s\S]*?)^FROM\s+node:26-slim\s+AS\s+builder$/m,
  );
  assert.ok(
    pythonRuntimeStageMatch,
    'Dockerfile must define a node:26-slim python-runtime stage before builder',
  );
  const pythonRuntimeStage = pythonRuntimeStageMatch[1];
  assert.match(
    pythonRuntimeStage,
    /--mount=from=uv-bin,source=\/uv,target=\/usr\/local\/bin\/uv\b/,
    'Dockerfile python-runtime stage must mount uv from uv-bin',
  );
  assert.match(
    pythonRuntimeStage,
    /--mount=type=cache,target=\/root\/\.cache\/uv\b/,
    'Dockerfile python-runtime stage must use a BuildKit cache mount for /root/.cache/uv',
  );
  assert.match(
    pythonRuntimeStage,
    /uv\s+venv\s+\/opt\/fmsave-venv\s+--python\s+3\.14\b/,
    'Dockerfile python-runtime stage must create /opt/fmsave-venv with Python 3.14',
  );
  assert.match(
    pythonRuntimeStage,
    /chmod\s+-R\s+a\+rX\s+\/opt\/uv-python\s+\/opt\/fmsave-venv\b/,
    'Dockerfile python-runtime stage must keep /opt/uv-python and /opt/fmsave-venv world-readable/executable for non-root USER node',
  );

  const builderStageMatch = dockerfile.match(
    /^FROM\s+node:26-slim\s+AS\s+builder$([\s\S]*?)^FROM\s+node:26-slim\s+AS\s+runtime$/m,
  );
  assert.ok(builderStageMatch, 'Dockerfile must define builder before runtime');
  const builderStage = builderStageMatch[1];
  assert.match(
    builderStage,
    /RUN\s+--mount=type=cache,target=\/root\/\.npm\s+npm\s+ci\s+--ignore-scripts\b/,
    'Dockerfile builder stage must use a BuildKit /root/.npm cache mount for npm ci',
  );

  const npmCiIndex = builderStage.indexOf('npm ci --ignore-scripts');
  assert.ok(npmCiIndex > -1, 'Dockerfile builder stage must execute npm ci --ignore-scripts');
  const beforeNpmCi = builderStage.slice(0, npmCiIndex);
  assert.match(
    beforeNpmCi,
    /^COPY\s+--from=python-runtime\s+\/opt\/uv-python\s+\/opt\/uv-python$/m,
    'Dockerfile builder stage must copy /opt/uv-python from python-runtime before npm ci so lockfile changes keep Python layers cached',
  );
  assert.match(
    beforeNpmCi,
    /^COPY\s+--from=python-runtime\s+\/opt\/fmsave-venv\s+\/opt\/fmsave-venv$/m,
    'Dockerfile builder stage must copy /opt/fmsave-venv from python-runtime before npm ci so lockfile changes keep Python layers cached',
  );
  assert.match(
    beforeNpmCi,
    /^ENV\s+PATH=["']?\/opt\/fmsave-venv\/bin:\$\{?PATH\}?["']?$/m,
    'Dockerfile builder stage must put /opt/fmsave-venv/bin on PATH before npm ci and npm run build',
  );
  assert.match(
    beforeNpmCi,
    /^COPY\s+--from=manifest\s+\/manifest\/package-lock\.min\.json\s+\.\/package-lock\.json$/m,
    'Dockerfile builder stage must copy package-lock.min.json from manifest before npm ci',
  );
  assert.match(
    beforeNpmCi,
    /^COPY\s+--from=manifest\s+\/manifest\/package\.min\.json\s+\.\/package\.json$/m,
    'Dockerfile builder stage must copy package.min.json from manifest before npm ci',
  );
  const envPathIndex = beforeNpmCi.search(
    /^ENV\s+PATH=["']?\/opt\/fmsave-venv\/bin:\$\{?PATH\}?["']?$/m,
  );
  const manifestCopyIndex = beforeNpmCi.search(
    /^COPY\s+--from=manifest\s+\/manifest\/package-lock\.min\.json\s+\.\/package-lock\.json$/m,
  );
  assert.ok(
    envPathIndex > -1 && manifestCopyIndex > envPathIndex,
    'Dockerfile builder stage must place python-runtime copies and PATH ahead of manifest lockfile copies',
  );

  const buildIndex = builderStage.indexOf('RUN npm run build');
  assert.ok(buildIndex > -1, 'Dockerfile builder stage must execute RUN npm run build');
  const beforeBuild = builderStage.slice(0, buildIndex);
  assert.match(
    beforeBuild,
    /^COPY\s+--from=python-runtime\s+\/opt\/uv-python\s+\/opt\/uv-python$/m,
    'Dockerfile builder stage must copy /opt/uv-python from python-runtime before npm run build',
  );
  assert.match(
    beforeBuild,
    /^COPY\s+--from=python-runtime\s+\/opt\/fmsave-venv\s+\/opt\/fmsave-venv$/m,
    'Dockerfile builder stage must copy /opt/fmsave-venv from python-runtime before npm run build',
  );
  assert.match(
    beforeBuild,
    /^ENV\s+PATH=["']?\/opt\/fmsave-venv\/bin:\$\{?PATH\}?["']?$/m,
    'Dockerfile builder stage must put /opt/fmsave-venv/bin on PATH before npm run build so Vite compacts dist/*.py',
  );

  const runtimeStageMatch = dockerfile.match(/^FROM\s+node:26-slim\s+AS\s+runtime$([\s\S]*)$/m);
  assert.ok(runtimeStageMatch, 'Dockerfile must define a runtime stage');
  const runtimeStage = runtimeStageMatch[1];
  assert.doesNotMatch(
    runtimeStage,
    /\/usr\/local\/bin\/uv\b/,
    'Dockerfile runtime stage must not include /usr/local/bin/uv',
  );
  assert.match(
    runtimeStage,
    /^COPY\s+--from=python-runtime\s+\/opt\/uv-python\s+\/opt\/uv-python$/m,
    'Dockerfile runtime stage must copy /opt/uv-python from python-runtime',
  );
  assert.match(
    runtimeStage,
    /^COPY\s+--from=python-runtime\s+\/opt\/fmsave-venv\s+\/opt\/fmsave-venv$/m,
    'Dockerfile runtime stage must copy /opt/fmsave-venv from python-runtime',
  );
  assert.match(
    runtimeStage,
    /^COPY\s+--from=builder\s+--chown=node:node\s+\/app\/public\/\*\.py\s+\.\/public\/$/m,
    'Dockerfile runtime stage must copy only public/*.py from builder',
  );
  assert.doesNotMatch(
    runtimeStage,
    /^COPY\s+--from=builder\s+--chown=node:node\s+\/app\/public\s+\.\/public$/m,
    'Dockerfile runtime stage must not copy all of public/',
  );

  const viteConfig = read('vite.config.ts');
  assert.match(
    viteConfig,
    /sourcemap:\s*\n?\s*mode\s*===\s*['"]production['"]\s*&&\s*Boolean\(process\.env\.VITE_SENTRY_DSN\?\.trim\(\)\)\s*\?\s*['"]hidden['"]\s*:\s*false/,
    'vite.config.ts must gate hidden production sourcemaps on a non-empty VITE_SENTRY_DSN',
  );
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

test('render.yaml declares buildFilter.ignoredPaths for non-runtime paths while keeping render.yaml synced', async () => {
  const {
    FRONTEND_NON_PRODUCTION_SRC_PREFIXES,
    FRONTEND_NON_PRODUCTION_SRC_SEGMENTS,
    isFrontendProductionPath,
  } = await import('../scripts/vercel-ignore-build.mjs');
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

  const expectedNonRuntimeRootFiles = [
    '.oxlintrc.json',
    '.prettierignore',
    '.prettierrc.json',
    '.git-blame-ignore-revs',
    '.antigravityignore',
    '.geminiignore',
    '.env.example',
    'skills-lock.json',
    'requirements-fmsave.txt',
  ];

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
    'config/**',
    'src/test/**',
    'src/testUtils/**',
    'src/utils/__fixtures__/**',
    'server/__fixtures__/**',
    '**/*.test.ts',
    '**/*.test.tsx',
    '**/*.md',
    'vercel.json',
    ...expectedNonRuntimeRootFiles,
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

  const dockerignoreLines = read('.dockerignore')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'));

  const expectedNonRuntimeDirectories = [
    'src/test',
    'src/testUtils',
    'src/utils/__fixtures__',
    'server/__fixtures__',
    'config',
  ];
  for (const dirEntry of expectedNonRuntimeDirectories) {
    assert.ok(
      dockerignoreLines.includes(dirEntry),
      `.dockerignore must exclude non-runtime directory ${dirEntry}`,
    );
  }

  for (const rootFile of expectedNonRuntimeRootFiles) {
    assert.ok(
      dockerignoreLines.includes(rootFile),
      `.dockerignore must exclude non-runtime root file ${rootFile}`,
    );
  }

  // Cross-surface CD filter parity: Render, Docker, and Vercel must all exclude
  // src/testUtils, config, and fixture paths.
  assert.ok(
    FRONTEND_NON_PRODUCTION_SRC_PREFIXES.includes('src/testUtils/'),
    'scripts/vercel-ignore-build.mjs must exclude src/testUtils/ in FRONTEND_NON_PRODUCTION_SRC_PREFIXES',
  );
  assert.ok(
    FRONTEND_NON_PRODUCTION_SRC_SEGMENTS.includes('/__fixtures__/'),
    'scripts/vercel-ignore-build.mjs must exclude /__fixtures__/ in FRONTEND_NON_PRODUCTION_SRC_SEGMENTS',
  );
  for (const samplePath of [
    'src/testUtils/timingGuardrail.ts',
    'config/posthog-dashboards.json',
    'src/utils/__fixtures__/sample.json',
    'server/__fixtures__/sample.json',
  ]) {
    assert.equal(
      isFrontendProductionPath(samplePath),
      false,
      `scripts/vercel-ignore-build.mjs must exclude non-runtime path ${samplePath}`,
    );
  }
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
    mkdirSync(path.join(tempRoot, '.github', 'actions', 'setup-node-deps'), { recursive: true });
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
        rel: '.github/actions/setup-node-deps/action.yml',
        content:
          'runs:\n  using: composite\n  steps:\n    - shell: bash\n      run: npm ci --legacy-peer-deps\n',
        expectedLine: 5,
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
      {
        rel: 'vercel.json',
        content:
          '{\n  "installCommand": "npm install --legacy-peer-deps",\n  "ignoreCommand": "node scripts/vercel-ignore-build.mjs"\n}\n',
        expectedLine: 2,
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

    // vercel.json missing installCommand or ignoreCommand must also fail the contract
    const vercelTarget = path.join(tempRoot, 'vercel.json');
    writeFileSync(
      vercelTarget,
      JSON.stringify({ git: { deploymentEnabled: { '**': false, main: true } } }, null, 2),
    );
    const missingVercelGuardrails = spawnSync(process.execPath, [scriptPath], {
      cwd: tempRoot,
      encoding: 'utf8',
    });
    assert.notEqual(
      missingVercelGuardrails.status,
      0,
      'check-peer-deps-contract must fail when vercel.json omits installCommand or ignoreCommand',
    );
    assert.match(missingVercelGuardrails.stderr, /vercel-install-command/);
    assert.match(missingVercelGuardrails.stderr, /vercel-ignore-command/);
    rmSync(vercelTarget);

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

test('R508: verify-gate.mjs parses --browser=ci, deduplicates --browser=ui, compiles public+scripts Python files, and surfaces spawnSync errors', async () => {
  const { buildBrowserSteps, collectPythonFiles, parseArgs, runSyncStep } =
    await import('../scripts/verify-gate.mjs');

  // 1. parseArgs accepts all valid modes including ci and rejects invalid ones
  assert.deepEqual(parseArgs(['node', 'scripts/verify-gate.mjs']), {
    browser: 'none',
    save: null,
    help: false,
  });
  assert.deepEqual(parseArgs(['node', 'scripts/verify-gate.mjs', '--browser=ci']), {
    browser: 'ci',
    save: null,
    help: false,
  });
  assert.throws(
    () => parseArgs(['node', 'scripts/verify-gate.mjs', '--browser=invalid']),
    /Invalid --browser=invalid/,
  );

  // 2. collectPythonFiles includes both public/*.py and scripts/*.py
  const pyFiles = collectPythonFiles(REPO_ROOT).map((p: string) => p.replace(/\\/g, '/'));
  assert.ok(pyFiles.includes('public/fm-save-mapper.py'), 'must include public/fm-save-mapper.py');
  assert.ok(
    pyFiles.includes('scripts/real-save-manifest.py'),
    'must include scripts/real-save-manifest.py',
  );
  assert.ok(
    pyFiles.includes('scripts/run-python-tests.py'),
    'must include scripts/run-python-tests.py',
  );

  // 3. --browser=ui without a save runs ui:audit once (seeded), never twice
  const uiNoSave = buildBrowserSteps('ui', null);
  const uiAuditStepsNoSave = uiNoSave.filter((s: { args: string[] }) => s.args[1] === 'ui:audit');
  assert.equal(
    uiAuditStepsNoSave.length,
    1,
    '--browser=ui without a save must queue ui:audit exactly once',
  );
  assert.deepEqual(uiAuditStepsNoSave[0].args, ['run', 'ui:audit', '--', '--seed=builtin']);
  assert.ok(
    uiNoSave.some(
      (s: { args: string[] }) =>
        JSON.stringify(s.args) === JSON.stringify(['run', 'a11y:audit', '--', '--seed=builtin']),
    ),
    '--browser=ui without a save must queue seeded a11y:audit',
  );
  assert.ok(
    uiNoSave.some(
      (s: { args: string[] }) =>
        JSON.stringify(s.args) === JSON.stringify(['run', 'device:matrix', '--', '--seed=builtin']),
    ),
    '--browser=ui without a save must queue seeded device:matrix',
  );

  // 4. --browser=ui with a save runs unseeded ui:audit once plus real-save checks
  const uiWithSave = buildBrowserSteps('ui', '/tmp/test.fm');
  const uiAuditStepsWithSave = uiWithSave.filter(
    (s: { args: string[] }) => s.args[1] === 'ui:audit',
  );
  assert.equal(
    uiAuditStepsWithSave.length,
    1,
    '--browser=ui with a save must queue unseeded ui:audit once',
  );
  assert.deepEqual(uiAuditStepsWithSave[0].args, ['run', 'ui:audit']);
  assert.ok(
    uiWithSave.some(
      (s: { args: string[] }) =>
        JSON.stringify(s.args) === JSON.stringify(['run', 'device:matrix', '--', '--seed=builtin']),
    ),
    '--browser=ui with a save must queue seeded device:matrix',
  );
  assert.ok(uiWithSave.some((s: { args: string[] }) => s.args[1] === 'sanity:check'));
  assert.ok(uiWithSave.some((s: { args: string[] }) => s.args[1] === 'mobile:gate'));

  // 5. --browser=ci matches PR CI suite order and ignores any local savePath
  const ciSteps = buildBrowserSteps('ci', '/tmp/ignored.fm');
  assert.deepEqual(
    ciSteps.map((s: { args: string[] }) => s.args),
    [
      ['run', 'e2e:seeded'],
      ['run', 'a11y:audit', '--', '--seed=builtin'],
      ['run', 'ui:audit', '--', '--seed=builtin'],
      ['run', 'device:matrix', '--', '--seed=builtin'],
    ],
  );

  // 6. runSyncStep logs result.error on ENOENT/ENOBUFS and result.signal on signal termination
  const errorLines: string[] = [];
  let exitCode: number | null = null;
  runSyncStep(1, 15, 'missing binary', 'nonexistent-bin', [], undefined, {
    spawnSyncImpl: () => ({
      status: null,
      signal: null,
      stdout: '',
      stderr: '',
      error: new Error('spawnSync nonexistent-bin ENOENT'),
    }),
    exitImpl: (code: number) => {
      exitCode = code;
    },
    errorImpl: (...parts: unknown[]) => {
      errorLines.push(parts.map(String).join(' '));
    },
    logImpl: () => {},
  });
  assert.equal(exitCode, 1, 'spawnSync error must exit non-zero');
  assert.match(
    errorLines.join('\n'),
    /ENOENT/,
    'runSyncStep must surface result.error.message on spawn failure',
  );

  const signalLines: string[] = [];
  let signalExitCode: number | null = null;
  runSyncStep(2, 15, 'killed step', 'node', ['-e', ''], undefined, {
    spawnSyncImpl: () => ({
      status: null,
      signal: 'SIGKILL',
      stdout: '',
      stderr: '',
      error: undefined,
    }),
    exitImpl: (code: number) => {
      signalExitCode = code;
    },
    errorImpl: (...parts: unknown[]) => {
      signalLines.push(parts.map(String).join(' '));
    },
    logImpl: () => {},
  });
  assert.equal(signalExitCode, 1, 'signal termination must exit non-zero');
  assert.match(
    signalLines.join('\n'),
    /SIGKILL/,
    'runSyncStep must surface result.signal when terminated by signal',
  );
});

test('R508: verify-gate runs 18 offline steps, workflows deduplicate licenses:check and smoke:analyst-eval, and lint/format cover wired skill scripts', () => {
  const verifyGate = read('scripts/verify-gate.mjs');
  assert.match(
    verifyGate,
    /const totalSteps = 18 \+ browserSteps\.length;/,
    'verify-gate.mjs must count 18 unconditional offline steps',
  );
  assert.match(verifyGate, /'check:typography'/);
  assert.match(verifyGate, /'check:test-determinism'/);
  assert.match(verifyGate, /'check:app-map'/);
  assert.match(verifyGate, /'licenses:check'/);
  assert.match(verifyGate, /'smoke:analyst-eval'/);

  const ci = read('.github/workflows/ci.yml');
  const [, afterVerify = ''] = ci.split(/^  verify:\s*$/m);
  const verifyJob = afterVerify.split(/^  [a-z0-9-]+:\s*$/m)[0];
  assert.match(verifyJob, /npm run verify:gate/);
  assert.match(verifyJob, /npm run audit:security/);
  assert.doesNotMatch(
    verifyJob,
    /npm run licenses:check/,
    'ci.yml verify job must not duplicate licenses:check outside verify:gate',
  );
  assert.doesNotMatch(
    verifyJob,
    /npm run smoke:analyst-eval/,
    'ci.yml verify job must not duplicate smoke:analyst-eval outside verify:gate',
  );

  const release = read('.github/workflows/release.yml');
  const [, afterBuildVerify = ''] = release.split(/^  build-and-verify:\s*$/m);
  const buildVerifyJob = afterBuildVerify.split(/^  [a-z0-9-]+:\s*$/m)[0];
  assert.match(buildVerifyJob, /run:\s*npm run verify:gate\s*$/m);
  assert.doesNotMatch(
    buildVerifyJob,
    /--browser=browser-e2e/,
    'release.yml build-and-verify must run offline verify:gate (e2e-seeded runs in parallel browser-audits)',
  );
  assert.match(buildVerifyJob, /npm run audit:security/);
  assert.doesNotMatch(
    buildVerifyJob,
    /npm run licenses:check/,
    'release.yml build-and-verify must not duplicate licenses:check outside verify:gate',
  );
  assert.doesNotMatch(
    buildVerifyJob,
    /npm run smoke:analyst-eval/,
    'release.yml build-and-verify must not duplicate smoke:analyst-eval outside verify:gate',
  );

  // Lint & Prettier cover all evals/ modules and the 3 wired .agents/skills/*/scripts/*.mjs scripts
  const pkg = JSON.parse(read('package.json')) as { scripts: Record<string, string> };
  assert.equal(pkg.scripts['check:typography'], 'node scripts/check-typography.mjs');
  assert.match(pkg.scripts['lint:code'], /\bevals\b/);
  assert.ok(
    pkg.scripts['format:check'].includes('"evals/**/*.mjs"'),
    'format:check must include "evals/**/*.mjs"',
  );
  assert.ok(
    pkg.scripts['format:write'].includes('"evals/**/*.mjs"'),
    'format:write must include "evals/**/*.mjs"',
  );
  const skillScripts = [
    '.agents/skills/fm27-mobile-ux-audit/scripts/mobile-ux-audit.mjs',
    '.agents/skills/fm27-bug-hunt/scripts/bug-hunt-walk.mjs',
    '.agents/skills/fm27-improvement-radar/scripts/improvement-radar.mjs',
  ];
  for (const scriptPath of skillScripts) {
    assert.ok(
      pkg.scripts['lint:code'].includes(scriptPath),
      `lint:code must include ${scriptPath}`,
    );
    assert.ok(
      pkg.scripts['format:check'].includes(scriptPath),
      `format:check must include ${scriptPath}`,
    );
    assert.ok(
      pkg.scripts['format:write'].includes(scriptPath),
      `format:write must include ${scriptPath}`,
    );
  }

  const oxlintrc = JSON.parse(read('.oxlintrc.json')) as { ignorePatterns: string[] };
  assert.ok(
    oxlintrc.ignorePatterns.includes('!.agents/skills/*/scripts/*.mjs'),
    '.oxlintrc.json must un-ignore .agents/skills/*/scripts/*.mjs',
  );
  assert.ok(
    oxlintrc.ignorePatterns.includes('.agents_tmp/**'),
    '.oxlintrc.json must keep .agents_tmp/** ignored',
  );

  const prettierignore = read('.prettierignore');
  assert.match(prettierignore, /^!\.agents\/skills\/\*\/scripts\/\*\.mjs$/m);
  assert.match(prettierignore, /^\.agents_tmp\/$/m);

  // docs/release-process.md parity
  const releaseDoc = read('docs/release-process.md');
  assert.match(releaseDoc, /all 18 non-browser checks/);
  assert.match(releaseDoc, /check:typography/);
  assert.match(releaseDoc, /check:test-determinism/);
  assert.match(releaseDoc, /check:app-map/);
  assert.match(releaseDoc, /--browser=ci/);
  assert.match(releaseDoc, /browser-audits/);
  assert.match(releaseDoc, /public\/fm-save-worker\.js/);
  assert.match(releaseDoc, /evals\/\*\*\/\*\.mjs/);
  assert.match(releaseDoc, /\.github\/actions\/\*\*\/action\.\{yml,yaml\}/);
  assert.match(releaseDoc, /docs\/app-map\.md/);
  assert.match(releaseDoc, /docs\/navigation-ia\.md/);
  assert.match(releaseDoc, /config\/fmsave-release\.json/);
  assert.match(releaseDoc, /src\/utils\/decoderVersion\.ts/);
  assert.match(releaseDoc, /src\/data\/fm27PatchVersion\.ts/);
  assert.match(releaseDoc, /src\/components\/\*\*\/\*\.tsx/);
  assert.match(releaseDoc, /py_compile public\/\*\.py scripts\/\*\.py/);
});

test('R563: Sentry release IDs standardize on 12-char lowercase commit SHAs and CI/release workflows upload and strip hidden source maps', () => {
  const ci = read('.github/workflows/ci.yml');
  const [, afterSentryJob = ''] = ci.split(/^  sentry-sourcemaps:\s*$/m);
  assert.ok(afterSentryJob.length > 0, 'ci.yml must define the sentry-sourcemaps job');
  const sentryJob = afterSentryJob.split(/^  [a-z0-9-]+:\s*$/m)[0];

  assert.match(
    sentryJob,
    /if:\s*\$\{\{\s*\(github\.event_name == 'push' \|\| github\.event_name == 'workflow_dispatch'\) && github\.ref == 'refs\/heads\/main'\s*\}\}/,
    'ci.yml sentry-sourcemaps job must run on push or workflow_dispatch targeting refs/heads/main (never fork PRs)',
  );
  assert.doesNotMatch(
    sentryJob,
    /github\.event_name\s*==\s*'pull_request'/,
    'ci.yml sentry-sourcemaps job must never run on pull_request events',
  );
  assert.match(
    sentryJob,
    /SENTRY_AUTH_TOKEN.*SENTRY_ORG.*SENTRY_PROJECT/s,
    'ci.yml sentry-sourcemaps job must check SENTRY_AUTH_TOKEN, SENTRY_ORG, and SENTRY_PROJECT secrets',
  );
  assert.match(
    sentryJob,
    /fetch-depth:\s*0/,
    'ci.yml sentry-sourcemaps needs full git history for set-commits',
  );
  assert.match(sentryJob, /GITHUB_SHA:\s*\$\{\{\s*github\.sha\s*\}\}/);
  for (const viteVar of [
    'VITE_POSTHOG_KEY',
    'VITE_POSTHOG_HOST',
    'VITE_SENTRY_DSN',
    'VITE_SENTRY_RELEASE',
    'VITE_APP_VERSION',
  ]) {
    assert.match(
      sentryJob,
      new RegExp(
        `${viteVar}:\\s*\\$\\{\\{\\s*vars\\.${viteVar}\\s*\\|\\|\\s*secrets\\.${viteVar}\\s*\\}\\}`,
      ),
      `ci.yml sentry-sourcemaps build step must forward configured ${viteVar} so chunks match Render builds`,
    );
  }
  assert.match(sentryJob, /npm run build/);
  assert.match(
    sentryJob,
    /RELEASE_ID="\$\(printf '%s' "\$COMMIT_SHA" \| tr '\[:upper:\]' '\[:lower:\]' \| cut -c1-12\)"/,
  );
  assert.match(sentryJob, /@sentry\/cli sourcemaps inject dist\/assets/);
  assert.match(
    sentryJob,
    /@sentry\/cli sourcemaps upload --release "\$RELEASE_ID" --url-prefix '~\/assets' dist\/assets/,
  );
  assert.match(sentryJob, /@sentry\/cli releases set-commits "\$RELEASE_ID" --auto/);
  assert.match(sentryJob, /@sentry\/cli releases finalize "\$RELEASE_ID"/);
  assert.match(sentryJob, /@sentry\/cli releases deploys "\$RELEASE_ID" new -e production/);
  assert.match(sentryJob, /find dist -type f -name '\*\.map' -delete/);

  const release = read('.github/workflows/release.yml');
  assert.doesNotMatch(
    release,
    /RELEASE_ID="\$\{RELEASE_TAG:/,
    'release.yml must upload source maps under 12-char lowercase commit SHA, not RELEASE_TAG',
  );
  const releasePackageIdx = release.indexOf('Package deterministic release archive and checksums');
  const releaseInjectIdx = release.indexOf('@sentry/cli sourcemaps inject dist/assets');
  assert.ok(
    releasePackageIdx > -1 && releaseInjectIdx > releasePackageIdx,
    'release.yml must package the deterministic release tarball and SHA256SUMS.txt before injecting Sentry debug IDs',
  );
  const [, afterReleaseSentryStep = ''] = release.split(
    /^      - name: Upload hidden source maps to Sentry \(when configured\)\s*$/m,
  );
  assert.ok(
    afterReleaseSentryStep.length > 0,
    'release.yml must define the Upload hidden source maps to Sentry (when configured) step',
  );
  const releaseSentryStep = afterReleaseSentryStep.split(/^      - name: /m)[0];
  assert.match(
    releaseSentryStep,
    /GITHUB_SHA:\s*\$\{\{\s*github\.sha\s*\}\}/,
    'release.yml Sentry upload step must forward GITHUB_SHA for commit-SHA release resolution',
  );
  for (const viteVar of [
    'VITE_POSTHOG_KEY',
    'VITE_POSTHOG_HOST',
    'VITE_SENTRY_DSN',
    'VITE_SENTRY_RELEASE',
    'VITE_APP_VERSION',
  ]) {
    assert.match(
      releaseSentryStep,
      new RegExp(
        `${viteVar}:\\s*\\$\\{\\{\\s*vars\\.${viteVar}\\s*\\|\\|\\s*secrets\\.${viteVar}\\s*\\}\\}`,
      ),
      `release.yml Sentry upload step must forward configured ${viteVar} so rebuilt chunks match Render builds`,
    );
  }
  assert.match(
    releaseSentryStep,
    /trap\s+\S+\s+EXIT/,
    'release.yml Sentry upload step must register an EXIT trap to strip hidden .map files even on mid-step failure',
  );
  assert.match(
    releaseSentryStep,
    /find dist -type f -name '\*\.map' -delete/,
    'release.yml Sentry upload step must strip hidden .map files in its cleanup trap',
  );
  assert.match(
    releaseSentryStep,
    /npm run build/,
    'release.yml Sentry upload step must run an isolated npm run build when Sentry secrets are configured',
  );
  assert.match(
    releaseSentryStep,
    /RELEASE_ID="\$\(printf '%s' "\$COMMIT_SHA" \| tr '\[:upper:\]' '\[:lower:\]' \| cut -c1-12\)"/,
  );
  assert.match(releaseSentryStep, /@sentry\/cli sourcemaps inject dist\/assets/);
  assert.match(
    releaseSentryStep,
    /@sentry\/cli sourcemaps upload --release "\$RELEASE_ID" --url-prefix '~\/assets' dist\/assets/,
  );
  assert.match(release, /find dist -type f -name '\*\.map' -delete/);

  const viteConfig = read('vite.config.ts');
  const commitIdx = viteConfig.indexOf('process.env.RENDER_GIT_COMMIT');
  const appVersionIdx = viteConfig.indexOf(
    'process.env.VITE_APP_VERSION',
    viteConfig.indexOf('const resolvedRelease'),
  );
  assert.ok(
    commitIdx > -1 && appVersionIdx > commitIdx,
    'vite.config.ts must prefer platform commit SHAs over VITE_APP_VERSION',
  );
});

test('R569: dist-server is excluded from static analysis/formatting and verify-gate, CI, and release build and boot dist-server/server.mjs', () => {
  const tsconfig = JSON.parse(read('tsconfig.json')) as { exclude?: string[] };
  assert.ok(
    tsconfig.exclude?.includes('dist-server'),
    'tsconfig.json exclude must include dist-server',
  );

  const oxlintrc = JSON.parse(read('.oxlintrc.json')) as { ignorePatterns?: string[] };
  assert.ok(
    oxlintrc.ignorePatterns?.includes('dist-server/**'),
    '.oxlintrc.json ignorePatterns must include dist-server/**',
  );

  const prettierignore = read('.prettierignore');
  assert.match(prettierignore, /^dist-server\/$/m, '.prettierignore must exclude dist-server/');

  const pkg = JSON.parse(read('package.json')) as { scripts: Record<string, string> };
  assert.equal(pkg.scripts.dev, 'tsx server.ts', 'package.json dev script must remain on tsx');
  assert.equal(
    pkg.scripts.start,
    'node --import tsx server.ts',
    'package.json start script must remain on tsx',
  );

  const verifyGate = read('scripts/verify-gate.mjs');
  assert.match(
    verifyGate,
    /const totalSteps = 18 \+ browserSteps\.length;/,
    'verify-gate.mjs must count 18 unconditional offline steps',
  );
  const buildIdx = verifyGate.indexOf("['run', 'build']");
  const buildServerIdx = verifyGate.indexOf("['run', 'build:server']");
  const verifyBundleIdx = verifyGate.indexOf("['run', 'verify:bundle']");
  assert.ok(
    buildIdx > -1 && buildServerIdx > buildIdx && verifyBundleIdx > buildServerIdx,
    'verify-gate.mjs must run npm run build:server right after npm run build and before verify:bundle',
  );
  const [, afterStartProd = ''] = verifyGate.split('async function startProductionServer()');
  const startProdBody = afterStartProd.split('\nfunction ')[0];
  assert.match(
    startProdBody,
    /spawn\('node',\s*\['dist-server\/server\.mjs'\]/,
    'startProductionServer in verify-gate.mjs must spawn node dist-server/server.mjs',
  );
  assert.doesNotMatch(
    startProdBody,
    /\btsx\b/,
    'startProductionServer in verify-gate.mjs must not use tsx',
  );

  const ci = read('.github/workflows/ci.yml');
  const [, afterCiBuildBundle = ''] = ci.split(/^  build-browser-bundle:\s*$/m);
  const ciBuildBundleJob = afterCiBuildBundle.split(/^  [a-z0-9-]+:\s*$/m)[0];
  assert.match(
    ciBuildBundleJob,
    /run:\s*npm run build && npm run build:server/m,
    'ci.yml build-browser-bundle must run npm run build && npm run build:server once',
  );
  const [, afterBrowserSuite = ''] = ci.split(/^  browser-suite:\s*$/m);
  const browserSuiteJob = afterBrowserSuite.split(/^  [a-z0-9-]+:\s*$/m)[0];
  assert.doesNotMatch(
    browserSuiteJob,
    /run:\s*npm run build && npm run build:server/m,
    'ci.yml browser-suite must reuse shared build-browser-bundle artifact instead of rebuilding per leg',
  );
  assert.match(
    browserSuiteJob,
    /node scripts\/with-prod-server\.mjs/,
    'ci.yml browser-suite must boot production server via scripts/with-prod-server.mjs',
  );
  assert.doesNotMatch(
    browserSuiteJob,
    /\btsx\b/,
    'ci.yml browser-suite must not reference tsx when booting production server',
  );

  const release = read('.github/workflows/release.yml');
  const [, afterReleaseBuildBundle = ''] = release.split(/^  build-browser-bundle:\s*$/m);
  const releaseBuildBundleJob = afterReleaseBuildBundle.split(/^  [a-z0-9-]+:\s*$/m)[0];
  assert.match(
    releaseBuildBundleJob,
    /run:\s*npm run build && npm run build:server/m,
    'release.yml build-browser-bundle must run npm run build && npm run build:server once',
  );
  const [, afterBrowserAudits = ''] = release.split(/^  browser-audits:\s*$/m);
  const browserAuditsJob = afterBrowserAudits.split(/^  [a-z0-9-]+:\s*$/m)[0];
  assert.doesNotMatch(
    browserAuditsJob,
    /run:\s*npm run build && npm run build:server/m,
    'release.yml browser-audits must reuse shared build-browser-bundle artifact instead of rebuilding per leg',
  );
  assert.match(
    browserAuditsJob,
    /node scripts\/with-prod-server\.mjs/,
    'release.yml browser-audits must boot production server via scripts/with-prod-server.mjs',
  );
  assert.doesNotMatch(
    browserAuditsJob,
    /\btsx\b/,
    'release.yml browser-audits must not reference tsx when booting production server',
  );

  const withProdServer = read('scripts/with-prod-server.mjs');
  assert.match(
    withProdServer,
    /DEFAULT_SERVER_ENTRY\s*=\s*'dist-server\/server\.mjs'/,
    'scripts/with-prod-server.mjs must default to dist-server/server.mjs',
  );
  assert.match(
    withProdServer,
    /NODE_ENV:\s*'production'/,
    'scripts/with-prod-server.mjs must boot server with NODE_ENV=production',
  );

  const agentsDoc = read('AGENTS.md');
  assert.match(agentsDoc, /all 18 non-browser checks/);
  assert.match(agentsDoc, /check:typography/);
  assert.match(agentsDoc, /check:test-determinism/);
  assert.match(agentsDoc, /check:app-map/);
  assert.match(agentsDoc, /build:server/);
  assert.match(agentsDoc, /dist-server\/server\.mjs/);
  assert.match(agentsDoc, /evals\/\*\*\/\*\.mjs/);
  assert.match(agentsDoc, /\.github\/actions\/\*\*\/action\.\{yml,yaml\}/);
  assert.match(agentsDoc, /docs\/app-map\.md/);
  assert.match(agentsDoc, /docs\/navigation-ia\.md/);
  assert.match(agentsDoc, /config\/fmsave-release\.json/);
  assert.match(agentsDoc, /src\/utils\/decoderVersion\.ts/);
  assert.match(agentsDoc, /src\/data\/fm27PatchVersion\.ts/);
  assert.match(agentsDoc, /src\/components\/\*\*\/\*\.tsx/);
  assert.match(agentsDoc, /roadmap-check\.yml/);
  assert.match(agentsDoc, /build-browser-bundle/);

  const releaseDoc = read('docs/release-process.md');
  assert.match(releaseDoc, /all 18 non-browser checks/);
  assert.match(releaseDoc, /check:typography/);
  assert.match(releaseDoc, /check:test-determinism/);
  assert.match(releaseDoc, /check:app-map/);
  assert.match(releaseDoc, /npm run build:server/);
  assert.match(releaseDoc, /node dist-server\/server\.mjs/);
  assert.match(releaseDoc, /evals\/\*\*\/\*\.mjs/);
  assert.match(releaseDoc, /\.github\/actions\/\*\*\/action\.\{yml,yaml\}/);
  assert.match(releaseDoc, /docs\/app-map\.md/);
  assert.match(releaseDoc, /docs\/navigation-ia\.md/);
  assert.match(releaseDoc, /config\/fmsave-release\.json/);
  assert.match(releaseDoc, /src\/utils\/decoderVersion\.ts/);
  assert.match(releaseDoc, /src\/data\/fm27PatchVersion\.ts/);
  assert.match(releaseDoc, /src\/components\/\*\*\/\*\.tsx/);
});

test('R636: all four server-backed workflows build dist-server/server.mjs and use scripts/with-prod-server.mjs with isolated smoke fmsave venv', () => {
  const smoke = read('.github/workflows/smoke-e2e.yml');
  assert.match(
    smoke,
    /PYTHONPYCACHEPREFIX:\s*\/tmp\/fm27-pycache/,
    'smoke-e2e.yml must set PYTHONPYCACHEPREFIX=/tmp/fm27-pycache',
  );
  assert.match(
    smoke,
    /FMSAVE_PYTHON:\s*\/tmp\/fmsave-venv\/bin\/python3/,
    'smoke-e2e.yml must set FMSAVE_PYTHON=/tmp/fmsave-venv/bin/python3',
  );
  assert.match(
    smoke,
    /python -m venv \/tmp\/fmsave-venv/,
    'smoke-e2e.yml must isolate fmsave in /tmp/fmsave-venv',
  );
  assert.match(
    smoke,
    /\/tmp\/fmsave-venv\/bin\/python -m pip install --disable-pip-version-check -r requirements-fmsave\.txt/,
    'smoke-e2e.yml must install pinned requirements-fmsave.txt into /tmp/fmsave-venv',
  );
  assert.match(
    smoke,
    /run:\s*npm run build && npm run build:server/m,
    'smoke-e2e.yml must run npm run build && npm run build:server',
  );
  assert.match(
    smoke,
    /node scripts\/with-prod-server\.mjs[\s\S]*--ready-path \/api\/fm27\/decode-status[\s\S]*--log-file smoke-server\.log[\s\S]*-- node scripts\/e2e-smoke\.mjs/,
    'smoke-e2e.yml must run e2e-smoke.mjs via scripts/with-prod-server.mjs preserving smoke-server.log',
  );
  assert.doesNotMatch(
    smoke,
    /\bpkill\s+-f\b/,
    'smoke-e2e.yml must not use brittle pkill -f server cleanup',
  );
  assert.doesNotMatch(
    smoke,
    /\bnpm start\b/,
    'smoke-e2e.yml must not boot dev npm start (tsx server.ts)',
  );

  const analystEval = read('.github/workflows/analyst-eval.yml');
  assert.match(
    analystEval,
    /run:\s*npm run build && npm run build:server/m,
    'analyst-eval.yml must run npm run build && npm run build:server',
  );
  assert.match(
    analystEval,
    /node scripts\/with-prod-server\.mjs[\s\S]*--ready-path \/api\/health[\s\S]*-- npx --no-install promptfoo eval/,
    'analyst-eval.yml must wrap promptfoo eval with scripts/with-prod-server.mjs',
  );
  assert.doesNotMatch(
    analystEval,
    /\bnpm start\b/,
    'analyst-eval.yml must not boot dev npm start (tsx server.ts)',
  );

  const ci = read('.github/workflows/ci.yml');
  const [, afterBrowserSuite = ''] = ci.split(/^  browser-suite:\s*$/m);
  const browserSuiteJob = afterBrowserSuite.split(/^  [a-z0-9-]+:\s*$/m)[0];
  assert.match(
    browserSuiteJob,
    /node scripts\/with-prod-server\.mjs/,
    'ci.yml browser-suite must use scripts/with-prod-server.mjs',
  );
  assert.doesNotMatch(
    browserSuiteJob,
    /SERVER_PID=\$!/,
    'ci.yml browser-suite must not duplicate inline bash server-boot loops',
  );

  const release = read('.github/workflows/release.yml');
  const [, afterBrowserAudits = ''] = release.split(/^  browser-audits:\s*$/m);
  const browserAuditsJob = afterBrowserAudits.split(/^  [a-z0-9-]+:\s*$/m)[0];
  assert.match(
    browserAuditsJob,
    /node scripts\/with-prod-server\.mjs/,
    'release.yml browser-audits must use scripts/with-prod-server.mjs',
  );
  assert.doesNotMatch(
    browserAuditsJob,
    /SERVER_PID=\$!/,
    'release.yml browser-audits must not duplicate inline bash server-boot loops',
  );
});

test('R570/R735: check-ruleset-parity.mjs verifies live Ruleset 27718811 enforcement, deletion, non_fast_forward, and roadmap/verify checks', async () => {
  const {
    EXPECTED_REPO,
    EXPECTED_REQUIRED_CHECKS,
    EXPECTED_REQUIRED_RULES,
    EXPECTED_RULESET_ID,
    evaluateRulesetParity,
    runRulesetParityCheck,
  } = await import('../scripts/check-ruleset-parity.mjs');

  assert.equal(EXPECTED_REPO, 'bd94fd/fm27-command-hub');
  assert.equal(EXPECTED_RULESET_ID, 27718811);
  assert.deepEqual(EXPECTED_REQUIRED_CHECKS, ['roadmap', 'verify']);
  assert.deepEqual(EXPECTED_REQUIRED_RULES, ['deletion', 'non_fast_forward']);

  // Live GitHub Ruleset 27718811 shape (no merge_queue, no browser-audits required check)
  const alignedRuleset = {
    id: 27718811,
    enforcement: 'active',
    rules: [
      { type: 'deletion' },
      { type: 'non_fast_forward' },
      {
        type: 'required_status_checks',
        parameters: {
          strict_required_status_checks_policy: false,
          required_status_checks: [{ context: 'roadmap' }, { context: 'verify' }],
        },
      },
    ],
  };

  const passResult = evaluateRulesetParity(alignedRuleset);
  assert.equal(passResult.ok, true);
  assert.deepEqual(passResult.violations, []);
  assert.deepEqual(passResult.summary.presentRules, ['deletion', 'non_fast_forward']);
  assert.deepEqual(passResult.summary.missingRules, []);
  assert.deepEqual(passResult.summary.requiredChecks, ['roadmap', 'verify']);
  assert.equal(passResult.summary.hasMergeQueue, false);
  assert.equal(passResult.summary.mergeMethod, null);

  // Dropping required checks or branch protection rules must fail
  const driftedRuleset = {
    id: 27718811,
    enforcement: 'active',
    rules: [
      {
        type: 'required_status_checks',
        parameters: {
          required_status_checks: [{ context: 'roadmap' }],
        },
      },
    ],
  };
  const driftResult = evaluateRulesetParity(driftedRuleset);
  assert.equal(driftResult.ok, false);
  assert.ok(driftResult.violations.some((v) => v.includes('verify')));
  assert.ok(driftResult.violations.some((v) => v.includes('deletion')));
  assert.ok(driftResult.violations.some((v) => v.includes('non_fast_forward')));

  // Optional merge_queue with SQUASH passes cleanly
  const withSquashMergeQueue = evaluateRulesetParity({
    ...alignedRuleset,
    rules: [
      ...alignedRuleset.rules,
      {
        type: 'merge_queue',
        parameters: { merge_method: 'SQUASH' },
      },
    ],
  });
  assert.equal(withSquashMergeQueue.ok, true);
  assert.equal(withSquashMergeQueue.summary.hasMergeQueue, true);
  assert.equal(withSquashMergeQueue.summary.mergeMethod, 'SQUASH');

  // Disabled enforcement and non-squash optional merge_method must fail
  const badEnforcement = evaluateRulesetParity({
    enforcement: 'evaluate',
    rules: [
      { type: 'deletion' },
      { type: 'non_fast_forward' },
      {
        type: 'required_status_checks',
        parameters: {
          required_status_checks: [{ context: 'roadmap' }, { context: 'verify' }],
        },
      },
      {
        type: 'merge_queue',
        parameters: { merge_method: 'MERGE' },
      },
    ],
  });
  assert.equal(badEnforcement.ok, false);
  assert.ok(badEnforcement.violations.some((v) => v.includes('enforcement')));
  assert.ok(badEnforcement.violations.some((v) => v.includes('SQUASH')));

  // runRulesetParityCheck handles gh success and errors cleanly
  let queriedEndpoint = '';
  const cliPass = runRulesetParityCheck({
    runGhApi: (endpoint) => {
      queriedEndpoint = endpoint;
      return {
        status: 0,
        stdout: JSON.stringify(alignedRuleset),
        stderr: '',
        error: undefined,
      };
    },
  });
  assert.equal(queriedEndpoint, 'repos/bd94fd/fm27-command-hub/rulesets/27718811');
  assert.equal(cliPass.ok, true);
  assert.equal(cliPass.exitCode, 0);

  const cliMissingGh = runRulesetParityCheck({
    runGhApi: () => ({
      status: null,
      stdout: '',
      stderr: '',
      error: new Error('spawnSync gh ENOENT'),
    }),
  });
  assert.equal(cliMissingGh.ok, false);
  assert.equal(cliMissingGh.exitCode, 1);
  assert.ok(cliMissingGh.violations[0].includes('ENOENT'));

  const pkg = JSON.parse(read('package.json')) as { scripts: Record<string, string> };
  assert.equal(pkg.scripts['check:ruleset:parity'], 'node scripts/check-ruleset-parity.mjs');
});

test('R570: check-vercel-live-config.mjs detects drift without leaking secrets and skips cleanly when offline or unauthenticated', async () => {
  const {
    DEFAULT_VERCEL_PROJECT_ID,
    EXPECTED_IGNORED_BUILD_STEP,
    evaluateVercelLiveConfig,
    readExpectedIgnoredBuildStep,
    readExpectedNodeMajor,
    runVercelLiveConfigCheck,
  } = await import('../scripts/check-vercel-live-config.mjs');

  const vercelConfig = JSON.parse(read('vercel.json')) as { ignoreCommand?: string };
  assert.equal(vercelConfig.ignoreCommand, 'node scripts/vercel-ignore-build.mjs');
  assert.equal(EXPECTED_IGNORED_BUILD_STEP, vercelConfig.ignoreCommand);
  assert.equal(readExpectedIgnoredBuildStep(REPO_ROOT), vercelConfig.ignoreCommand);

  assert.equal(DEFAULT_VERCEL_PROJECT_ID, 'prj_6VPjJ6YrN8CGiyNsD3kFnmnE9EmZ');
  assert.equal(readExpectedNodeMajor(REPO_ROOT), '26');

  const alignedProject = {
    id: DEFAULT_VERCEL_PROJECT_ID,
    installCommand: null,
    commandForIgnoringBuildStep: vercelConfig.ignoreCommand,
    nodeVersion: '26.x',
    env: [{ key: 'VITE_POSTHOG_HOST', value: 'https://eu.i.posthog.com', target: ['production'] }],
  };

  const passEval = evaluateVercelLiveConfig(alignedProject, { expectedNodeMajor: '26' });
  assert.equal(passEval.ok, true);
  assert.deepEqual(passEval.violations, []);

  // Legacy hardcoded shell guard must trigger a drift violation against vercel.json ignoreCommand
  const legacyShellGuardEval = evaluateVercelLiveConfig(
    {
      ...alignedProject,
      commandForIgnoringBuildStep: '[ "$VERCEL_GIT_COMMIT_REF" != "main" ]',
    },
    { expectedNodeMajor: '26' },
  );
  assert.equal(legacyShellGuardEval.ok, false);
  assert.equal(legacyShellGuardEval.violations.length, 1);
  assert.match(legacyShellGuardEval.violations[0], /commandForIgnoringBuildStep drifted/);

  // Edge cases: missing, invalid JSON, or empty ignoreCommand in vercel.json throw clear errors
  const badRoot = mkdtempSync(path.join(tmpdir(), 'fm27-vercel-config-'));
  try {
    assert.throws(() => readExpectedIgnoredBuildStep(badRoot), /Unable to read vercel\.json/);
    writeFileSync(path.join(badRoot, 'vercel.json'), '{not-valid-json', 'utf8');
    assert.throws(() => readExpectedIgnoredBuildStep(badRoot), /Unable to parse vercel\.json/);
    writeFileSync(
      path.join(badRoot, 'vercel.json'),
      JSON.stringify({ ignoreCommand: '   ' }),
      'utf8',
    );
    assert.throws(
      () => readExpectedIgnoredBuildStep(badRoot),
      /must define a non-empty string "ignoreCommand"/,
    );
  } finally {
    rmSync(badRoot, { recursive: true, force: true });
  }

  const secretValue = 'super-secret-do-not-print-12345';
  const driftedProject = {
    id: DEFAULT_VERCEL_PROJECT_ID,
    installCommand: 'npm install --legacy-peer-deps',
    commandForIgnoringBuildStep: null,
    nodeVersion: '22.x',
    env: [{ key: 'NPM_CONFIG_LEGACY_PEER_DEPS', value: secretValue, target: ['production'] }],
  };

  const driftEval = evaluateVercelLiveConfig(driftedProject, { expectedNodeMajor: '26' });
  assert.equal(driftEval.ok, false);
  assert.equal(driftEval.violations.length, 4);
  const combinedViolations = driftEval.violations.join('\n');
  assert.match(combinedViolations, /installCommand/);
  assert.match(combinedViolations, /NPM_CONFIG_LEGACY_PEER_DEPS/);
  assert.match(combinedViolations, /commandForIgnoringBuildStep/);
  assert.match(combinedViolations, /nodeVersion/);
  assert.ok(
    !combinedViolations.includes(secretValue),
    'Drift violations must never leak environment variable values',
  );

  // Unset VERCEL_TOKEN skips cleanly with exit 0
  const skippedNoToken = await runVercelLiveConfigCheck({
    env: {},
    repoRoot: REPO_ROOT,
  });
  assert.equal(skippedNoToken.status, 'skipped');
  assert.equal(skippedNoToken.ok, true);
  assert.equal(skippedNoToken.exitCode, 0);

  // Offline / network failure skips cleanly by default (and fails in --strict mode)
  const offlineSkip = await runVercelLiveConfigCheck({
    env: { VERCEL_TOKEN: 'dummy-read-only-token' },
    repoRoot: REPO_ROOT,
    fetchImpl: async () => {
      throw new TypeError('fetch failed');
    },
  });
  assert.equal(offlineSkip.status, 'skipped');
  assert.equal(offlineSkip.ok, true);
  assert.equal(offlineSkip.exitCode, 0);

  const offlineStrict = await runVercelLiveConfigCheck({
    env: { VERCEL_TOKEN: 'dummy-read-only-token' },
    repoRoot: REPO_ROOT,
    strict: true,
    fetchImpl: async () => {
      throw new TypeError('fetch failed');
    },
  });
  assert.equal(offlineStrict.ok, false);
  assert.equal(offlineStrict.exitCode, 1);

  // Live API pass via mocked fetch
  const apiPass = await runVercelLiveConfigCheck({
    env: { VERCEL_TOKEN: 'dummy-read-only-token' },
    repoRoot: REPO_ROOT,
    fetchImpl: async () =>
      new Response(JSON.stringify(alignedProject), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
  });
  assert.equal(apiPass.status, 'ok');
  assert.equal(apiPass.ok, true);
  assert.equal(apiPass.exitCode, 0);

  // Live API drift via mocked fetch exits 1 and never echoes VERCEL_TOKEN
  const apiDrift = await runVercelLiveConfigCheck({
    env: { VERCEL_TOKEN: 'tok_secret_never_log_me' },
    repoRoot: REPO_ROOT,
    fetchImpl: async () =>
      new Response(JSON.stringify(driftedProject), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
  });
  assert.equal(apiDrift.status, 'drift');
  assert.equal(apiDrift.ok, false);
  assert.equal(apiDrift.exitCode, 1);
  assert.ok(!JSON.stringify(apiDrift).includes('tok_secret_never_log_me'));
  assert.ok(!JSON.stringify(apiDrift).includes(secretValue));

  const pkg = JSON.parse(read('package.json')) as { scripts: Record<string, string> };
  assert.equal(pkg.scripts['check:vercel:config'], 'node scripts/check-vercel-live-config.mjs');
});

test('R570: scripts/vercel-ignore-build.mjs skips scripts-only package.json edits and builds runtime/build-relevant package.json changes', async () => {
  const { evaluateVercelIgnoreBuild, hasBuildRelevantPackageJsonChange } =
    await import('../scripts/vercel-ignore-build.mjs');
  const scriptPath = path.join(REPO_ROOT, 'scripts', 'vercel-ignore-build.mjs');

  const basePkg = {
    name: 'fm27-command-hub',
    type: 'module',
    engines: { node: '>=26 <27' },
    scripts: {
      build: 'vite build',
      lint: 'tsc --noEmit',
    },
    dependencies: { express: '^5.3.0' },
    devDependencies: { vite: '^8.4.4' },
    overrides: { glob: '^14.0.9' },
  };

  // Scripts-only edit (non-build script added/changed) -> no build-relevant change
  const scriptsOnlyPkg = {
    ...basePkg,
    scripts: {
      ...basePkg.scripts,
      'check:ruleset:parity': 'node scripts/check-ruleset-parity.mjs',
    },
  };
  assert.deepEqual(
    hasBuildRelevantPackageJsonChange(JSON.stringify(basePkg), JSON.stringify(scriptsOnlyPkg)),
    { changed: false, changedFields: [] },
  );

  // Each build-relevant field change must trigger a build
  const relevantMutations: Array<{ field: string; mutate: (p: typeof basePkg) => unknown }> = [
    {
      field: 'dependencies',
      mutate: (p) => ({ ...p, dependencies: { ...p.dependencies, helmet: '^9.0.0' } }),
    },
    {
      field: 'devDependencies',
      mutate: (p) => ({ ...p, devDependencies: { ...p.devDependencies, vite: '^8.5.0' } }),
    },
    {
      field: 'overrides',
      mutate: (p) => ({ ...p, overrides: { ...p.overrides, minimatch: '^11.0.13' } }),
    },
    {
      field: 'engines',
      mutate: (p) => ({ ...p, engines: { node: '>=26.5 <27' } }),
    },
    {
      field: 'type',
      mutate: (p) => ({ ...p, type: 'commonjs' }),
    },
    {
      field: 'scripts.build',
      mutate: (p) => ({ ...p, scripts: { ...p.scripts, build: 'vite build --mode production' } }),
    },
  ];
  for (const { field, mutate } of relevantMutations) {
    const res = hasBuildRelevantPackageJsonChange(
      JSON.stringify(basePkg),
      JSON.stringify(mutate(basePkg)),
    );
    assert.equal(res.changed, true, `Changing ${field} must trigger a Vercel build`);
    assert.ok(res.changedFields.includes(field), `changedFields must include ${field}`);
  }

  // Invalid JSON fails open
  assert.equal(
    hasBuildRelevantPackageJsonChange('{invalid', JSON.stringify(basePkg)).changed,
    true,
  );

  // evaluateVercelIgnoreBuild fails open if git show fails
  const gitShowFail = evaluateVercelIgnoreBuild({
    env: { VERCEL_GIT_COMMIT_REF: 'main', VERCEL_GIT_PREVIOUS_SHA: 'abc123' },
    runGitDiff: () => ({ status: 0, stdout: 'package.json\n', stderr: '', error: undefined }),
    runGitShow: () => ({ status: 128, stdout: '', stderr: 'fatal: bad object', error: undefined }),
  });
  assert.equal(gitShowFail.exitCode, 1, 'git show failure on package.json must fail open');

  // End-to-end real temporary git repository test for package.json edits
  const tempRepo = mkdtempSync(path.join(tmpdir(), 'fm27-vercel-pkg-ignore-'));
  try {
    const git = (args: string[]): string => {
      const res = spawnSync('git', args, { cwd: tempRepo, encoding: 'utf8' });
      assert.equal(res.status, 0, `git ${args.join(' ')} failed: ${res.stderr}`);
      return (res.stdout ?? '').trim();
    };

    git(['init', '-b', 'main']);
    git(['config', 'user.email', 'test@example.com']);
    git(['config', 'user.name', 'Test User']);

    writeFileSync(path.join(tempRepo, 'package.json'), JSON.stringify(basePkg, null, 2));
    git(['add', '.']);
    git(['commit', '-m', 'initial package.json']);
    const sha1 = git(['rev-parse', 'HEAD']);

    // Commit 2: scripts-only package.json edit -> skip (0)
    writeFileSync(path.join(tempRepo, 'package.json'), JSON.stringify(scriptsOnlyPkg, null, 2));
    git(['add', '.']);
    git(['commit', '-m', 'add audit npm script']);
    const sha2 = git(['rev-parse', 'HEAD']);

    const skipDecision = spawnSync(process.execPath, [scriptPath], {
      cwd: tempRepo,
      env: { ...process.env, VERCEL_GIT_COMMIT_REF: 'main', VERCEL_GIT_PREVIOUS_SHA: sha1 },
      encoding: 'utf8',
    });
    assert.equal(
      skipDecision.status,
      0,
      `Scripts-only package.json edit must exit 0, got ${skipDecision.status}: ${skipDecision.stdout}`,
    );

    // Commit 3: scripts.build changed -> build (1)
    const buildChangedPkg = {
      ...scriptsOnlyPkg,
      scripts: { ...scriptsOnlyPkg.scripts, build: 'vite build --sourcemap' },
    };
    writeFileSync(path.join(tempRepo, 'package.json'), JSON.stringify(buildChangedPkg, null, 2));
    git(['add', '.']);
    git(['commit', '-m', 'update scripts.build']);

    const buildDecision = spawnSync(process.execPath, [scriptPath], {
      cwd: tempRepo,
      env: { ...process.env, VERCEL_GIT_COMMIT_REF: 'main', VERCEL_GIT_PREVIOUS_SHA: sha2 },
      encoding: 'utf8',
    });
    assert.equal(
      buildDecision.status,
      1,
      `scripts.build edit must exit 1, got ${buildDecision.status}: ${buildDecision.stdout}`,
    );
  } finally {
    rmSync(tempRepo, { recursive: true, force: true });
  }
});

test('workflows ban npx --yes / npx -y, package.json pins exact @sentry/cli, and Sentry jobs use npx --no-install', () => {
  const workflowDir = path.join(REPO_ROOT, '.github', 'workflows');
  const workflowFiles = readdirSync(workflowDir)
    .filter((file) => file.endsWith('.yml') || file.endsWith('.yaml'))
    .sort();
  assert.ok(workflowFiles.length >= 1, 'Expected GitHub Actions workflow files');

  for (const file of workflowFiles) {
    const content = read(path.join('.github', 'workflows', file));
    assert.doesNotMatch(
      content,
      /\bnpx\s+(?:--yes|-y)\b/,
      `.github/workflows/${file} must not invoke "npx --yes" or "npx -y"; pin the package in devDependencies and use "npx --no-install"`,
    );
  }

  const packageJson = JSON.parse(read('package.json')) as {
    devDependencies?: Record<string, string>;
  };
  const sentryCliVersion = packageJson.devDependencies?.['@sentry/cli'];
  assert.ok(sentryCliVersion, 'package.json devDependencies must pin @sentry/cli');
  assert.match(
    sentryCliVersion,
    /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/,
    `package.json devDependencies["@sentry/cli"] must be an exact semver pin, got "${sentryCliVersion}"`,
  );

  for (const file of ['ci.yml', 'release.yml']) {
    const content = read(path.join('.github', 'workflows', file));
    const matches = content.match(/\bnpx\s+--no-install\s+@sentry\/cli\b/g) ?? [];
    assert.equal(
      matches.length,
      6,
      `.github/workflows/${file} must invoke "npx --no-install @sentry/cli" for all 6 Sentry release/sourcemap commands`,
    );
  }
});

test('all external GitHub Actions uses: directives pin to 40-char commit SHAs with version comments', () => {
  const PINNED_USES_LINE_RE = /^['"]?[^@\s'"]+@([0-9a-f]{40})['"]?\s+#\s+v\d+(?:\.\d+)*$/;

  function findUnpinnedActionUses(
    content: string,
    fileLabel: string,
  ): { totalExternalUses: number; violations: string[] } {
    const violations: string[] = [];
    const parsed = loadYaml(content);
    const parsedExternalUses: string[] = [];

    if (parsed && typeof parsed === 'object' && 'jobs' in parsed) {
      const jobs = (parsed as { jobs?: unknown }).jobs;
      if (jobs && typeof jobs === 'object') {
        for (const [jobId, jobDef] of Object.entries(jobs as Record<string, unknown>)) {
          if (!jobDef || typeof jobDef !== 'object') continue;
          const jobRecord = jobDef as { uses?: unknown; steps?: unknown };
          if (typeof jobRecord.uses === 'string' && !jobRecord.uses.startsWith('./')) {
            parsedExternalUses.push(jobRecord.uses);
            if (!/@[0-9a-f]{40}$/.test(jobRecord.uses)) {
              violations.push(
                `${fileLabel} (job ${jobId}): unpinned uses "${jobRecord.uses}" (expected @<40-hex-sha>)`,
              );
            }
          }
          if (Array.isArray(jobRecord.steps)) {
            for (const step of jobRecord.steps) {
              if (!step || typeof step !== 'object') continue;
              const uses = (step as { uses?: unknown }).uses;
              if (typeof uses === 'string' && !uses.startsWith('./')) {
                parsedExternalUses.push(uses);
                if (!/@[0-9a-f]{40}$/.test(uses)) {
                  violations.push(
                    `${fileLabel} (job ${jobId}): unpinned uses "${uses}" (expected @<40-hex-sha>)`,
                  );
                }
              }
            }
          }
        }
      }
    }

    if (parsed && typeof parsed === 'object' && 'runs' in parsed) {
      const runs = (parsed as { runs?: { steps?: unknown } }).runs;
      if (runs && typeof runs === 'object' && Array.isArray(runs.steps)) {
        for (const step of runs.steps) {
          if (!step || typeof step !== 'object') continue;
          const uses = (step as { uses?: unknown }).uses;
          if (typeof uses === 'string' && !uses.startsWith('./')) {
            parsedExternalUses.push(uses);
            if (!/@[0-9a-f]{40}$/.test(uses)) {
              violations.push(
                `${fileLabel} (composite action): unpinned uses "${uses}" (expected @<40-hex-sha>)`,
              );
            }
          }
        }
      }
    }

    const lines = content.split(/\r?\n/);
    let commentedExternalCount = 0;
    for (let i = 0; i < lines.length; i += 1) {
      const match = lines[i].match(/^\s*(?:-\s+)?uses:\s*(.+?)\s*$/);
      if (!match) continue;
      const rawValue = match[1];
      if (rawValue.startsWith('./') || rawValue.startsWith("'./") || rawValue.startsWith('"./')) {
        continue;
      }
      if (!PINNED_USES_LINE_RE.test(rawValue)) {
        violations.push(
          `${fileLabel}:${i + 1}: external uses "${rawValue}" must pin to @<40-hex-sha> with a trailing "# vN.x.y" comment`,
        );
      } else {
        commentedExternalCount += 1;
      }
    }

    if (commentedExternalCount !== parsedExternalUses.length && violations.length === 0) {
      violations.push(
        `${fileLabel}: parsed ${parsedExternalUses.length} external uses: directives but matched ${commentedExternalCount} pinned lines`,
      );
    }

    return { totalExternalUses: parsedExternalUses.length, violations };
  }

  // Negative & positive fixture checks to prove regression detection works
  const unpinnedFixture = [
    'name: Fixture',
    'on: workflow_dispatch',
    'jobs:',
    '  test:',
    '    runs-on: ubuntu-latest',
    '    steps:',
    '      - uses: actions/checkout@v7',
    '      - uses: actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce',
    '      - uses: ./.github/actions/local-composite',
  ].join('\n');
  const fixtureResult = findUnpinnedActionUses(unpinnedFixture, 'fixture.yml');
  assert.equal(fixtureResult.totalExternalUses, 2);
  assert.ok(
    fixtureResult.violations.some((v) => v.includes('actions/checkout@v7')),
    'Unpinned @v7 reference must be flagged',
  );
  assert.ok(
    fixtureResult.violations.some((v) => v.includes('actions/setup-node@8fccf151')),
    'SHA-pinned reference missing trailing version comment must be flagged',
  );
  assert.ok(
    !fixtureResult.violations.some((v) => v.includes('./.github/actions/local-composite')),
    'Local ./ composite action must be exempted',
  );

  // Validate all repository workflows and local composite actions
  const workflowDir = path.join(REPO_ROOT, '.github', 'workflows');
  const workflowFiles = readdirSync(workflowDir)
    .filter((file) => file.endsWith('.yml') || file.endsWith('.yaml'))
    .sort();
  assert.equal(workflowFiles.length, 9, 'Expected all 9 GitHub Actions workflows');

  const actionFiles: string[] = [];
  const actionsDir = path.join(REPO_ROOT, '.github', 'actions');
  for (const entry of readdirSync(actionsDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    for (const candidate of ['action.yml', 'action.yaml']) {
      const fullPath = path.join(actionsDir, entry.name, candidate);
      try {
        readFileSync(fullPath, 'utf8');
        actionFiles.push(`.github/actions/${entry.name}/${candidate}`);
      } catch {
        // ignore missing variant
      }
    }
  }
  actionFiles.sort();
  assert.ok(
    actionFiles.includes('.github/actions/setup-node-deps/action.yml'),
    'Expected .github/actions/setup-node-deps/action.yml',
  );

  let totalExternalUses = 0;
  const allViolations: string[] = [];
  for (const file of workflowFiles) {
    const content = read(path.join('.github', 'workflows', file));
    const result = findUnpinnedActionUses(content, `.github/workflows/${file}`);
    totalExternalUses += result.totalExternalUses;
    allViolations.push(...result.violations);
  }
  for (const actionFile of actionFiles) {
    const content = read(actionFile);
    const result = findUnpinnedActionUses(content, actionFile);
    totalExternalUses += result.totalExternalUses;
    allViolations.push(...result.violations);
  }

  assert.equal(
    allViolations.length,
    0,
    `Found unpinned GitHub Actions uses: directives:\n${allViolations.join('\n')}`,
  );
  assert.ok(
    totalExternalUses >= 22,
    `Expected at least 22 SHA-pinned external uses: directives across workflows and composite actions, found ${totalExternalUses}`,
  );

  // Confirm Dependabot continues auto-updating SHA-pinned github-actions
  const dependabot = read('.github/dependabot.yml');
  assert.match(
    dependabot,
    /package-ecosystem:\s*['"]?github-actions['"]?/,
    '.github/dependabot.yml must retain package-ecosystem: github-actions for automated SHA updates',
  );
});

test('R619: real-save browser scripts use shared FM_FILE_INPUT_SELECTOR and R604 hydration marker', async () => {
  const { FM_FILE_INPUT_SELECTOR, SAVE_HYDRATED_MARKER_EXPR } =
    await import('../scripts/lib/browser.mjs');
  const { FM_IMPORT_ACCEPT } = await import('../src/utils/sectionLabels.ts');

  assert.equal(FM_FILE_INPUT_SELECTOR, 'input[type="file"][accept*=".fm"]');
  assert.ok(
    FM_IMPORT_ACCEPT.split(',').includes('.fm'),
    'FM_IMPORT_ACCEPT must continue to include .fm',
  );
  assert.ok(
    SAVE_HYDRATED_MARKER_EXPR.includes('open Save Library'),
    'SAVE_HYDRATED_MARKER_EXPR must recognize the R604 Save Library club header button',
  );

  const realSaveScripts = [
    '.agents/skills/fm27-bug-hunt/scripts/bug-hunt-walk.mjs',
    '.agents/skills/fm27-mobile-ux-audit/scripts/mobile-ux-audit.mjs',
    'scripts/a11y-audit.mjs',
    'scripts/e2e-smoke.mjs',
    'scripts/keyboard-audit.mjs',
    'scripts/offline-check.mjs',
    'scripts/parity-snapshot.mjs',
    'scripts/sanity-check.mjs',
  ];

  for (const scriptPath of realSaveScripts) {
    const content = read(scriptPath);
    assert.ok(
      content.includes('FM_FILE_INPUT_SELECTOR'),
      `${scriptPath} must import and use FM_FILE_INPUT_SELECTOR`,
    );
    assert.doesNotMatch(
      content,
      /input\[accept=['"]\.fm['"]\]/,
      `${scriptPath} must not use stale exact selector input[accept=".fm"] (app inputs use FM_IMPORT_ACCEPT)`,
    );
  }
});

test('R637: run-tests.mjs batches component tests across 2-4 bounded shared workers and preserves isolated allowlists', async () => {
  const {
    ISOLATED_TESTS,
    ISOLATED_COMPONENT_TESTS,
    resolveComponentWorkerCount,
    partitionTestFiles,
  } = await import('../scripts/run-tests.mjs');

  assert.ok(
    ISOLATED_TESTS.has('server/fmDecodeStress.test.ts'),
    'ISOLATED_TESTS must keep server/fmDecodeStress.test.ts isolated',
  );
  assert.ok(
    ISOLATED_COMPONENT_TESTS instanceof Set,
    'ISOLATED_COMPONENT_TESTS must be exported as an explicit Set allowlist',
  );

  assert.equal(resolveComponentWorkerCount(0, 4), 0);
  assert.equal(resolveComponentWorkerCount(1, 4), 1);
  assert.equal(resolveComponentWorkerCount(2, 4), 2);
  assert.equal(resolveComponentWorkerCount(100, 1), 2);
  assert.equal(resolveComponentWorkerCount(100, 2), 2);
  assert.equal(resolveComponentWorkerCount(100, 3), 3);
  assert.equal(resolveComponentWorkerCount(100, 4), 4);
  assert.equal(resolveComponentWorkerCount(100, 16), 4);

  const sampleFiles = Array.from({ length: 11 }, (_, i) => `src/components/Comp${i}.test.tsx`);
  const batches = partitionTestFiles(sampleFiles, 4);
  assert.equal(batches.length, 4);
  assert.deepEqual(
    batches.map((b) => b.length),
    [3, 3, 3, 2],
  );
  assert.deepEqual(batches.flat().sort(), [...sampleFiles].sort());

  const runnerSrc = read('scripts/run-tests.mjs');
  assert.match(
    runnerSrc,
    /buildRunArgs\(batchEntryFiles,\s*\[`--test-concurrency=\$\{workerCount\}`\]\)/,
    'run-tests.mjs must run bounded component batch entry workers with --test-concurrency',
  );
});

test('R637 / R720 / R963: shared setup-node-deps composite action caches node_modules across all Node workflows and ci.yml / release.yml run 5-way seeded browser matrices', () => {
  type WorkflowStep = {
    name?: string;
    id?: string;
    if?: string;
    uses?: string;
    shell?: string;
    env?: Record<string, string>;
    with?: Record<string, unknown>;
    run?: string;
  };
  type WorkflowDoc = {
    jobs?: Record<
      string,
      {
        needs?: string[];
        strategy?: { 'fail-fast'?: boolean; matrix?: { suite?: string[] } };
        steps?: WorkflowStep[];
      }
    >;
  };

  // Validate shared composite action .github/actions/setup-node-deps/action.yml
  const compositeAction = loadYaml(read('.github/actions/setup-node-deps/action.yml')) as {
    runs?: { using?: string; steps?: WorkflowStep[] };
  };
  assert.equal(compositeAction.runs?.using, 'composite');
  const actionSteps = compositeAction.runs?.steps ?? [];
  const actionSetupNode = actionSteps.find((s) => s.uses?.startsWith('actions/setup-node@'));
  assert.ok(actionSetupNode, 'setup-node-deps must invoke actions/setup-node');
  assert.equal(actionSetupNode.with?.['node-version-file'], '.nvmrc');
  assert.equal(
    actionSetupNode.with?.cache,
    undefined,
    'setup-node-deps must omit cache: npm on actions/setup-node',
  );
  const actionCache = actionSteps.find((s) => s.uses?.startsWith('actions/cache@'));
  assert.ok(actionCache, 'setup-node-deps must invoke actions/cache');
  assert.equal(actionCache.id, 'node-modules-cache');
  assert.equal(actionCache.with?.path, 'node_modules');
  assert.equal(
    actionCache.with?.key,
    "node-modules-${{ runner.os }}-${{ hashFiles('.nvmrc', 'package-lock.json') }}",
  );
  const actionInstall = actionSteps.find((s) => s.run === 'npm ci');
  assert.ok(actionInstall, 'setup-node-deps must run npm ci on cache miss');
  assert.equal(actionInstall.shell, 'bash');
  assert.equal(actionInstall.if, "steps.node-modules-cache.outputs.cache-hit != 'true'");

  // Validate all 5 Node.js dependency-installing workflows wire ./.github/actions/setup-node-deps
  const wiredJobsByWorkflow: Record<string, string[]> = {
    'ci.yml': ['verify', 'build-browser-bundle', 'browser-suite', 'sentry-sourcemaps'],
    'release.yml': ['build-and-verify', 'build-browser-bundle', 'browser-audits'],
    'weekly-upstream-check.yml': ['upstream-check'],
    'analyst-eval.yml': ['eval'],
    'smoke-e2e.yml': ['smoke'],
  };

  const parsedWorkflows: Record<string, WorkflowDoc> = {};
  for (const [wfFile, jobNames] of Object.entries(wiredJobsByWorkflow)) {
    const raw = read(`.github/workflows/${wfFile}`);
    assert.doesNotMatch(
      raw,
      /^\s*cache:\s*['"]?npm['"]?\s*$/m,
      `${wfFile} must not configure cache: npm`,
    );
    const parsed = loadYaml(raw) as WorkflowDoc;
    parsedWorkflows[wfFile] = parsed;
    for (const jobName of jobNames) {
      const job = parsed.jobs?.[jobName];
      assert.ok(job, `${wfFile} must define job ${jobName}`);
      const compositeStep = job.steps?.find((s) => s.uses === './.github/actions/setup-node-deps');
      assert.ok(compositeStep, `${wfFile}:${jobName} must use ./.github/actions/setup-node-deps`);
      assert.equal(
        job.steps?.some((s) => s.uses?.startsWith('actions/setup-node@')),
        false,
        `${wfFile}:${jobName} must not inline actions/setup-node`,
      );
      assert.equal(
        job.steps?.some((s) => s.uses?.startsWith('actions/cache@')),
        false,
        `${wfFile}:${jobName} must not inline actions/cache`,
      );
      assert.equal(
        job.steps?.some((s) => s.run?.trim() === 'npm ci'),
        false,
        `${wfFile}:${jobName} must not inline npm ci`,
      );
    }
  }

  // sentry-sourcemaps must preserve its conditional gate on the composite action step
  const sentrySteps = parsedWorkflows['ci.yml'].jobs?.['sentry-sourcemaps']?.steps ?? [];
  const sentryCompositeStep = sentrySteps.find(
    (s) => s.uses === './.github/actions/setup-node-deps',
  );
  assert.match(
    String(sentryCompositeStep?.if ?? ''),
    /steps\.sentry-config\.outputs\.enabled\s*==\s*'true'/,
    'ci.yml sentry-sourcemaps must preserve enabled guard on setup-node-deps',
  );

  // analyst-eval must keep GEMINI_API_KEY check before setup-node-deps so missing secrets fail fast
  const evalSteps = parsedWorkflows['analyst-eval.yml'].jobs?.['eval']?.steps ?? [];
  const secretCheckIdx = evalSteps.findIndex((s) => s.name === 'Check GEMINI_API_KEY secret');
  const evalCompositeIdx = evalSteps.findIndex(
    (s) => s.uses === './.github/actions/setup-node-deps',
  );
  assert.ok(secretCheckIdx >= 0 && evalCompositeIdx > secretCheckIdx);

  const ci = parsedWorkflows['ci.yml'];
  const ciBuild = ci.jobs?.['build-browser-bundle'];
  const ciSuite = ci.jobs?.['browser-suite'];
  const ciAudits = ci.jobs?.['browser-audits'];
  assert.ok(ciBuild, 'ci.yml must define build-browser-bundle');
  assert.ok(ciSuite, 'ci.yml must define browser-suite');
  assert.ok(ciAudits, 'ci.yml must define browser-audits');
  assert.equal(
    ciBuild.needs,
    undefined,
    'ci.yml build-browser-bundle must run in parallel with verify (no needs)',
  );
  assert.deepEqual(
    ciSuite.needs,
    ['build-browser-bundle'],
    'ci.yml browser-suite must depend only on build-browser-bundle (not verify)',
  );
  assert.deepEqual(ciAudits.needs, ['browser-suite']);

  const ciBuildUpload = ciBuild.steps?.find((s) => s.uses?.startsWith('actions/upload-artifact@'));
  assert.ok(ciBuildUpload, 'ci.yml build-browser-bundle must upload browser-bundle artifact');
  assert.equal(ciBuildUpload.with?.name, 'browser-bundle');
  assert.equal(ciBuildUpload.with?.['retention-days'], 1);
  assert.match(String(ciBuildUpload.with?.path ?? ''), /\bdist\b[\s\S]*\bdist-server\b/);

  const ciSuiteDownload = ciSuite.steps?.find((s) =>
    s.uses?.startsWith('actions/download-artifact@'),
  );
  assert.ok(ciSuiteDownload, 'ci.yml browser-suite must download browser-bundle artifact');
  assert.equal(ciSuiteDownload.with?.name, 'browser-bundle');
  assert.equal(ciSuite.strategy?.['fail-fast'], false);
  const expectedBrowserMatrix = [
    'e2e-seeded-desktop',
    'e2e-seeded-mobile',
    'a11y-audit',
    'ui-audit',
    'device-matrix',
  ];
  assert.deepEqual(ciSuite.strategy?.matrix?.suite, expectedBrowserMatrix);
  const ciSuiteRunStep = ciSuite.steps?.find((s) => s.run?.includes('with-prod-server.mjs'));
  assert.equal(
    ciSuiteRunStep?.env?.RATE_LIMIT_MAX_REQUESTS,
    '1000',
    'ci.yml browser-suite must preserve RATE_LIMIT_MAX_REQUESTS=1000 across all 5 seeded legs',
  );
  const ciSuiteRun = String(ciSuiteRunStep?.run ?? '');
  assert.match(
    ciSuiteRun,
    /e2e-seeded-desktop\)[\s\S]*npm run e2e:seeded -- --profile=desktop/,
    'ci.yml browser-suite must run desktop seeded E2E via scripts/with-prod-server.mjs',
  );
  assert.match(
    ciSuiteRun,
    /e2e-seeded-mobile\)[\s\S]*npm run e2e:seeded -- --profile=mobile/,
    'ci.yml browser-suite must run mobile seeded E2E via scripts/with-prod-server.mjs',
  );
  assert.match(
    ciSuiteRun,
    /a11y-audit\)[\s\S]*npm run a11y:audit -- --seed=builtin/,
    'ci.yml browser-suite must run seeded a11y:audit via scripts/with-prod-server.mjs',
  );
  assert.match(
    ciSuiteRun,
    /ui-audit\)[\s\S]*npm run ui:audit -- --seed=builtin/,
    'ci.yml browser-suite must run seeded ui:audit via scripts/with-prod-server.mjs',
  );
  assert.match(
    ciSuiteRun,
    /device-matrix\)[\s\S]*npm run device:matrix -- --seed=builtin/,
    'ci.yml browser-suite must run seeded device:matrix via scripts/with-prod-server.mjs',
  );

  const release = parsedWorkflows['release.yml'];
  const relVerify = release.jobs?.['build-and-verify'];
  const relBuild = release.jobs?.['build-browser-bundle'];
  const relAudits = release.jobs?.['browser-audits'];
  const relPublish = release.jobs?.['publish-release'];
  assert.ok(relVerify, 'release.yml must define build-and-verify');
  assert.ok(relBuild, 'release.yml must define build-browser-bundle');
  assert.ok(relAudits, 'release.yml must define browser-audits');
  assert.ok(relPublish, 'release.yml must define publish-release');
  assert.equal(
    relBuild.needs,
    undefined,
    'release.yml build-browser-bundle must run in parallel with build-and-verify',
  );
  assert.deepEqual(relAudits.needs, ['build-browser-bundle']);
  assert.equal(relAudits.strategy?.['fail-fast'], false);
  assert.deepEqual(relAudits.strategy?.matrix?.suite, expectedBrowserMatrix);
  const relAuditsRunStep = relAudits.steps?.find((s) => s.run?.includes('with-prod-server.mjs'));
  assert.equal(
    relAuditsRunStep?.env?.RATE_LIMIT_MAX_REQUESTS,
    '1000',
    'release.yml browser-audits must preserve RATE_LIMIT_MAX_REQUESTS=1000 across all 5 seeded legs',
  );
  const relAuditsRun = String(relAuditsRunStep?.run ?? '');
  assert.match(
    relAuditsRun,
    /e2e-seeded-desktop\)[\s\S]*npm run e2e:seeded -- --profile=desktop/,
    'release.yml browser-audits must run desktop seeded E2E via scripts/with-prod-server.mjs',
  );
  assert.match(
    relAuditsRun,
    /e2e-seeded-mobile\)[\s\S]*npm run e2e:seeded -- --profile=mobile/,
    'release.yml browser-audits must run mobile seeded E2E via scripts/with-prod-server.mjs',
  );
  assert.match(
    relAuditsRun,
    /a11y-audit\)[\s\S]*npm run a11y:audit -- --seed=builtin/,
    'release.yml browser-audits must run seeded a11y:audit via scripts/with-prod-server.mjs',
  );
  assert.match(
    relAuditsRun,
    /ui-audit\)[\s\S]*npm run ui:audit -- --seed=builtin/,
    'release.yml browser-audits must run seeded ui:audit via scripts/with-prod-server.mjs',
  );
  assert.match(
    relAuditsRun,
    /device-matrix\)[\s\S]*npm run device:matrix -- --seed=builtin/,
    'release.yml browser-audits must run seeded device:matrix via scripts/with-prod-server.mjs',
  );
  assert.deepEqual(relPublish.needs, ['build-and-verify', 'browser-audits']);

  const relBuildUpload = relBuild.steps?.find((s) =>
    s.uses?.startsWith('actions/upload-artifact@'),
  );
  const relAuditsDownload = relAudits.steps?.find((s) =>
    s.uses?.startsWith('actions/download-artifact@'),
  );
  assert.equal(relBuildUpload?.with?.name, 'release-browser-bundle');
  assert.equal(relBuildUpload?.with?.['retention-days'], 1);
  assert.equal(relAuditsDownload?.with?.name, 'release-browser-bundle');
});
