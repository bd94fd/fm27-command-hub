/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import type { ChildProcess } from 'node:child_process';
import { measureAsyncWithGuardrail } from '../testUtils/timingGuardrail.ts';
import {
  applyProfileEmulation,
  buildChromeLaunchArgs,
  CHROME_STDERR_MAX_BYTES,
  createErrorTracker,
  currentBundle,
  DEFAULT_BROWSER_POLL_INTERVAL_MS,
  DEFAULT_BROWSER_START_ATTEMPTS,
  ensureBrowser,
  findNewestSave,
  installFetchStub,
  reloadAndWait,
  startBrowser,
  withExpectedErrors,
  withFetchStub,
} from '../../scripts/lib/browser.mjs';

interface MockChildProcess extends EventEmitter {
  stderr: PassThrough & { unref?: () => void };
  exitCode: number | null;
  signalCode: NodeJS.Signals | null;
  killed: boolean;
  killCalls: number;
  unrefCalls: number;
  stderrUnrefCalls: number;
  kill: () => boolean;
  unref: () => void;
}

function createMockChild(): MockChildProcess {
  const emitter = new EventEmitter() as MockChildProcess;
  const stderr = new PassThrough() as PassThrough & { unref?: () => void };
  emitter.stderrUnrefCalls = 0;
  stderr.unref = () => {
    emitter.stderrUnrefCalls += 1;
  };
  emitter.stderr = stderr;
  emitter.exitCode = null;
  emitter.signalCode = null;
  emitter.killed = false;
  emitter.killCalls = 0;
  emitter.unrefCalls = 0;
  emitter.kill = () => {
    emitter.killCalls += 1;
    emitter.killed = true;
    return true;
  };
  emitter.unref = () => {
    emitter.unrefCalls += 1;
  };
  return emitter;
}

test('buildChromeLaunchArgs includes required headless Linux CI flags and port/profile', () => {
  const args = buildChromeLaunchArgs('9333', '/tmp/fm27-test-profile');

  assert.deepEqual(args, [
    '--headless=new',
    '--no-sandbox',
    '--disable-setuid-sandbox',
    '--disable-dev-shm-usage',
    '--disable-gpu',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-networking',
    '--disable-extensions',
    '--disable-sync',
    '--hide-scrollbars',
    '--remote-debugging-address=127.0.0.1',
    '--remote-debugging-port=9333',
    '--user-data-dir=/tmp/fm27-test-profile',
    'about:blank',
  ]);
  assert.equal(DEFAULT_BROWSER_START_ATTEMPTS, 120);
  assert.equal(DEFAULT_BROWSER_POLL_INTERVAL_MS, 250);
  assert.equal(CHROME_STDERR_MAX_BYTES, 4096);
});

test('startBrowser launches with piped stderr, unrefs stderr on ready, and stop() cleans up idempotently', async () => {
  const child = createMockChild();
  let capturedBinary = '';
  let capturedArgs: string[] = [];
  let capturedStdio: unknown = null;
  const removedProfiles: string[] = [];
  let fetchCalls = 0;

  const stop = await startBrowser('http://127.0.0.1:9222', {
    findChromeBinaryFn: () => '/usr/bin/google-chrome',
    makeTempProfile: () => '/tmp/fm27-browser-unit-ok',
    removeTempProfile: (dir: string) => {
      removedProfiles.push(dir);
    },
    spawnFn: ((binary: string, args: string[], opts: { stdio?: unknown }) => {
      capturedBinary = binary;
      capturedArgs = args;
      capturedStdio = opts.stdio;
      return child as unknown as ChildProcess;
    }) as unknown as typeof import('node:child_process').spawn,
    fetchJsonFn: async (url: string) => {
      fetchCalls += 1;
      assert.equal(url, 'http://127.0.0.1:9222/json/version');
      if (fetchCalls === 1) throw new Error('ECONNREFUSED');
      return { Browser: 'Chrome/146' };
    },
    pollIntervalMs: 5,
    maxAttempts: 5,
  });

  assert.equal(capturedBinary, '/usr/bin/google-chrome');
  assert.deepEqual(capturedStdio, ['ignore', 'ignore', 'pipe']);
  assert.ok(capturedArgs.includes('--disable-dev-shm-usage'));
  assert.ok(capturedArgs.includes('--remote-debugging-address=127.0.0.1'));
  assert.ok(capturedArgs.includes('--user-data-dir=/tmp/fm27-browser-unit-ok'));
  assert.equal(child.stderrUnrefCalls, 1);
  assert.equal(child.stderr.listenerCount('data'), 0);

  stop();
  stop();

  assert.equal(child.killCalls, 1);
  assert.equal(child.unrefCalls, 1);
  assert.equal(child.stderr.destroyed, true);
  assert.deepEqual(removedProfiles, ['/tmp/fm27-browser-unit-ok']);
});

