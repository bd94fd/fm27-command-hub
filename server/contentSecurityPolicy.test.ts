import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_POSTHOG_HOST } from '../src/utils/telemetry.ts';
import { buildContentSecurityPolicy } from './contentSecurityPolicy.ts';

test('production sends an enforcing policy that blocks new code and exfiltration', () => {
  const csp = buildContentSecurityPolicy('production');
  assert.equal(csp.enabled, true);
  if (!csp.enabled) return;
  const d = csp.directives;

  assert.deepEqual(d['default-src'], ["'self'"]);
  assert.deepEqual(d['object-src'], ["'none'"]);
  assert.deepEqual(d['base-uri'], ["'self'"]);
  assert.deepEqual(d['form-action'], ["'self'"]);
  assert.deepEqual(d['frame-ancestors'], ["'self'"]);
  assert.ok(!('unsafe-eval' in d), 'unsafe-eval is not needed');
  assert.ok(!d['script-src'].includes('*'), 'no wildcard script source');
  assert.ok(!d['connect-src'].includes('*'), 'no wildcard connect source');
});

test('production allows explicit US and EU PostHog ingest origins without asset origins or wildcards', () => {
  const csp = buildContentSecurityPolicy('production');
  if (!csp.enabled) throw new Error('expected enforcement');
  const scriptSrc = csp.directives['script-src'];
  const connectSrc = csp.directives['connect-src'];

  assert.equal(DEFAULT_POSTHOG_HOST, 'https://eu.i.posthog.com');
  assert.ok(
    connectSrc.includes('https://us.i.posthog.com'),
    'connect-src must allow US PostHog ingest',
  );
  assert.ok(connectSrc.includes(DEFAULT_POSTHOG_HOST), 'connect-src must allow EU PostHog ingest');
  assert.ok(
    !connectSrc.includes('https://us-assets.i.posthog.com'),
    'connect-src must not allow unused US PostHog assets',
  );
  assert.ok(
    !connectSrc.includes('https://eu-assets.i.posthog.com'),
    'connect-src must not allow unused EU PostHog assets',
  );
  assert.ok(
    !scriptSrc.includes('https://us-assets.i.posthog.com'),
    'script-src must not allow unused US PostHog assets',
  );
  assert.ok(
    !scriptSrc.includes('https://eu-assets.i.posthog.com'),
    'script-src must not allow unused EU PostHog assets',
  );
  assert.ok(
    !scriptSrc.some((source) => source.includes('*') && source.includes('posthog')),
    'script-src must not use wildcard PostHog origins',
  );
  assert.ok(
    !connectSrc.some((source) => source.includes('*') && source.includes('posthog')),
    'connect-src must not use wildcard PostHog origins',
  );
});

test('production allows exactly the sources the decoder needs', () => {
  const csp = buildContentSecurityPolicy('production');
  if (!csp.enabled) throw new Error('expected enforcement');
  assert.ok(csp.directives['script-src'].includes("'wasm-unsafe-eval'"));
  assert.ok(csp.directives['script-src'].includes('https://cdn.jsdelivr.net/pyodide/'));
  assert.ok(
    !csp.directives['script-src'].includes('https://cdn.jsdelivr.net'),
    'bare cdn.jsdelivr.net origin must not be allowed in script-src',
  );
  assert.ok(csp.directives['connect-src'].includes('https://cdn.jsdelivr.net'));
  // micropip installs the fmsave wheel from PyPI on first use.
  assert.ok(csp.directives['connect-src'].includes('https://pypi.org'));
  assert.ok(csp.directives['connect-src'].includes('https://files.pythonhosted.org'));
  assert.ok(csp.directives['worker-src'].includes('blob:'));
});

test('development keeps the policy off so Vite hot reload still works', () => {
  assert.deepEqual(buildContentSecurityPolicy('development'), { enabled: false });
  assert.deepEqual(buildContentSecurityPolicy('test'), { enabled: false });
});

test('vercel.json stays in exact CSP, security-header, and no-cache parity with production server.ts', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const raw = fs.readFileSync(path.resolve(process.cwd(), 'vercel.json'), 'utf8');
  const parsed = JSON.parse(raw) as {
    headers?: Array<{
      source: string;
      headers: Array<{ key: string; value: string }>;
    }>;
    rewrites?: Array<{ source: string; destination: string }>;
  };

  const csp = buildContentSecurityPolicy('production');
  if (!csp.enabled) throw new Error('expected production CSP');
  const expectedCsp = Object.entries(csp.directives)
    .map(([directive, values]) =>
      values.length > 0 ? `${directive} ${values.join(' ')}` : directive,
    )
    .join('; ');

  const rootHeaders = parsed.headers?.find((entry) => entry.source === '/(.*)')?.headers ?? [];
  const headerMap = new Map(rootHeaders.map((h) => [h.key.toLowerCase(), h.value]));
  assert.equal(headerMap.get('content-security-policy'), expectedCsp);
  assert.equal(headerMap.get('x-content-type-options'), 'nosniff');
  assert.equal(headerMap.get('x-frame-options'), 'SAMEORIGIN');
  assert.equal(headerMap.get('referrer-policy'), 'no-referrer');

  for (const noCacheSource of [
    '/sw.js',
    '/fm-save-worker.js',
    '/fm-save-mapper.py',
    '/index.html',
  ]) {
    const rule = parsed.headers?.find((entry) => entry.source === noCacheSource);
    const cacheHeader = rule?.headers.find((h) => h.key.toLowerCase() === 'cache-control')?.value;
    assert.equal(
      cacheHeader,
      'no-cache, no-store, must-revalidate',
      `${noCacheSource} must disable caching`,
    );
  }

  const spaRewrite = parsed.rewrites?.find((entry) => entry.destination === '/index.html');
  assert.ok(spaRewrite, 'vercel.json must rewrite app routes to /index.html');
  assert.match(spaRewrite.source, /api\//);
});
