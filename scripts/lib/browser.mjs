/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared Chromium-over-CDP plumbing for the browser scripts: launching a
 * disposable browser, a small client, waiting on a condition, attaching files
 * to a hidden input, and capturing downloads. No npm dependency; Node 22
 * supplies WebSocket and fetch.
 */

import { spawn } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  unlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join, resolve as resolvePath } from 'node:path';

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Removes stale `.json` and `.crdownload` files from `downloadDir` before
 * triggering a fresh backup export so leftover files from earlier runs cannot
 * produce a false pass.
 * @param {string} downloadDir
 */
export function cleanJsonDownloads(downloadDir) {
  mkdirSync(downloadDir, { recursive: true });
  for (const file of readdirSync(downloadDir)) {
    if (file.endsWith('.json') || file.endsWith('.crdownload')) {
      try {
        unlinkSync(join(downloadDir, file));
      } catch {
        // Ignore transient unlink races during cleanup.
      }
    }
  }
}

/**
 * Validates that `filePath` is a non-empty, parseable JSON campaign backup
 * containing squad player data.
 * @param {string} filePath
 * @param {{ minBytes?: number }} [options]
 * @returns {{
 *   valid: boolean;
 *   path: string;
 *   size: number;
 *   playerCount: number;
 *   parsed: Record<string, unknown> | null;
 *   error?: string;
 * }}
 */