test('startBrowser fails fast on early exit with code and captured stderr', async () => {
  const child = createMockChild();
  const removedProfiles: string[] = [];

  await measureAsyncWithGuardrail({
    label: 'startBrowser fail-fast before full poll interval',
    budgetMs: 1000,
    run: () =>
      assert.rejects(
        () =>
          startBrowser('http://127.0.0.1:9222', {
            findChromeBinaryFn: () => '/usr/bin/google-chrome',
            makeTempProfile: () => '/tmp/fm27-browser-unit-exit',
            removeTempProfile: (dir: string) => {
              removedProfiles.push(dir);
            },
            spawnFn: (() => {
              setTimeout(() => {
                child.stderr.write('FATAL:zygote_host_impl_linux.cc(127) No usable sandbox!\n');
                child.stderr.end();
                child.exitCode = 1;
                child.emit('exit', 1, null);
              }, 5);
              return child as unknown as ChildProcess;
            }) as unknown as typeof import('node:child_process').spawn,
            fetchJsonFn: async () => {
              throw new Error('ECONNREFUSED');
            },
            pollIntervalMs: 5000,
            maxAttempts: 20,
          }),
        (err: unknown) => {
          assert.ok(err instanceof Error);
          assert.match(err.message, /exited early \(code 1\)/);
          assert.match(err.message, /No usable sandbox!/);
          return true;
        },
      ),
  });

  assert.equal(child.stderr.destroyed, true);
  assert.deepEqual(removedProfiles, ['/tmp/fm27-browser-unit-exit']);
});

test('startBrowser fails fast on signal exit and spawn error', async () => {
  const signalChild = createMockChild();
  await assert.rejects(
    () =>
      startBrowser('http://127.0.0.1:9222', {
        findChromeBinaryFn: () => '/usr/bin/google-chrome',
        makeTempProfile: () => '/tmp/fm27-browser-unit-sig',
        removeTempProfile: () => {},
        spawnFn: (() => {
          setTimeout(() => {
            signalChild.stderr.write('Received signal 6\n');
            signalChild.stderr.end();
            signalChild.signalCode = 'SIGABRT';
            signalChild.emit('exit', null, 'SIGABRT');
          }, 5);
          return signalChild as unknown as ChildProcess;
        }) as unknown as typeof import('node:child_process').spawn,
        fetchJsonFn: async () => {
          throw new Error('ECONNREFUSED');
        },
        pollIntervalMs: 5000,
        maxAttempts: 10,
      }),
    /exited early \(signal SIGABRT\).*Received signal 6/s,
  );

  const errorChild = createMockChild();
  const removedOnError: string[] = [];
  await assert.rejects(
    () =>
      startBrowser('http://127.0.0.1:9222', {
        findChromeBinaryFn: () => '/nonexistent/chrome',
        makeTempProfile: () => '/tmp/fm27-browser-unit-enoent',
        removeTempProfile: (dir: string) => {
          removedOnError.push(dir);
        },
        spawnFn: (() => {
          setTimeout(() => {
            errorChild.emit('error', new Error('spawn /nonexistent/chrome ENOENT'));
          }, 5);
          return errorChild as unknown as ChildProcess;
        }) as unknown as typeof import('node:child_process').spawn,
        fetchJsonFn: async () => {
          throw new Error('ECONNREFUSED');
        },
        pollIntervalMs: 5000,
        maxAttempts: 10,
      }),
    /Failed to launch \/nonexistent\/chrome on http:\/\/127\.0\.0\.1:9222: spawn \/nonexistent\/chrome ENOENT/,
  );
  assert.deepEqual(removedOnError, ['/tmp/fm27-browser-unit-enoent']);
});

