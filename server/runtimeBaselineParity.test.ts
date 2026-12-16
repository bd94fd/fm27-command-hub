import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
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
  assert.equal(workflowFiles.length, 6, 'Expected all 6 GitHub Actions workflows');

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
});

test('auto-merge workflow safely enables squash auto-merge on non-draft same-repo PRs targeting main', () => {
  const workflow = read('.github/workflows/auto-merge.yml');

  assert.match(workflow, /pull_request:/, 'auto-merge.yml must trigger on pull_request');
  assert.match(workflow, /branches:\s*\[main\]/, 'auto-merge.yml must target main');
  assert.match(
    workflow,
    /types:\s*\[opened,\s*reopened,\s*ready_for_review\]/,
    'auto-merge.yml must trigger on opened, reopened, and ready_for_review',
  );
  assert.match(workflow, /contents:\s*write/, 'auto-merge.yml must declare contents: write');
  assert.match(
    workflow,
    /pull-requests:\s*write/,
    'auto-merge.yml must declare pull-requests: write',
  );
  assert.match(
    workflow,
    /!github\.event\.pull_request\.draft\s*&&\s*github\.event\.pull_request\.head\.repo\.full_name\s*==\s*github\.repository/,
    'auto-merge.yml must guard against draft and fork pull requests',
  );
  assert.match(
    workflow,
    /GH_TOKEN:\s*\$\{\{\s*secrets\.GITHUB_TOKEN\s*\}\}/,
    'auto-merge.yml must pass GITHUB_TOKEN via GH_TOKEN env var',
  );
  assert.match(
    workflow,
    /PR_URL:\s*\$\{\{\s*github\.event\.pull_request\.html_url\s*\}\}/,
    'auto-merge.yml must pass PR URL via PR_URL env var',
  );
  assert.match(
    workflow,
    /run:\s*gh pr merge "\$PR_URL" --auto --squash/,
    'auto-merge.yml must enable squash auto-merge using the PR_URL env var',
  );
});