export function validateJsonBackupFile(filePath, { minBytes = 1 } = {}) {
  if (!existsSync(filePath)) {
    return {
      valid: false,
      path: filePath,
      size: 0,
      playerCount: 0,
      parsed: null,
      error: `Backup file does not exist: ${filePath}`,
    };
  }
  const size = statSync(filePath).size;
  if (size < minBytes) {
    return {
      valid: false,
      path: filePath,
      size,
      playerCount: 0,
      parsed: null,
      error: `Backup file is too small (${size} bytes < ${minBytes} bytes)`,
    };
  }
  let parsed = null;
  try {
    parsed = JSON.parse(readFileSync(filePath, 'utf8'));
  } catch (err) {
    return {
      valid: false,
      path: filePath,
      size,
      playerCount: 0,
      parsed: null,
      error: `Backup file is not valid JSON: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
  const players = Array.isArray(parsed?.players) ? parsed.players : null;
  const playerCount = players ? players.length : 0;
  if (playerCount <= 0) {
    return {
      valid: false,
      path: filePath,
      size,
      playerCount: 0,
      parsed,
      error: 'Backup JSON does not contain any squad players',
    };
  }
  return {
    valid: true,
    path: filePath,
    size,
    playerCount,
    parsed,
  };
}

/**
 * Polls `downloadDir` until a `.json` backup file appears, reaches at least
 * `minBytes`, parses as valid JSON, and contains non-empty squad player data.
 * When `trigger` is provided, stale `.json`/`.crdownload` files are cleaned
 * before invoking `trigger()`.
 * @param {string} downloadDir
 * @param {{
 *   timeout?: number;
 *   interval?: number;
 *   minBytes?: number;
 *   trigger?: () => Promise<void> | void;
 * }} [options]
 * @returns {Promise<{
 *   valid: true;
 *   path: string;
 *   size: number;
 *   playerCount: number;
 *   parsed: Record<string, unknown>;
 * }>}
 */
export async function waitForJsonDownload(
  downloadDir,
  { timeout = 60000, interval = 250, minBytes = 1, trigger = undefined } = {},
) {
  if (typeof trigger === 'function') {
    cleanJsonDownloads(downloadDir);
    await trigger();
  }
  const deadline = Date.now() + timeout;
  let lastError = `No .json backup download appeared in ${downloadDir}`;
  while (Date.now() < deadline) {
    const files = existsSync(downloadDir)
      ? readdirSync(downloadDir).filter(
          (file) => file.endsWith('.json') && !file.endsWith('.crdownload'),
        )
      : [];
    for (const file of files) {
      const fullPath = join(downloadDir, file);
      const result = validateJsonBackupFile(fullPath, { minBytes });
      if (result.valid && result.parsed) {
        return {
          valid: true,
          path: result.path,
          size: result.size,
          playerCount: result.playerCount,
          parsed: result.parsed,
        };
      }
      if (result.error) {
        lastError = result.error;
      }
    }
    await sleep(interval);
  }
  throw new Error(lastError);
}

/**
 * Polls `downloadDir` until a downloaded file matching `extension` reaches at
 * least `minBytes`.
 * @param {string} downloadDir
 * @param {{ timeout?: number; interval?: number; extension?: string; minBytes?: number }} [options]
 * @returns {Promise<string>}
 */
export async function waitForDownload(
  downloadDir,
  { timeout = 30000, interval = 250, extension = '.json', minBytes = 1 } = {},
) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const files = existsSync(downloadDir)
      ? readdirSync(downloadDir).filter(
          (file) => file.endsWith(extension) && !file.endsWith('.crdownload'),
        )
      : [];
    if (files.length > 0) {
      const fullPath = join(downloadDir, files[0]);
      if (statSync(fullPath).size >= minBytes) return fullPath;
    }
    await sleep(interval);
  }
  throw new Error(`No ${extension} download appeared in ${downloadDir}`);
}

export function findChromeBinary() {
  if (process.env.CHROME_BIN) return process.env.CHROME_BIN;
  for (const candidate of [
    '/usr/bin/chromium',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium-browser',
    '/usr/bin/chrome',
  ]) {
    if (existsSync(candidate)) return candidate;
  }
  return 'chromium';
}

export async function fetchJson(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url} -> ${response.status}`);
  return response.json();
}

export const CHROME_STDERR_MAX_BYTES = 4096;
export const DEFAULT_BROWSER_START_ATTEMPTS = 120;
export const DEFAULT_BROWSER_POLL_INTERVAL_MS = 250;

/**
 * Builds the headless Chromium launch flags suitable for Linux CI containers
 * and local CDP runs.
 * @param {string} port
 * @param {string} profile
 * @returns {string[]}
 */
export function buildChromeLaunchArgs(port, profile) {
  return [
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
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profile}`,
    'about:blank',
  ];
}

/**
 * Waits for `ms` milliseconds or until `abortPromise` resolves, clearing the
 * timer so no dangling handle remains.
 * @param {number} ms
 * @param {Promise<void>} abortPromise
 * @returns {Promise<void>}
 */
function sleepOrSettled(ms, abortPromise) {
  let timer;
  const delay = new Promise((resolve) => {
    timer = setTimeout(resolve, ms);
  });
  return Promise.race([delay, abortPromise]).finally(() => {
    clearTimeout(timer);
  });
}

/**
 * Briefly waits for a child stderr stream to finish flushing after exit so
 * final error output is included in diagnostics.
 * @param {import('node:stream').Readable | null | undefined} stream
 * @param {number} [timeoutMs]
 * @returns {Promise<void>}
 */
function waitForStderrDrain(stream, timeoutMs = 50) {
  if (!stream || stream.destroyed || stream.readableEnded) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      stream.removeListener('end', done);
      stream.removeListener('close', done);
      resolve();
    };
    const timer = setTimeout(done, timeoutMs);
    stream.once('end', done);
    stream.once('close', done);
  });
}

/**
 * Launches a throwaway headless Chromium and resolves once the endpoint answers.
 * @param {string} cdp
 * @param {{
 *   spawnFn?: typeof spawn;
 *   fetchJsonFn?: typeof fetchJson;
 *   findChromeBinaryFn?: typeof findChromeBinary;
 *   maxAttempts?: number;
 *   pollIntervalMs?: number;
 *   maxStderrBytes?: number;
 *   makeTempProfile?: () => string;
 *   removeTempProfile?: (dir: string) => void;
 * }} [options]
 * @returns {Promise<() => void>}
 */
export async function startBrowser(cdp, options = undefined) {
  const {
    spawnFn = spawn,
    fetchJsonFn = fetchJson,
    findChromeBinaryFn = findChromeBinary,
    maxAttempts = DEFAULT_BROWSER_START_ATTEMPTS,
    pollIntervalMs = DEFAULT_BROWSER_POLL_INTERVAL_MS,
    maxStderrBytes = CHROME_STDERR_MAX_BYTES,
    makeTempProfile = () => mkdtempSync(join(tmpdir(), 'fm27-browser-')),
    removeTempProfile = (dir) =>
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }),
  } = options ?? {};

  const port = new URL(cdp).port || '9222';
  const binary = findChromeBinaryFn();
  const profile = makeTempProfile();
  const child = spawnFn(binary, buildChromeLaunchArgs(port, profile), {
    stdio: ['ignore', 'ignore', 'pipe'],
  });

  let stderrBuf = Buffer.alloc(0);
  /** @param {Buffer | string} chunk */
  const onStderrData = (chunk) => {
    const next = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), 'utf8');
    if (next.length >= maxStderrBytes) {
      stderrBuf = next.subarray(next.length - maxStderrBytes);
      return;
    }
    const combined = Buffer.concat([stderrBuf, next]);
    stderrBuf =
      combined.length > maxStderrBytes
        ? combined.subarray(combined.length - maxStderrBytes)
        : combined;
  };
  const onStderrError = () => {
    // Ignore pipe errors during teardown.
  };

  if (child.stderr) {
    child.stderr.on('data', onStderrData);
    child.stderr.on('error', onStderrError);
  }

  /** @type {Error | null} */
  let spawnError = null;
  /** @type {{ code: number | null; signal: NodeJS.Signals | null } | null} */
  let exitInfo = null;
  let resolveSettled = () => {};
  const settled = new Promise((resolve) => {
    resolveSettled = resolve;
  });

  child.once('error', (err) => {
    spawnError = err;
    resolveSettled();
  });
  child.once('exit', (code, signal) => {
    exitInfo = { code, signal };
    resolveSettled();
  });

  const formatStderrSuffix = () => {
    const text = stderrBuf.toString('utf8').trim();
    return text ? `\nChrome stderr:\n${text}` : '';
  };

  const cleanupProfile = () => {
    try {
      removeTempProfile(profile);
    } catch {
      // Chromium may still be flushing the profile; a stray temp dir is harmless.
    }
  };

  const cleanupStderr = () => {
    if (!child.stderr) return;
    child.stderr.removeListener('data', onStderrData);
    if (!child.stderr.destroyed) {
      child.stderr.destroy();
    }
  };

  const terminateChild = () => {
    if (child.exitCode === null && child.signalCode === null) {
      try {
        child.kill();
      } catch {
        // Process already exited.
      }
    }
    if (typeof child.unref === 'function') {
      child.unref();
    }
  };

  let stopped = false;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    cleanupStderr();
    terminateChild();
    cleanupProfile();
  };

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    await sleepOrSettled(pollIntervalMs, settled);
    if (spawnError) {
      await waitForStderrDrain(child.stderr);
      stop();
      throw new Error(
        `Failed to launch ${binary} on ${cdp}: ${spawnError.message}. Set CHROME_BIN or pass --cdp.${formatStderrSuffix()}`,
      );
    }
    if (exitInfo) {
      await waitForStderrDrain(child.stderr);
      stop();
      const exitReason = exitInfo.signal ? `signal ${exitInfo.signal}` : `code ${exitInfo.code}`;
      throw new Error(
        `${binary} exited early (${exitReason}) before ${cdp} became ready. Set CHROME_BIN or pass --cdp.${formatStderrSuffix()}`,
      );
    }
    try {
      await fetchJsonFn(`${cdp}/json/version`);
      if (child.stderr) {
        child.stderr.removeListener('data', onStderrData);
        child.stderr.resume();
        if (typeof child.stderr.unref === 'function') {
          child.stderr.unref();
        }
      }
      return stop;
    } catch {
      // still booting
    }
    if (spawnError) {
      await waitForStderrDrain(child.stderr);
      stop();
      throw new Error(
        `Failed to launch ${binary} on ${cdp}: ${spawnError.message}. Set CHROME_BIN or pass --cdp.${formatStderrSuffix()}`,
      );
    }
    if (exitInfo) {
      await waitForStderrDrain(child.stderr);
      stop();
      const exitReason = exitInfo.signal ? `signal ${exitInfo.signal}` : `code ${exitInfo.code}`;
      throw new Error(
        `${binary} exited early (${exitReason}) before ${cdp} became ready. Set CHROME_BIN or pass --cdp.${formatStderrSuffix()}`,
      );
    }
  }

  stop();
  const timeoutSeconds = Math.max(1, Math.round((maxAttempts * pollIntervalMs) / 1000));
  throw new Error(
    `Could not start ${binary} on ${cdp} within ${timeoutSeconds}s. Set CHROME_BIN or pass --cdp.${formatStderrSuffix()}`,
  );
}

/**
 * Ensures a CDP endpoint is reachable on `cdp`. Returns a no-op cleanup
 * function when a browser is already running, or invokes an optional
 * `beforeStart` hook and launches a disposable headless browser via
 * `startBrowser`.
 *
 * @param {string} cdp
 * @param {{
 *   beforeStart?: () => Promise<void> | void;
 *   fetchJsonImpl?: (url: string) => Promise<unknown>;
 *   startBrowserImpl?: typeof startBrowser;
 *   [key: string]: unknown;
 * }} [options]
 * @returns {Promise<() => void>}
 */
export async function ensureBrowser(cdp, options = {}) {
  const {
    beforeStart,
    fetchJsonImpl = fetchJson,
    startBrowserImpl = startBrowser,
    ...startOptions
  } = options;
  try {
    await fetchJsonImpl(`${cdp}/json/version`);
    return () => {};
  } catch {
    if (typeof beforeStart === 'function') {
      await beforeStart();
    }
    return startBrowserImpl(cdp, startOptions);
  }
}

/**
 * Resolves an explicit `.fm` save path or returns the newest `.fm` file in
 * `uploadsDir` (case-insensitive).
 *
 * @param {string | null | undefined} explicitPath
 * @param {{
 *   baseDir?: string;
 *   uploadsDir?: string;
 *   throwOnMissingExplicit?: boolean;
 * }} [options]
 * @returns {string | null}
 */
export function findNewestSave(
  explicitPath,
  {
    baseDir = process.cwd(),
    uploadsDir = '.agents_tmp/uploads',
    throwOnMissingExplicit = true,
  } = {},
) {
  if (explicitPath) {
    const abs = isAbsolute(explicitPath) ? explicitPath : resolvePath(baseDir, explicitPath);
    if (!existsSync(abs)) {
      if (throwOnMissingExplicit) {
        throw new Error(`Save file not found: ${abs}`);
      }
      return null;
    }
    return abs;
  }
  const dir = isAbsolute(uploadsDir) ? uploadsDir : resolvePath(baseDir, uploadsDir);
  if (!existsSync(dir)) return null;
  const candidates = readdirSync(dir)
    .filter((name) => name.toLowerCase().endsWith('.fm'))
    .map((name) => {
      const full = join(dir, name);
      return { full, mtime: statSync(full).mtimeMs };
    })
    .sort((a, b) => b.mtime - a.mtime);
  return candidates[0]?.full ?? null;
}

/**
 * Fetches the index HTML from `url` and returns the hashed `assets/index-*.js`
 * bundle filename, or `null` when unreachable or unmatched.
 *
 * @param {string} url
 * @param {{ fetchImpl?: (url: string) => Promise<{ text: () => Promise<string> }> }} [options]
 * @returns {Promise<string | null>}
 */
export async function currentBundle(url, { fetchImpl = fetch } = {}) {
  try {
    const response = await fetchImpl(`${url.replace(/\/$/, '')}/`);
    const html = await response.text();
    return (html.match(/assets\/index-[A-Za-z0-9_-]+\.js/) || [null])[0];
  } catch {
    return null;
  }
}

/**
 * Tests whether a string matches a RegExp or predicate matcher.
 * @param {RegExp | ((value: string) => boolean) | undefined} matcher
 * @param {string} value
 * @returns {boolean}
 */
function matchesErrorRule(matcher, value) {
  if (!matcher) return false;
  if (matcher instanceof RegExp) return matcher.test(value);
  if (typeof matcher === 'function') return Boolean(matcher(value));
  return false;
}

/**
 * Tracks unexpected browser console/runtime and HTTP >= 400 errors while
 * allowing narrow scoped blocks to expect intentionally injected failures
 * without polluting the final zero-error assertions.
 */
export function createErrorTracker() {
  /** @type {string[]} */
  const consoleErrors = [];
  /** @type {string[]} */
  const httpErrors = [];
  /**
   * @type {Array<{
   *   console?: RegExp | ((value: string) => boolean);
   *   http?: RegExp | ((value: string) => boolean);
   *   allowUncaught?: boolean;
   *   matchedConsole: string[];
   *   matchedHttp: string[];
   * }>}
   */
  const scopes = [];

  /**
   * Records a console or uncaught exception entry.
   * @param {string} message
   * @param {{ uncaught?: boolean }} [options]
   */
  const recordConsoleError = (message, options = undefined) => {
    const uncaught = Boolean(options?.uncaught);
    for (let i = scopes.length - 1; i >= 0; i -= 1) {
      const scope = scopes[i];
      if (uncaught && !scope.allowUncaught) continue;
      if (matchesErrorRule(scope.console, message)) {
        scope.matchedConsole.push(message);
        return;
      }
    }
    consoleErrors.push(message);
  };

  /**
   * Records an HTTP >= 400 response entry.
   * @param {string} entry
   */
  const recordHttpError = (entry) => {
    for (let i = scopes.length - 1; i >= 0; i -= 1) {
      const scope = scopes[i];
      if (matchesErrorRule(scope.http, entry)) {
        scope.matchedHttp.push(entry);
        return;
      }
    }
    httpErrors.push(entry);
  };

  /**
   * Runs `fn` inside a narrow expected-error scope. Only errors matching the
   * provided `console` or `http` matchers are diverted into the scope; all
   * other errors (and uncaught exceptions by default) still fail the run.
   * @template T
   * @param {{
   *   console?: RegExp | ((value: string) => boolean);
   *   http?: RegExp | ((value: string) => boolean);
   *   allowUncaught?: boolean;
   * }} spec
   * @param {(scope: { matchedConsole: string[]; matchedHttp: string[] }) => Promise<T>} fn
   * @returns {Promise<T>}
   */
  const withExpectedErrors = async (spec, fn) => {
    const scope = {
      console: spec?.console,
      http: spec?.http,
      allowUncaught: Boolean(spec?.allowUncaught),
      matchedConsole: [],
      matchedHttp: [],
    };
    scopes.push(scope);
    try {
      return await fn(scope);
    } finally {
      const idx = scopes.lastIndexOf(scope);
      if (idx !== -1) scopes.splice(idx, 1);
    }
  };

  return {
    consoleErrors,
    httpErrors,
    recordConsoleError,
    recordHttpError,
    withExpectedErrors,
  };
}

/**
 * Convenience wrapper around `client.withExpectedErrors` for scripts.
 * @template T
 * @param {{ withExpectedErrors: ReturnType<typeof createErrorTracker>['withExpectedErrors'] }} client
 * @param {{
 *   console?: RegExp | ((value: string) => boolean);
 *   http?: RegExp | ((value: string) => boolean);
 *   allowUncaught?: boolean;
 * }} spec
 * @param {(scope: { matchedConsole: string[]; matchedHttp: string[] }) => Promise<T>} fn
 * @returns {Promise<T>}
 */
export function withExpectedErrors(client, spec, fn) {
  return client.withExpectedErrors(spec, fn);
}

/**
 * Installs a CDP `Fetch` request stub on `client` and returns a controller
 * with `intercepted` records and an idempotent async `restore()` teardown.
 *
 * Callers can specify declarative `json`/`body` + `status`, a declarative
 * `failReason` (passed to `Fetch.failRequest`), or a custom `onRequest` handler.
 *
 * @param {{
 *   send: (method: string, params?: Record<string, unknown>) => Promise<unknown>;
 *   onEvent: (handler: (message: { method?: string; params?: Record<string, unknown> }) => void) => void;
 *   offEvent: (handler: (message: { method?: string; params?: Record<string, unknown> }) => void) => void;
 * }} client
 * @param {{
 *   urlPattern?: string;
 *   patterns?: Array<Record<string, unknown>>;
 *   status?: number;
 *   headers?: Array<{ name: string; value: string }>;
 *   json?: unknown;
 *   body?: string | Buffer;
 *   failReason?: string;
 *   onRequest?: (
 *     params: Record<string, unknown>,
 *     controls: {
 *       fulfillJson: (payload: unknown, status?: number, headers?: Array<{ name: string; value: string }>) => Promise<void>;
 *       fulfill: (opts: { status?: number; body?: string | Buffer; headers?: Array<{ name: string; value: string }> }) => Promise<void>;
 *       fail: (errorReason?: string) => Promise<void>;
 *       continueRequest: () => Promise<void>;
 *     },
 *   ) => void | Promise<void>;
 * }} [options]
 * @returns {Promise<{
 *   intercepted: Array<{ requestId: string; url: string; method: string }>;
 *   restore: () => Promise<void>;
 * }>}
 */
export async function installFetchStub(client, options = undefined) {
  const {
    urlPattern = '*',
    patterns = undefined,
    status = 200,
    headers = undefined,
    json = undefined,
    body = undefined,
    failReason = undefined,
    onRequest = undefined,
  } = options ?? {};

  /** @type {Array<{ requestId: string; url: string; method: string }>} */
  const intercepted = [];
  let active = true;

  /**
   * @param {string} requestId
   * @param {{ status?: number; body?: string | Buffer; headers?: Array<{ name: string; value: string }> }} opts
   */
  const fulfillRequest = async (requestId, opts) => {
    const rawBody = opts.body ?? '';
    const encodedBody = Buffer.isBuffer(rawBody)
      ? rawBody.toString('base64')
      : Buffer.from(String(rawBody), 'utf8').toString('base64');
    await client
      .send('Fetch.fulfillRequest', {
        requestId,
        responseCode: opts.status ?? 200,
        responseHeaders: opts.headers ?? [{ name: 'Content-Type', value: 'application/json' }],
        body: encodedBody,
      })
      .catch(() => {
        // Ignore teardown races if the target closed or Fetch was disabled mid-flight.
      });
  };

  /**
   * @param {{ method?: string; params?: Record<string, unknown> }} message
   */
  const handler = (message) => {
    if (!active || message.method !== 'Fetch.requestPaused') return;
    const params = message.params ?? {};
    const requestId = typeof params.requestId === 'string' ? params.requestId : '';
    if (!requestId) return;
    const req = /** @type {{ url?: string; method?: string } | undefined} */ (params.request);
    intercepted.push({
      requestId,
      url: typeof req?.url === 'string' ? req.url : '',
      method: typeof req?.method === 'string' ? req.method : 'GET',
    });

    const controls = {
      fulfillJson: (payload, responseCode = 200, responseHeaders = undefined) =>
        fulfillRequest(requestId, {
          status: responseCode,
          body: JSON.stringify(payload),
          headers: responseHeaders ?? [{ name: 'Content-Type', value: 'application/json' }],
        }),
      fulfill: (opts) => fulfillRequest(requestId, opts),
      fail: (errorReason = 'Failed') =>
        client
          .send('Fetch.failRequest', { requestId, errorReason })
          .then(() => undefined)
          .catch(() => undefined),
      continueRequest: () =>
        client
          .send('Fetch.continueRequest', { requestId })
          .then(() => undefined)
          .catch(() => undefined),
    };

    if (typeof onRequest === 'function') {
      void Promise.resolve(onRequest(params, controls)).catch(() => {
        void controls.fail('Failed');
      });
      return;
    }

    if (failReason) {
      void controls.fail(failReason);
      return;
    }

    if (json !== undefined) {
      void controls.fulfillJson(json, status, headers);
      return;
    }

    void controls.fulfill({
      status,
      body: body ?? '',
      headers: headers ?? [{ name: 'Content-Type', value: 'application/json' }],
    });
  };

  client.onEvent(handler);
  try {
    await client.send('Fetch.enable', {
      patterns: patterns ?? [{ urlPattern }],
    });
  } catch (error) {
    active = false;
    client.offEvent(handler);
    throw error;
  }

  let restored = false;
  const restore = async () => {
    if (restored) return;
    restored = true;
    active = false;
    client.offEvent(handler);
    await client.send('Fetch.disable').catch(() => undefined);
  };

  return { intercepted, restore };
}

/**
 * Installs a CDP `Fetch` request stub for the duration of `fn`, always
 * disabling `Fetch` and removing the listener in `finally`.
 * @template T
 * @param {Parameters<typeof installFetchStub>[0]} client
 * @param {Parameters<typeof installFetchStub>[1]} options
 * @param {(stub: { intercepted: Array<{ requestId: string; url: string; method: string }> }) => Promise<T>} fn
 * @returns {Promise<T>}
 */
export async function withFetchStub(client, options, fn) {
  const stub = await installFetchStub(client, options);
  try {
    return await fn(stub);
  } finally {
    await stub.restore();
  }
}

/**
 * Tracks both completed HTTP responses (`requests`, preserving `{ url, status }`
 * for backward compatibility with `scripts/e2e-smoke.mjs`) and every attempted
 * outbound request (`outboundRequests` from `Network.requestWillBeSent`,
 * annotated with response status and `Network.loadingFailed` details).
 */
export function createNetworkRequestTracker() {
  const requests = [];
  const outboundRequests = [];
  const outboundById = new Map();

  const onRequestWillBeSent = (params = {}) => {
    const { requestId, request, type } = params;
    const entry = {
      requestId: requestId ?? null,
      url: request?.url ?? '',
      method: request?.method ?? 'GET',
      type: type ?? null,
      status: null,
      failed: false,
      errorText: null,
      canceled: false,
    };
    outboundRequests.push(entry);
    if (requestId) {
      outboundById.set(requestId, entry);
    }
    return entry;
  };

  const onResponseReceived = (params = {}) => {
    const { requestId, response } = params;
    if (!response) return;
    requests.push({ url: response.url, status: response.status });
    if (requestId && outboundById.has(requestId)) {
      outboundById.get(requestId).status = response.status;
    }
  };

  const onLoadingFailed = (params = {}) => {
    const { requestId, errorText, canceled } = params;
    if (requestId && outboundById.has(requestId)) {
      const entry = outboundById.get(requestId);
      entry.failed = true;
      entry.errorText = errorText ?? 'loadingFailed';
      entry.canceled = Boolean(canceled);
    }
  };

  return {
    requests,
    outboundRequests,
    onRequestWillBeSent,
    onResponseReceived,
    onLoadingFailed,
  };
}

/**
 * Connects to a specific CDP page target object (from `/json/list` or
 * `Target.createTarget`).
 */
async function connectToTarget(cdp, page, { listeners = [], closeTarget = null } = {}) {
  const extraListeners = new Set();
  if (!page?.webSocketDebuggerUrl) {
    throw new Error('Target is missing webSocketDebuggerUrl');
  }

  const ws = new WebSocket(page.webSocketDebuggerUrl);
  const pending = new Map();
  const errorTracker = createErrorTracker();
  const { consoleErrors, httpErrors } = errorTracker;
  const httpErrorDetails = [];
  const failingRequests = new Map();
  const pendingBodyReads = new Set();
  const networkTracker = createNetworkRequestTracker();
  const { requests, outboundRequests } = networkTracker;
  let nextId = 0;

  const send = (method, params = {}) =>
    new Promise((resolve) => {
      const id = ++nextId;
      pending.set(id, resolve);
      ws.send(JSON.stringify({ id, method, params }));
    });

  const readFailingResponseBody = (requestId, detail) => {
    const task = send('Network.getResponseBody', { requestId })
      .then((res) => {
        const body = res?.result?.body;
        if (typeof body === 'string') {
          const decoded = res.result.base64Encoded
            ? Buffer.from(body, 'base64').toString('utf8')
            : body;
          detail.body = decoded.slice(0, 2000);
        }
      })
      .catch(() => {
        // Response body may already be evicted or unavailable; leave empty so callers fail safe.
      })
      .finally(() => {
        pendingBodyReads.delete(task);
      });
    pendingBodyReads.add(task);
    return task;
  };

  ws.addEventListener('message', (event) => {
    const message = JSON.parse(event.data);
    if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error') {
      errorTracker.recordConsoleError(
        message.params.args
          .map((arg) => arg.value ?? arg.description ?? '')
          .join(' ')
          .slice(0, 200),
      );
    }
    if (message.method === 'Runtime.exceptionThrown') {
      errorTracker.recordConsoleError(
        `uncaught: ${
          message.params.exceptionDetails?.exception?.description?.split('\n')[0] ||
          message.params.exceptionDetails?.text ||
          'error'
        }`.slice(0, 200),
        { uncaught: true },
      );
    }
    if (message.method === 'Network.requestWillBeSent') {
      networkTracker.onRequestWillBeSent(message.params);
    }
    if (message.method === 'Network.responseReceived') {
      const { requestId, response } = message.params;
      networkTracker.onResponseReceived(message.params);
      if (response.status >= 400) {
        const line = `${response.status} ${response.url.slice(0, 140)}`;
        const countBefore = httpErrors.length;
        errorTracker.recordHttpError(line);
        if (httpErrors.length > countBefore) {
          const detail = {
            requestId: requestId ?? null,
            status: response.status,
            url: response.url,
            line,
            body: '',
          };
          httpErrorDetails.push(detail);
          if (requestId) {
            failingRequests.set(requestId, detail);
          }
        }
      }
    }
    if (message.method === 'Network.loadingFinished') {
      const requestId = message.params?.requestId;
      if (requestId && failingRequests.has(requestId)) {
        const detail = failingRequests.get(requestId);
        failingRequests.delete(requestId);
        void readFailingResponseBody(requestId, detail);
      }
    }
    if (message.method === 'Network.loadingFailed') {
      networkTracker.onLoadingFailed(message.params);
      const requestId = message.params?.requestId;
      if (requestId) {
        failingRequests.delete(requestId);
      }
    }
    if (
      message.method === 'Page.javascriptDialogOpening' &&
      message.params?.type === 'beforeunload'
    ) {
      // A live upload guard asks before the page unloads. Answer it, or the navigation
      // that follows never completes.
      ws.send(
        JSON.stringify({
          id: ++nextId,
          method: 'Page.handleJavaScriptDialog',
          params: { accept: true },
        }),
      );
    }
    for (const listener of listeners) listener(message);
    for (const listener of extraListeners) listener(message);
    const resolve = pending.get(message.id);
    if (resolve) {
      pending.delete(message.id);
      resolve(message);
    }
  });
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', reject, { once: true });
  });

  const waitForHttpErrorBodies = async () => {
    for (const [requestId, detail] of [...failingRequests.entries()]) {
      failingRequests.delete(requestId);
      void readFailingResponseBody(requestId, detail);
    }
    if (pendingBodyReads.size > 0) {
      await Promise.allSettled([...pendingBodyReads]);
    }
    return httpErrorDetails;
  };

  const evaluate = async (expression) => {
    const response = await send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    const details = response.result?.exceptionDetails;
    if (details) throw new Error(details.exception?.description || 'evaluate failed');
    return response.result?.result?.value;
  };

  const navigate = async (url, settleMs = 1500) => {
    await send('Page.enable');
    await send('Page.navigate', { url });
    if (settleMs > 0) {
      await sleep(settleMs);
    }
  };

  /** Polls a JS expression until it is truthy. */
  const waitFor = async (
    expression,
    { timeout = 30000, interval = 400, label = expression } = {},
  ) => {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      try {
        const value = await evaluate(expression);
        if (value) return value;
      } catch {
        // the page may be mid-navigation
      }
      await sleep(interval);
    }
    throw new Error(`Timed out after ${timeout}ms waiting for ${label}`);
  };

  const KEY_CODES = {
    Escape: { key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 },
    Tab: { key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 },
  };

  /** Sends one key press to the focused element, for keyboard-path checks. */
  const pressKey = async (key) => {
    const spec = KEY_CODES[key] || { key, code: key, windowsVirtualKeyCode: 0 };
    await send('Input.dispatchKeyEvent', { type: 'keyDown', ...spec });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', ...spec });
  };

  /** Attaches a real file to a hidden <input type="file">, the way a user's picker would. */
  const setFileInput = async (selector, filePath) => {
    // Chromium resolves the path against its own working directory, which may differ
    // from this script's when an earlier gate started the browser.
    const absolutePath = resolvePath(filePath);
    const document = await send('DOM.getDocument', { depth: -1, pierce: true });
    const found = await send('DOM.querySelector', {
      nodeId: document.result?.root?.nodeId,
      selector,
    });
    const nodeId = found.result?.nodeId;
    if (!nodeId) throw new Error(`No element matched ${selector}`);
    let response = await send('DOM.setFileInputFiles', { files: [absolutePath], nodeId });
    if (response.error) {
      // A re-render can leave the resolved node stale, so resolve the live element and
      // set the files through its object id instead.
      const handle = await send('Runtime.evaluate', {
        expression: `document.querySelector(${JSON.stringify(selector)})`,
      });
      const objectId = handle.result?.result?.objectId;
      if (!objectId) throw new Error(`No element matched ${selector}`);
      response = await send('DOM.setFileInputFiles', { files: [absolutePath], objectId });
    }
    if (response.error) {
      throw new Error(`Could not attach ${absolutePath}: ${response.error.message}`);
    }
    await sleep(300);
  };

  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    try {
      ws.close();
    } catch {
      // Ignore already closed socket.
    }
    if (typeof closeTarget === 'function') {
      void Promise.resolve(closeTarget()).catch(() => undefined);
    }
  };

  const client = {
    targetId: page.id ?? null,
    send,
    evaluate,
    navigate,
    waitFor,
    setFileInput,
    pressKey,
    pressEscape: () => pressKey('Escape'),
    pressTab: () => pressKey('Tab'),
    onEvent: (handler) => extraListeners.add(handler),
    offEvent: (handler) => extraListeners.delete(handler),
    withExpectedErrors: errorTracker.withExpectedErrors,
    openTab: (url = 'about:blank', opts = {}) =>
      openTab(cdp, url, { ...opts, parentClient: client }),
    consoleErrors,
    httpErrors,
    httpErrorDetails,
    waitForHttpErrorBodies,
    requests,
    outboundRequests,
    close,
  };

  return client;
}

/**
 * Connects to the primary page target. `listeners` receive every protocol event,
 * which is how callers watch console output, failed requests or downloads
 * without the client guessing which ones matter.
 */
export async function connect(cdp, { listeners = [] } = {}) {
  const targets = await fetchJson(`${cdp}/json/list`);
  const page = targets.find((target) => target.type === 'page');
  if (!page) throw new Error('No page target available in the browser');
  return connectToTarget(cdp, page, { listeners });
}

/**
 * Applies viewport, network, media, touch, and user-agent emulation for an audit
 * or E2E profile. Accepts either a CDP `send` function or a client object with
 * a `send` method. Always resets the user agent (`profile.userAgent || ''`) so
 * switching from mobile to desktop clears any previous override, and treats
 * optional CDP calls as non-fatal.
 */
export async function applyProfileEmulation(target, profile, options = {}) {
  const send =
    typeof target === 'function'
      ? target
      : typeof target?.send === 'function'
        ? target.send.bind(target)
        : null;
  if (!send) {
    throw new TypeError(
      'applyProfileEmulation requires a CDP send function or a client object with a send method',
    );
  }
  const bypassServiceWorker = Boolean(
    options?.bypassServiceWorker ?? profile?.bypassServiceWorker ?? false,
  );
  await send('Page.bringToFront').catch(() => null);
  await send('Network.enable');
  if (bypassServiceWorker) {
    await send('Network.setBypassServiceWorker', { bypass: true });
  }
  await send('Network.setCacheDisabled', { cacheDisabled: true });
  await send('Network.emulateNetworkConditions', {
    offline: false,
    latency: 0,
    downloadThroughput: -1,
    uploadThroughput: -1,
  }).catch(() => null);
  await send('Emulation.setDeviceMetricsOverride', {
    width: profile.viewport.width,
    height: profile.viewport.height,
    deviceScaleFactor: profile.deviceScaleFactor,
    mobile: profile.mobile,
  });
  if (Array.isArray(profile?.mediaFeatures)) {
    await send('Emulation.setEmulatedMedia', { features: profile.mediaFeatures });
  }
  await send('Emulation.setTouchEmulationEnabled', {
    enabled: profile.touch,
    maxTouchPoints: profile.touch ? 5 : 1,
  });
  await send('Emulation.setUserAgentOverride', {
    userAgent: profile.userAgent || '',
  }).catch(() => null);
}

/**
 * Opens a new browser tab target on the same Chromium instance and returns a
 * connected CDP client whose `close()` closes both the WebSocket and the tab.
 * @param {string} cdp
 * @param {string} [url]
 * @param {{
 *   listeners?: Array<(message: Record<string, unknown>) => void>;
 *   parentClient?: { send: (method: string, params?: Record<string, unknown>) => Promise<any> } | null;
 *   timeout?: number;
 * }} [options]
 */
export async function openTab(
  cdp,
  url = 'about:blank',
  { listeners = [], parentClient = null, timeout = 15000 } = {},
) {
  let targetId = null;
  let page = null;

  if (parentClient && typeof parentClient.send === 'function') {
    const created = await parentClient.send('Target.createTarget', { url });
    targetId = created?.result?.targetId ?? null;
  }

  if (!targetId) {
    const endpoint = `${cdp}/json/new?${encodeURIComponent(url)}`;
    let response = await fetch(endpoint, { method: 'PUT' });
    if (!response.ok) {
      response = await fetch(endpoint);
    }
    if (!response.ok) {
      throw new Error(`Could not open new browser tab (${response.status})`);
    }
    page = await response.json();
    targetId = page?.id ?? null;
  }

  if (!page?.webSocketDebuggerUrl) {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      const targets = await fetchJson(`${cdp}/json/list`);
      const match = targets.find(
        (target) => target.type === 'page' && target.id === targetId && target.webSocketDebuggerUrl,
      );
      if (match) {
        page = match;
        break;
      }
      await sleep(100);
    }
  }

  if (!page?.webSocketDebuggerUrl) {
    throw new Error(`Timed out waiting for new tab target ${targetId || '(unknown)'}`);
  }

  const closeTarget = async () => {
    if (!targetId) return;
    if (parentClient && typeof parentClient.send === 'function') {
      await parentClient.send('Target.closeTarget', { targetId }).catch(() => undefined);
      return;
    }
    await fetch(`${cdp}/json/close/${targetId}`).catch(() => undefined);
  };

  return connectToTarget(cdp, page, { listeners, closeTarget });
}

export const FM_FILE_INPUT_SELECTOR = 'input[type="file"][accept*=".fm"]';

export const SAVE_HYDRATED_MARKER_EXPR = `(() => {
  const main = document.querySelector('main');
  const text = (main?.innerText || document.body?.innerText || '').replace(/\\s+/g, ' ');
  const firstTeam = Number((text.match(/(\\d+)\\s*First Team/) || [])[1] || 0);
  if (firstTeam > 0) return firstTeam;
  const mobilePlayers = Number((text.match(/(\\d+)\\s*players\\s*·\\s*\\d+\\s*staff/) || [])[1] || 0);
  if (mobilePlayers > 0) return mobilePlayers;
  if (/Live Save\\s*·/i.test(text) && !/Awaiting \\.fm Save/i.test(text)) return 1;
  const headerClubText = (
    document.querySelector('header h1')?.textContent ||
    document.querySelector('header button[aria-label*="open Save Library" i]')?.textContent ||
    ''
  ).trim();
  const hasClubHeader =
    Boolean(headerClubText) &&
    headerClubText !== 'FM27 Command Hub' &&
    !/Awaiting \\.fm Save|^--$/i.test(headerClubText);
  const hasProgressBar = Boolean(document.querySelector('[role="progressbar"]'));
  if (
    hasClubHeader &&
    !hasProgressBar &&
    !/Stage \\d\\/4|Decoding|Uploading|Scanning/i.test(text) &&
    !/Awaiting \\.fm Save/i.test(text)
  ) {
    return 1;
  }
  return 0;
})()`;

/** Where each section lives in the mobile bar and the desktop rail. */
export const TAB_TARGETS = {
  Hub: {
    nav: 'Hub',
    mobileHeaderAria: 'Ask AI Analyst',
    mobileNav: 'Ask',
    tab: 'sync',
  },
  'Hub & Analyst': {
    nav: 'Hub',
    mobileHeaderAria: 'Ask AI Analyst',
    mobileNav: 'Ask',
    tab: 'sync',
  },
  Squad: { nav: 'Squad', mobileNav: 'Squad', tab: 'squad' },
  Tactics: {
    nav: 'Tactics',
    mobileNav: 'Tactics',
    tab: 'tactics',
  },
  'Tactics & Corners': {
    nav: 'Tactics',
    mobileNav: 'Tactics',
    tab: 'tactics',
  },
  Transfers: { nav: 'Transfers', mobileNav: 'Transfers', tab: 'recruitment' },
  Matches: {
    nav: 'Matches',
    sheet: 'Matches',
    mobileNav: 'Matches',
    tab: 'matches',
  },
  Staff: { nav: 'Staff', sheet: 'Staff', mobileNav: 'Staff', tab: 'staff' },
};

/** Clicks the visible navigation for a section and confirms the section rendered. */
export async function clickTab(evaluate, sleep, label) {
  const target = TAB_TARGETS[label];
  if (!target) throw new Error(`No navigation target for tab ${label}`);

  // Reveal auto-hidden mobile header before inspecting visible header controls
  await evaluate(`window.scrollTo(0, 0)`).catch(() => null);
  await sleep(100);

  const clickMode =
    target.nav || target.mobileNav || target.mobileHeaderAria
      ? await evaluate(`(() => {
          const mobileStrip = [...document.querySelectorAll('nav[aria-label="Mobile sections"]')].find((n) => n.getClientRects().length > 0);
          if (mobileStrip) {
            const headerAria = ${JSON.stringify(target.mobileHeaderAria || '')};
            if (headerAria) {
              const headerBtn = document.querySelector('button[aria-label="' + headerAria + '"]');
              if (headerBtn && headerBtn.getClientRects().length > 0) {
                headerBtn.click();
                return 'mobile-header';
              }
            }
            const mLabel = ${JSON.stringify(target.mobileNav || target.nav || target.sheet)};
            const buttons = [...mobileStrip.querySelectorAll('button')];
            const button = buttons.find((b) => b.textContent.trim() === mLabel) || buttons.find((b) => b.textContent.trim().startsWith(mLabel));
            if (button) {
              button.click();
              return 'mobile-strip';
            }
          }
          const nav = [...document.querySelectorAll('nav[aria-label="Mobile navigation"], nav[aria-label="Primary sections"]')].find((n) => n.getClientRects().length > 0);
          if (!nav) return '';
          const label = ${JSON.stringify(target.nav || target.sheet)};
          const buttons = [...nav.querySelectorAll('button')];
          const button = buttons.find((b) => b.textContent.trim() === label) || buttons.find((b) => b.textContent.trim().startsWith(label));
          if (!button) return '';
          button.click();
          return 'desktop-nav';
        })()`)
      : '';

  if (!clickMode) {
    const sheetLabel = target.sheet || target.nav;
    const opened = await evaluate(`(() => {
      if (document.getElementById('mobile-more-sheet')) return true;
      const menuBtn = document.querySelector('button[aria-label="Open navigation menu"]');
      if (menuBtn && menuBtn.getClientRects().length > 0) {
        menuBtn.click();
        return true;
      }
      const nav = document.querySelector('nav[aria-label="Mobile navigation"]');
      const more = nav ? [...nav.querySelectorAll('button')].find((b) => b.textContent.trim() === 'More') : null;
      if (!more) return false;
      more.click();
      return true;
    })()`);
    if (!opened) return false;
    for (let i = 0; i < 25; i += 1) {
      const hasSheet = await evaluate(`Boolean(document.getElementById('mobile-more-sheet'))`);
      if (hasSheet) break;
      await sleep(100);
    }
    const picked = await evaluate(`(() => {
      const sheet = document.getElementById('mobile-more-sheet');
      if (!sheet) return false;
      const button = [...sheet.querySelectorAll('button')].find((b) => b.textContent.trim().startsWith(${JSON.stringify(sheetLabel)}));
      if (!button) return false;
      button.click();
      return true;
    })()`);
    if (!picked) return false;
  }

  if (target.mobileSubTab && clickMode === 'mobile-strip') {
    await sleep(350);
    await evaluate(`(() => {
      const subLabel = ${JSON.stringify(target.mobileSubTab)};
      const scope = document.querySelector('main') || document;
      const subTabs = [...scope.querySelectorAll('[role="tablist"] button[role="tab"]')].filter((b) => b.getClientRects().length > 0);
      const buttons = subTabs.length > 0
        ? subTabs
        : [...scope.querySelectorAll('button')].filter((b) => b.getClientRects().length > 0);
      const subBtn =
        buttons.find((b) => b.textContent.trim() === subLabel) ||
        buttons.find((b) => b.textContent.trim().startsWith(subLabel));
      if (subBtn) subBtn.click();
      return Boolean(subBtn);
    })()`);
  }

  await sleep(700);
  const rendered = await evaluate(
    `document.querySelector('main[data-active-tab]')?.getAttribute('data-active-tab') ?? null`,
  );
  return rendered === target.tab;
}

/**
 * Reloads the active page target using a `window.__fm27ReloadPending` sentinel
 * so `waitFor` cannot resolve against the dying pre-reload document.
 * @param {{
 *   evaluate: (expression: string) => Promise<unknown>;
 *   send: (method: string, params?: Record<string, unknown>) => Promise<unknown>;
 *   waitFor: (expression: string, options: { timeout?: number; interval?: number; label?: string }) => Promise<unknown>;
 * }} client
 * @param {string} predicateExpr
 * @param {{ timeout?: number; interval?: number; label?: string; ignoreCache?: boolean }} [options]
 */
export async function reloadAndWait(
  client,
  predicateExpr,
  { timeout = 20000, interval = 200, label = 'post-reload readiness', ignoreCache = true } = {},
) {
  await client.evaluate(`window.__fm27ReloadPending = true; true;`).catch(() => null);
  await client.send('Page.reload', { ignoreCache });
  return client.waitFor(`!window.__fm27ReloadPending && Boolean(${predicateExpr})`, {
    timeout,
    interval,
    label,
  });
}