test('startBrowser bounds captured stderr to last 4 KiB and includes it on timeout', async () => {
  const child = createMockChild();
  const removedProfiles: string[] = [];
  const headMarker = 'HEAD_EVICTED_MARKER';
  const tailMarker = 'TAIL_DIAGNOSTIC_LINE';

  await assert.rejects(
    () =>
      startBrowser('http://127.0.0.1:9222', {
        findChromeBinaryFn: () => '/usr/bin/google-chrome',
        makeTempProfile: () => '/tmp/fm27-browser-unit-timeout',
        removeTempProfile: (dir: string) => {
          removedProfiles.push(dir);
        },
        spawnFn: (() => {
          child.stderr.write(`${headMarker}\n${'A'.repeat(2048)}\n`);
          child.stderr.write(`${'B'.repeat(4096)}\n${tailMarker}\n`);
          return child as unknown as ChildProcess;
        }) as unknown as typeof import('node:child_process').spawn,
        fetchJsonFn: async () => {
          throw new Error('ECONNREFUSED');
        },
        pollIntervalMs: 5,
        maxAttempts: 3,
      }),
    (err: unknown) => {
      assert.ok(err instanceof Error);
      assert.match(
        err.message,
        /Could not start \/usr\/bin\/google-chrome on http:\/\/127\.0\.0\.1:9222/,
      );
      assert.match(err.message, new RegExp(tailMarker));
      assert.doesNotMatch(err.message, new RegExp(headMarker));
      const stderrSection = err.message.split('Chrome stderr:\n')[1] ?? '';
      assert.ok(Buffer.byteLength(stderrSection, 'utf8') <= CHROME_STDERR_MAX_BYTES);
      return true;
    },
  );

  assert.equal(child.killCalls, 1);
  assert.equal(child.stderr.destroyed, true);
  assert.deepEqual(removedProfiles, ['/tmp/fm27-browser-unit-timeout']);
});

test('createErrorTracker scopes expected HTTP and console errors without masking unexpected or uncaught errors', async () => {
  const tracker = createErrorTracker();
  const fakeClient = { withExpectedErrors: tracker.withExpectedErrors };

  await withExpectedErrors(
    fakeClient,
    {
      http: /^500\s+.*tactical-chat/,
      console: /expected-injected-error/,
    },
    async (scope) => {
      tracker.recordHttpError('500 http://127.0.0.1:12000/api/fm27/tactical-chat');
      tracker.recordHttpError('404 http://127.0.0.1:12000/assets/missing.js');
      tracker.recordConsoleError('expected-injected-error: 500');
      tracker.recordConsoleError('unexpected-console-error');
      tracker.recordConsoleError('uncaught: expected-injected-error', { uncaught: true });

      assert.deepEqual(scope.matchedHttp, ['500 http://127.0.0.1:12000/api/fm27/tactical-chat']);
      assert.deepEqual(scope.matchedConsole, ['expected-injected-error: 500']);
    },
  );

  // Outside the scope, even previously-expected patterns record as unexpected errors.
  tracker.recordHttpError('500 http://127.0.0.1:12000/api/fm27/tactical-chat');

  assert.deepEqual(tracker.httpErrors, [
    '404 http://127.0.0.1:12000/assets/missing.js',
    '500 http://127.0.0.1:12000/api/fm27/tactical-chat',
  ]);
  assert.deepEqual(tracker.consoleErrors, [
    'unexpected-console-error',
    'uncaught: expected-injected-error',
  ]);
});

