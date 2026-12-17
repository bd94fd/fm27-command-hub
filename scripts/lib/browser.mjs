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
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve as resolvePath } from 'node:path';

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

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
 * Connects to the page target. `listeners` receive every protocol event, which is
 * how callers watch console output, failed requests or downloads without the
 * client guessing which ones matter.
 */
export async function connect(cdp, { listeners = [] } = {}) {
  const extraListeners = new Set();
  const targets = await fetchJson(`${cdp}/json/list`);
  const page = targets.find((target) => target.type === 'page');
  if (!page) throw new Error('No page target available in the browser');

  const ws = new WebSocket(page.webSocketDebuggerUrl);
  const pending = new Map();
  const consoleErrors = [];
  const httpErrors = [];
  const requests = [];
  let nextId = 0;

  ws.addEventListener('message', (event) => {
    const message = JSON.parse(event.data);
    if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error') {
      consoleErrors.push(
        message.params.args
          .map((arg) => arg.value ?? arg.description ?? '')
          .join(' ')
          .slice(0, 200),
      );
    }
    if (message.method === 'Runtime.exceptionThrown') {
      consoleErrors.push(
        `uncaught: ${
          message.params.exceptionDetails?.exception?.description?.split('\n')[0] ||
          message.params.exceptionDetails?.text ||
          'error'
        }`.slice(0, 200),
      );
    }
    if (message.method === 'Network.responseReceived') {
      const { response } = message.params;
      requests.push({ url: response.url, status: response.status });
      if (response.status >= 400) {
        httpErrors.push(`${response.status} ${response.url.slice(0, 140)}`);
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

  const send = (method, params = {}) =>
    new Promise((resolve) => {
      const id = ++nextId;
      pending.set(id, resolve);
      ws.send(JSON.stringify({ id, method, params }));
    });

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
    await sleep(settleMs);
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

  return {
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
    consoleErrors,
    httpErrors,
    requests,
    close: () => ws.close(),
  };
}

export const SAVE_HYDRATED_MARKER_EXPR = `(() => {
  const main = document.querySelector('main');
  const text = (main?.innerText || document.body?.innerText || '').replace(/\\s+/g, ' ');
  const firstTeam = Number((text.match(/(\\d+)\\s*First Team/) || [])[1] || 0);
  if (firstTeam > 0) return firstTeam;
  const mobilePlayers = Number((text.match(/(\\d+)\\s*players\\s*·\\s*\\d+\\s*staff/) || [])[1] || 0);
  if (mobilePlayers > 0) return mobilePlayers;
  if (/Live Save\\s*·/i.test(text) && !/Awaiting \\.fm Save/i.test(text)) return 1;
  const h1 = (document.querySelector('header h1')?.textContent || '').trim();
  const hasClubHeader = Boolean(h1) && h1 !== 'FM27 Command Hub' && !/Awaiting \\.fm Save|^--$/i.test(h1);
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
      const menuBtn = document.querySelector('button[aria-controls="mobile-more-sheet"]');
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
