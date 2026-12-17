import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const repoRoot = path.resolve(import.meta.dirname, '..', '..');

interface VercelHeaderRule {
  source: string;
  headers: Array<{ key: string; value: string }>;
}

interface VercelRewriteRule {
  source: string;
  destination: string;
}

interface VercelConfig {
  headers?: VercelHeaderRule[];
  rewrites?: VercelRewriteRule[];
}

function extractWorkerFetchedScripts(workerSource: string): string[] {
  const matches = [
    ...workerSource.matchAll(/new\s+URL\(\s*['"]\/([^'"?]+\.(?:py|js))(?:\?[^'"]*)?['"]/g),
  ];
  return [...new Set(matches.map((m) => m[1]))];
}

function extractNoCacheStaticFiles(serverSource: string): Set<string> {
  const blockMatch = serverSource.match(
    /const\s+NO_CACHE_STATIC_FILES\s*=\s*new\s+Set\(\[([\s\S]*?)\]\);/,
  );
  if (!blockMatch) {
    return new Set();
  }
  return new Set([...blockMatch[1].matchAll(/['"]([^'"]+)['"]/g)].map((m) => m[1]));
}

function extractWorkboxGlobIgnores(viteConfigSource: string): Set<string> {
  const blockMatch = viteConfigSource.match(/globIgnores:\s*\[([\s\S]*?)\]/);
  if (!blockMatch) {
    return new Set();
  }
  return new Set([...blockMatch[1].matchAll(/['"]([^'"]+)['"]/g)].map((m) => m[1]));
}

function extractRuntimeAssetsPatterns(viteConfigSource: string): RegExp[] {
  const matches = [
    ...viteConfigSource.matchAll(
      /urlPattern:\s*\n?\s*\/([^\n]+)\/([gimsuy]*),[\s\S]{0,220}?cacheName:\s*'fm-runtime-assets'/g,
    ),
  ];
  return matches.map((blockMatch) => new RegExp(blockMatch[1], blockMatch[2]));
}

function extractCompactDistPythonTargets(viteConfigSource: string): Set<string> {
  const pluginMatch = viteConfigSource.match(
    /name:\s*'compact-dist-python'[\s\S]*?const\s+targets\s*=\s*\[([\s\S]*?)\]/,
  );
  if (!pluginMatch) {
    return new Set();
  }
  return new Set([...pluginMatch[1].matchAll(/['"]([^'"]+)['"]/g)].map((m) => m[1]));
}

function auditDecoderDeploymentParity(inputs: {
  workerSource: string;
  vercelJsonRaw: string;
  serverSource: string;
  viteConfigSource: string;
}): string[] {
  const errors: string[] = [];
  const fetchedScripts = extractWorkerFetchedScripts(inputs.workerSource);
  if (fetchedScripts.length === 0) {
    errors.push('public/fm-save-worker.js: failed to parse any fetched decoder scripts');
    return errors;
  }

  const allDecoderAssets = [...new Set(['fm-save-worker.js', ...fetchedScripts])];
  const vercel = JSON.parse(inputs.vercelJsonRaw) as VercelConfig;
  const headerRules = vercel.headers ?? [];
  const spaRewrite = (vercel.rewrites ?? []).find((rule) => rule.destination === '/index.html');
  const spaRewriteRegex = spaRewrite ? new RegExp(`^${spaRewrite.source}$`) : null;

  const noCacheStaticFiles = extractNoCacheStaticFiles(inputs.serverSource);
  const globIgnores = extractWorkboxGlobIgnores(inputs.viteConfigSource);
  const runtimeAssetsPatterns = extractRuntimeAssetsPatterns(inputs.viteConfigSource);
  const compactPythonTargets = extractCompactDistPythonTargets(inputs.viteConfigSource);

  if (!spaRewriteRegex) {
    errors.push('vercel.json: missing SPA catch-all rewrite targeting /index.html');
  }
  if (runtimeAssetsPatterns.length === 0) {
    errors.push('vite.config.ts: missing fm-runtime-assets runtimeCaching urlPattern');
  }

  for (const asset of allDecoderAssets) {
    const hasNoCacheHeader = headerRules.some(
      (rule) =>
        rule.source === `/${asset}` &&
        rule.headers.some(
          (header) =>
            header.key.toLowerCase() === 'cache-control' &&
            header.value === 'no-cache, no-store, must-revalidate',
        ),
    );
    if (!hasNoCacheHeader) {
      errors.push(
        `vercel.json: missing no-cache, no-store, must-revalidate header rule for /${asset}`,
      );
    }

    if (spaRewriteRegex && spaRewriteRegex.test(`/${asset}`)) {
      errors.push(`vercel.json: SPA catch-all rewrite matches /${asset} instead of excluding it`);
    }

    if (!noCacheStaticFiles.has(asset)) {
      errors.push(`server.ts: NO_CACHE_STATIC_FILES is missing ${asset}`);
    }

    if (!globIgnores.has(`**/${asset}`)) {
      errors.push(`vite.config.ts: Workbox globIgnores is missing **/${asset}`);
    }

    if (
      runtimeAssetsPatterns.length > 0 &&
      !runtimeAssetsPatterns.some((pattern) => pattern.test(`/${asset}?v=65`))
    ) {
      errors.push(
        `vite.config.ts: fm-runtime-assets runtimeCaching pattern does not match /${asset}`,
      );
    }

    if (asset.endsWith('.py') && !compactPythonTargets.has(asset)) {
      errors.push(`vite.config.ts: compact-dist-python targets is missing ${asset}`);
    }
  }

  return errors;
}

function loadRepoDeploymentInputs() {
  return {
    workerSource: readFileSync(path.join(repoRoot, 'public/fm-save-worker.js'), 'utf8'),
    vercelJsonRaw: readFileSync(path.join(repoRoot, 'vercel.json'), 'utf8'),
    serverSource: readFileSync(path.join(repoRoot, 'server.ts'), 'utf8'),
    viteConfigSource: readFileSync(path.join(repoRoot, 'vite.config.ts'), 'utf8'),
  };
}

test('R303: all worker-fetched decoder scripts and worker entrypoint are synchronized across Vercel, Express, and Vite', () => {
  const inputs = loadRepoDeploymentInputs();
  const fetched = extractWorkerFetchedScripts(inputs.workerSource);

  assert.deepEqual(
    [...fetched].sort(),
    ['fm-save-mapper.py', 'fm_fmsave_adapter.py', 'fm_layout_patcher.py'],
    'Expected worker to fetch the three Python decoder modules',
  );

  const errors = auditDecoderDeploymentParity(inputs);
  assert.deepEqual(errors, [], `Deployment parity drift detected:\n${errors.join('\n')}`);
});

test('R303: parity audit fails when any decoder .py or .js asset is omitted from vercel.json, server.ts, or vite.config.ts', () => {
  const base = loadRepoDeploymentInputs();

  // 1. Omitted from vercel.json no-cache headers
  const parsedVercelNoHeader = JSON.parse(base.vercelJsonRaw) as VercelConfig;
  parsedVercelNoHeader.headers = (parsedVercelNoHeader.headers ?? []).filter(
    (rule) => rule.source !== '/fm_fmsave_adapter.py',
  );
  assert.ok(
    auditDecoderDeploymentParity({
      ...base,
      vercelJsonRaw: JSON.stringify(parsedVercelNoHeader),
    }).some(
      (err) =>
        err.includes('vercel.json: missing no-cache') && err.includes('fm_fmsave_adapter.py'),
    ),
  );

  // 2. Omitted from vercel.json SPA rewrite exclusions
  assert.ok(
    auditDecoderDeploymentParity({
      ...base,
      vercelJsonRaw: base.vercelJsonRaw.replace('|fm_fmsave_adapter\\\\.py', ''),
    }).some((err) => err.includes('SPA catch-all rewrite matches /fm_fmsave_adapter.py')),
  );

  // 3. Omitted from server.ts NO_CACHE_STATIC_FILES
  assert.ok(
    auditDecoderDeploymentParity({
      ...base,
      serverSource: base.serverSource.replace("  'fm_fmsave_adapter.py',\n", ''),
    }).some((err) =>
      err.includes('server.ts: NO_CACHE_STATIC_FILES is missing fm_fmsave_adapter.py'),
    ),
  );

  // 4. Omitted from vite.config.ts globIgnores
  assert.ok(
    auditDecoderDeploymentParity({
      ...base,
      viteConfigSource: base.viteConfigSource.replace(
        "            '**/fm_fmsave_adapter.py',\n",
        '',
      ),
    }).some((err) => err.includes('globIgnores is missing **/fm_fmsave_adapter.py')),
  );

  // 5. Omitted from vite.config.ts runtimeCaching
  assert.ok(
    auditDecoderDeploymentParity({
      ...base,
      viteConfigSource: base.viteConfigSource.replace('|fm_fmsave_adapter\\.py', ''),
    }).some((err) => err.includes('runtimeCaching pattern does not match /fm_fmsave_adapter.py')),
  );

  // 6. Omitted from vite.config.ts compact-dist-python
  assert.ok(
    auditDecoderDeploymentParity({
      ...base,
      viteConfigSource: base.viteConfigSource.replace("'fm_fmsave_adapter.py', ", ''),
    }).some((err) => err.includes('compact-dist-python targets is missing fm_fmsave_adapter.py')),
  );

  // 7. New decoder .py script added to worker without updating configs
  const workerWithExtraPy = `${base.workerSource}\nconst extraUrl = new URL('/fm_future_helper.py?v=63', self.location.origin).href;\n`;
  const extraPyErrors = auditDecoderDeploymentParity({
    ...base,
    workerSource: workerWithExtraPy,
  });
  assert.equal(
    extraPyErrors.length,
    6,
    `Expected 6 parity errors for unconfigured .py script, got: ${extraPyErrors.join('; ')}`,
  );

  // 8. Worker .js entrypoint omitted from vercel.json rewrite exclusions
  assert.ok(
    auditDecoderDeploymentParity({
      ...base,
      vercelJsonRaw: base.vercelJsonRaw.replace('|fm-save-worker\\\\.js', ''),
    }).some((err) => err.includes('SPA catch-all rewrite matches /fm-save-worker.js')),
  );
});

test('R303: vercel.json preserves required security headers on /(.*)', () => {
  const vercel = JSON.parse(
    readFileSync(path.join(repoRoot, 'vercel.json'), 'utf8'),
  ) as VercelConfig;
  const globalRule = (vercel.headers ?? []).find((rule) => rule.source === '/(.*)');
  assert.ok(globalRule, 'vercel.json must keep global /(.*) security headers rule');
  const keys = new Set(globalRule.headers.map((h) => h.key));
  for (const required of [
    'Content-Security-Policy',
    'X-Content-Type-Options',
    'X-Frame-Options',
    'Referrer-Policy',
  ]) {
    assert.ok(keys.has(required), `vercel.json /(.*) rule must preserve ${required}`);
  }
});