test('withFetchStub fulfills JSON, fails network requests, and always disables Fetch on exit or throw', async () => {
  type CdpMsg = { method?: string; params?: Record<string, unknown> };
  const listeners = new Set<(message: CdpMsg) => void>();
  const sent: Array<{ method: string; params?: Record<string, unknown> }> = [];
  const fakeClient = {
    send: async (method: string, params?: Record<string, unknown>) => {
      sent.push({ method, params });
      return {};
    },
    onEvent: (handler: (message: CdpMsg) => void) => {
      listeners.add(handler);
    },
    offEvent: (handler: (message: CdpMsg) => void) => {
      listeners.delete(handler);
    },
  };

  await withFetchStub(
    fakeClient,
    {
      urlPattern: '*tactical-chat*',
      status: 200,
      json: { analysisMarkdown: '## Stubbed' },
    },
    async (stub) => {
      for (const listener of listeners) {
        listener({
          method: 'Fetch.requestPaused',
          params: {
            requestId: 'req-1',
            request: { url: 'http://127.0.0.1:12000/api/fm27/tactical-chat', method: 'POST' },
          },
        });
      }
      assert.equal(stub.intercepted.length, 1);
      assert.equal(stub.intercepted[0]?.requestId, 'req-1');
    },
  );

  assert.equal(listeners.size, 0);
  assert.equal(sent[0]?.method, 'Fetch.enable');
  const fulfillCall = sent.find((entry) => entry.method === 'Fetch.fulfillRequest');
  assert.ok(fulfillCall);
  assert.equal(fulfillCall.params?.responseCode, 200);
  const decodedBody = Buffer.from(String(fulfillCall.params?.body || ''), 'base64').toString(
    'utf8',
  );
  assert.deepEqual(JSON.parse(decodedBody), { analysisMarkdown: '## Stubbed' });
  assert.equal(sent[sent.length - 1]?.method, 'Fetch.disable');

  sent.length = 0;
  await assert.rejects(
    () =>
      withFetchStub(
        fakeClient,
        { urlPattern: '*tactical-chat*', failReason: 'Failed' },
        async () => {
          for (const listener of listeners) {
            listener({
              method: 'Fetch.requestPaused',
              params: {
                requestId: 'req-2',
                request: { url: 'http://127.0.0.1:12000/api/fm27/tactical-chat', method: 'POST' },
              },
            });
          }
          throw new Error('boom');
        },
      ),
    /boom/,
  );

  assert.equal(listeners.size, 0);
  const failCall = sent.find((entry) => entry.method === 'Fetch.failRequest');
  assert.ok(failCall);
  assert.equal(failCall.params?.errorReason, 'Failed');
  assert.equal(sent[sent.length - 1]?.method, 'Fetch.disable');

  // installFetchStub restore() is idempotent
  sent.length = 0;
  const manual = await installFetchStub(fakeClient, { urlPattern: '*test*' });
  await manual.restore();
  await manual.restore();
  assert.equal(sent.filter((entry) => entry.method === 'Fetch.disable').length, 1);
});

test('applyProfileEmulation configures mobile and desktop profiles, resets user agent, and tolerates optional CDP rejections', async () => {
  const calls: Array<{ method: string; params: Record<string, unknown> | undefined }> = [];
  const mockSend = async (method: string, params?: Record<string, unknown>) => {
    calls.push({ method, params });
    return {};
  };

  const mobileProfile = {
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    mobile: true,
    touch: true,
    userAgent: 'Mozilla/5.0 Mobile Test',
  };

  await applyProfileEmulation(mockSend, mobileProfile);
  assert.deepEqual(calls, [
    { method: 'Page.bringToFront', params: undefined },
    { method: 'Network.enable', params: undefined },
    { method: 'Network.setCacheDisabled', params: { cacheDisabled: true } },
    {
      method: 'Network.emulateNetworkConditions',
      params: { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 },
    },
    {
      method: 'Emulation.setDeviceMetricsOverride',
      params: { width: 390, height: 844, deviceScaleFactor: 2, mobile: true },
    },
    {
      method: 'Emulation.setTouchEmulationEnabled',
      params: { enabled: true, maxTouchPoints: 5 },
    },
    {
      method: 'Emulation.setUserAgentOverride',
      params: { userAgent: 'Mozilla/5.0 Mobile Test' },
    },
  ]);

  // Desktop profile with null userAgent must reset the override to '' and set maxTouchPoints: 1.
  calls.length = 0;
  await applyProfileEmulation(mockSend, {
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1,
    mobile: false,
    touch: false,
    userAgent: null,
  });
  assert.deepEqual(
    calls.find((entry) => entry.method === 'Emulation.setTouchEmulationEnabled')?.params,
    { enabled: false, maxTouchPoints: 1 },
  );
  assert.deepEqual(
    calls.find((entry) => entry.method === 'Emulation.setUserAgentOverride')?.params,
    { userAgent: '' },
  );

  // Optional CDP calls must be non-fatal when unsupported by a target.
  const optionalRejected: string[] = [];
  const tolerantSend = async (method: string) => {
    optionalRejected.push(method);
    if (
      method === 'Page.bringToFront' ||
      method === 'Network.emulateNetworkConditions' ||
      method === 'Emulation.setUserAgentOverride'
    ) {
      throw new Error(`${method} unsupported`);
    }
    return {};
  };
  await applyProfileEmulation(tolerantSend, mobileProfile);
  assert.equal(optionalRejected.length, 7);

  // Required CDP calls still propagate errors.
  const failingSend = async (method: string) => {
    if (method === 'Emulation.setDeviceMetricsOverride') {
      throw new Error('metrics failed');
    }
    return {};
  };
  await assert.rejects(() => applyProfileEmulation(failingSend, mobileProfile), /metrics failed/);

  // Client object `{ send }`, `bypassServiceWorker`, and `mediaFeatures` support.
  const clientCalls: Array<{ method: string; params: Record<string, unknown> | undefined }> = [];
  const cdpClient = {
    prefix: 'tab-1',
    async send(method: string, params?: Record<string, unknown>) {
      assert.equal(this.prefix, 'tab-1');
      clientCalls.push({ method, params });
      return {};
    },
  };
  const e2eProfile = {
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1,
    mobile: false,
    touch: false,
    bypassServiceWorker: true,
    userAgent: null,
    mediaFeatures: [
      { name: 'pointer', value: 'fine' },
      { name: 'hover', value: 'hover' },
    ],
  };
  await applyProfileEmulation(cdpClient, e2eProfile);
  assert.deepEqual(clientCalls, [
    { method: 'Page.bringToFront', params: undefined },
    { method: 'Network.enable', params: undefined },
    { method: 'Network.setBypassServiceWorker', params: { bypass: true } },
    { method: 'Network.setCacheDisabled', params: { cacheDisabled: true } },
    {
      method: 'Network.emulateNetworkConditions',
      params: { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 },
    },
    {
      method: 'Emulation.setDeviceMetricsOverride',
      params: { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false },
    },
    {
      method: 'Emulation.setEmulatedMedia',
      params: {
        features: [
          { name: 'pointer', value: 'fine' },
          { name: 'hover', value: 'hover' },
        ],
      },
    },
    {
      method: 'Emulation.setTouchEmulationEnabled',
      params: { enabled: false, maxTouchPoints: 1 },
    },
    {
      method: 'Emulation.setUserAgentOverride',
      params: { userAgent: '' },
    },
  ]);

  // Explicit third options argument can enable or override bypassServiceWorker.
  clientCalls.length = 0;
  await applyProfileEmulation(cdpClient, mobileProfile, { bypassServiceWorker: true });
  assert.equal(
    clientCalls.some((entry) => entry.method === 'Network.setBypassServiceWorker'),
    true,
  );
  clientCalls.length = 0;
  await applyProfileEmulation(cdpClient, e2eProfile, { bypassServiceWorker: false });
  assert.equal(
    clientCalls.some((entry) => entry.method === 'Network.setBypassServiceWorker'),
    false,
  );

  // Invalid target throws TypeError.
  await assert.rejects(
    () => applyProfileEmulation(null as unknown as typeof mockSend, mobileProfile),
    TypeError,
  );
  await assert.rejects(
    () => applyProfileEmulation({} as unknown as typeof mockSend, mobileProfile),
    TypeError,
  );
});

test('all browser audit scripts delegate headless Chrome startup to scripts/lib/browser.mjs', () => {
  const scriptsDir = join(process.cwd(), 'scripts');
  const topLevelScripts = readdirSync(scriptsDir).filter((file) => file.endsWith('.mjs'));

  for (const file of topLevelScripts) {
    const source = readFileSync(join(scriptsDir, file), 'utf8');
    assert.equal(
      source.includes('--headless=new'),
      false,
      `${file} should delegate Chrome startup to startBrowser() from scripts/lib/browser.mjs`,
    );
    assert.equal(
      source.includes('--remote-debugging-port='),
      false,
      `${file} should not hand-roll Chrome CDP launch flags outside scripts/lib/browser.mjs`,
    );
    assert.equal(
      source.includes('new WebSocket('),
      false,
      `${file} should delegate CDP WebSocket connections to connect() from scripts/lib/browser.mjs`,
    );
  }

  const uiAuditSource = readFileSync(join(scriptsDir, 'ui-audit.mjs'), 'utf8');
  assert.match(
    uiAuditSource,
    /import\s+\{[^}]*\bensureBrowser\b[^}]*\}\s+from\s+['"]\.\/lib\/browser\.mjs['"]/,
  );
  assert.match(
    uiAuditSource,
    /import\s+\{[^}]*\bclickTab\b[^}]*\}\s+from\s+['"]\.\/lib\/browser\.mjs['"]/,
  );
  assert.match(
    uiAuditSource,
    /import\s+\{[^}]*\bconnect\b[^}]*\}\s+from\s+['"]\.\/lib\/browser\.mjs['"]/,
  );

  for (const file of topLevelScripts) {
    const source = readFileSync(join(scriptsDir, file), 'utf8');
    assert.doesNotMatch(
      source,
      /\bfunction\s+(ensureBrowser|ensureBrowserEndpoint|findNewestSave|findSave|findSavePath|newestSave|currentBundle|clickTab|waitForDownload)\b/,
      `${file} should reuse shared helpers from scripts/lib/browser.mjs instead of redefining them`,
    );
  }

  for (const file of ['a11y-audit.mjs', 'keyboard-audit.mjs', 'e2e-seeded.mjs']) {
    const source = readFileSync(join(scriptsDir, file), 'utf8');
    assert.match(
      source,
      /import\s+\{[^}]*\bapplyProfileEmulation\b[^}]*\}\s+from\s+['"]\.\/lib\/browser\.mjs['"]/,
    );
  }

  const e2eHelpersSource = readFileSync(
    join(scriptsDir, 'lib', 'e2e-scenarios', 'helpers.mjs'),
    'utf8',
  );
  assert.doesNotMatch(
    e2eHelpersSource,
    /\bfunction\s+applyProfileEmulation\b/,
    'scripts/lib/e2e-scenarios/helpers.mjs should not redefine applyProfileEmulation',
  );
});

test('ensureBrowser returns a no-op when CDP is reachable and delegates to startBrowser when unreachable', async () => {
  let beforeStartCalled = 0;
  let startCalled = 0;

  const stopReused = await ensureBrowser('http://127.0.0.1:9222', {
    fetchJsonImpl: async () => ({ Browser: 'Chrome' }),
    beforeStart: () => {
      beforeStartCalled += 1;
    },
    startBrowserImpl: async () => {
      startCalled += 1;
      return () => {};
    },
  });
  assert.equal(typeof stopReused, 'function');
  stopReused();
  assert.equal(beforeStartCalled, 0);
  assert.equal(startCalled, 0);

  let stopLaunchedCalled = 0;
  const order: string[] = [];
  const stopLaunched = await ensureBrowser('http://127.0.0.1:9222', {
    fetchJsonImpl: async () => {
      throw new Error('ECONNREFUSED');
    },
    beforeStart: async () => {
      order.push('beforeStart');
    },
    startBrowserImpl: async (cdp: string) => {
      order.push(`start:${cdp}`);
      return () => {
        stopLaunchedCalled += 1;
      };
    },
  });
  assert.deepEqual(order, ['beforeStart', 'start:http://127.0.0.1:9222']);
  stopLaunched();
  assert.equal(stopLaunchedCalled, 1);
});

test('findNewestSave resolves explicit paths and scans uploadsDir case-insensitively by mtime', () => {
  const dir = mkdtempSync(join(tmpdir(), 'fm27-save-find-'));
  try {
    const explicit = join(dir, 'custom.FM');
    writeFileSync(explicit, 'explicit');

    assert.equal(findNewestSave('custom.FM', { baseDir: dir }), explicit);
    assert.equal(findNewestSave(explicit, { baseDir: dir }), explicit);
    assert.throws(() => findNewestSave('missing.fm', { baseDir: dir }), /Save file not found/);
    assert.equal(
      findNewestSave('missing.fm', { baseDir: dir, throwOnMissingExplicit: false }),
      null,
    );
    assert.equal(findNewestSave(null, { baseDir: dir }), null);

    const uploads = join(dir, '.agents_tmp/uploads');
    mkdirSync(uploads, { recursive: true });
    const older = join(uploads, 'older.fm');
    const newer = join(uploads, 'NEWER.FM');
    const ignored = join(uploads, 'notes.txt');
    writeFileSync(older, 'old');
    writeFileSync(newer, 'new');
    writeFileSync(ignored, 'txt');
    const tOld = new Date(Date.now() - 10_000);
    const tNew = new Date(Date.now() - 1_000);
    utimesSync(older, tOld, tOld);
    utimesSync(newer, tNew, tNew);
    utimesSync(ignored, new Date(), new Date());

    assert.equal(findNewestSave(null, { baseDir: dir }), newer);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('currentBundle extracts hashed assets/index-*.js filename and returns null on error or miss', async () => {
  const matched = await currentBundle('http://localhost:12000/', {
    fetchImpl: async (url: string) => {
      assert.equal(url, 'http://localhost:12000/');
      return {
        text: async () =>
          '<html><script type="module" src="/assets/index-AbC_123-xy.js"></script></html>',
      } as Response;
    },
  });
  assert.equal(matched, 'assets/index-AbC_123-xy.js');

  const missed = await currentBundle('http://localhost:12000', {
    fetchImpl: async () =>
      ({ text: async () => '<html><body>no bundle</body></html>' }) as Response,
  });
  assert.equal(missed, null);

  const failed = await currentBundle('http://localhost:12000', {
    fetchImpl: async () => {
      throw new Error('network down');
    },
  });
  assert.equal(failed, null);
});

test('R917: reloadAndWait sets window.__fm27ReloadPending, reloads with ignoreCache, and polls sentinel-guarded predicate', async () => {
  const events: string[] = [];
  let capturedPredicate = '';
  let capturedWaitOpts: Record<string, unknown> | undefined;
  let capturedReloadParams: Record<string, unknown> | undefined;

  const client = {
    evaluate: async (expr: string) => {
      events.push(`evaluate:${expr}`);
      return true;
    },
    send: async (method: string, params?: Record<string, unknown>) => {
      events.push(`send:${method}`);
      capturedReloadParams = params;
      return {};
    },
    waitFor: async (expr: string, opts?: Record<string, unknown>) => {
      events.push('waitFor');
      capturedPredicate = expr;
      capturedWaitOpts = opts;
      return true;
    },
  };

  const result = await reloadAndWait(client, 'window.__ready === true', {
    timeout: 12345,
    interval: 150,
    label: 'hydrated save',
  });

  assert.equal(result, true);
  assert.deepEqual(events, [
    'evaluate:window.__fm27ReloadPending = true; true;',
    'send:Page.reload',
    'waitFor',
  ]);
  assert.deepEqual(capturedReloadParams, { ignoreCache: true });
  assert.equal(
    capturedPredicate,
    '!window.__fm27ReloadPending && Boolean(window.__ready === true)',
  );
  assert.deepEqual(capturedWaitOpts, {
    timeout: 12345,
    interval: 150,
    label: 'hydrated save',
  });

  // Still reloads and waits when pre-reload evaluate rejects (e.g. blank or navigating target)
  let reloadCalled = false;
  let ignoreCacheValue: unknown;
  await reloadAndWait(
    {
      evaluate: async () => {
        throw new Error('execution context destroyed');
      },
      send: async (_method: string, params?: Record<string, unknown>) => {
        reloadCalled = true;
        ignoreCacheValue = params?.ignoreCache;
        return {};
      },
      waitFor: async (expr: string) => {
        assert.equal(expr, '!window.__fm27ReloadPending && Boolean(true)');
        return 'ok';
      },
    },
    'true',
    { ignoreCache: false },
  );
  assert.equal(reloadCalled, true);
  assert.equal(ignoreCacheValue, false);
});
