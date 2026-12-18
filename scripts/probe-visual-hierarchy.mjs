#!/usr/bin/env node
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Deterministic seeded browser metric probe for `sub-12px-text-share` and
 * `heading-hierarchy-violations`.
 *
 * Always seeds the built-in deterministic campaign state from
 * `scripts/lib/campaign-seed.mjs` (never unseeded onboarding) at 1280x800
 * across all 6 desktop tabs (`Hub`, `Squad`, `Tactics`, `Transfers`,
 * `Matches`, `Staff`) and measures:
 *   (a) visible rendered text elements with computed fontSize < 12px
 *   (b) axe-core `heading-order` + `empty-heading` violations plus visual
 *       heading-size inversions
 *
 * Emits machine-readable JSON on stdout and exits 0 on any valid measurement.
 *
 * Usage:
 *   npm run probe:visual-hierarchy
 *   npm run probe:visual-hierarchy -- --url=http://127.0.0.1:12000
 */

import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  clickTab,
  connect,
  fetchJson,
  SAVE_HYDRATED_MARKER_EXPR,
  sleep,
  startBrowser,
} from './lib/browser.mjs';
import { buildBuiltinCampaignSeed } from './lib/campaign-seed.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const AXE_PATH = path.join(REPO_ROOT, 'node_modules/axe-core/axe.min.js');

export const DESKTOP_TABS = ['Hub', 'Squad', 'Tactics', 'Transfers', 'Matches', 'Staff'];
export const DEFAULT_VIEWPORT = { width: 1280, height: 800, deviceScaleFactor: 1 };

export function parseArgs(argv) {
  const args = {
    url: null,
    cdp: process.env.CDP_URL || 'http://127.0.0.1:9222',
    help: false,
  };
  for (const raw of argv.slice(2)) {
    if (raw === '--help' || raw === '-h') {
      args.help = true;
      continue;
    }
    const eq = raw.indexOf('=');
    const key = eq === -1 ? raw : raw.slice(0, eq);
    const value = eq === -1 ? undefined : raw.slice(eq + 1);
    if (key === '--url' && value) args.url = value;
    else if (key === '--cdp' && value) args.cdp = value;
    else throw new Error(`Unknown argument: ${raw}`);
  }
  return args;
}

export const SUB12_DOM_PROBE_EXPR = `(() => {
  const isVisible = (el) => {
    const rect = el.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) return false;
    const style = getComputedStyle(el);
    if (style.visibility === 'hidden' || style.display === 'none' || Number(style.opacity) < 0.05) return false;
    if (el.closest('[aria-hidden="true"]')) return false;
    if (el.classList.contains('sr-only')) return false;
    if (style.clip === 'rect(0px, 0px, 0px, 0px)' || style.clip === 'rect(0, 0, 0, 0)') return false;
    if (rect.width <= 1 && rect.height <= 1 && style.position === 'absolute') return false;
    return true;
  };

  const hasDirectText = (el) => {
    for (const child of el.childNodes) {
      if (child.nodeType === Node.TEXT_NODE && (child.textContent || '').trim().length > 0) {
        return true;
      }
    }
    return false;
  };

  let totalTextElements = 0;
  let sub12Count = 0;
  const sub12Samples = [];

  for (const el of document.querySelectorAll('body *')) {
    if (!isVisible(el)) continue;
    if (!hasDirectText(el)) continue;
    const fontSize = parseFloat(getComputedStyle(el).fontSize);
    if (!Number.isFinite(fontSize) || fontSize <= 0) continue;
    totalTextElements += 1;
    if (fontSize < 11.95) {
      sub12Count += 1;
      if (sub12Samples.length < 10) {
        sub12Samples.push({
          tag: el.tagName.toLowerCase(),
          fontSize: Number(fontSize.toFixed(1)),
          text: (el.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 48),
        });
      }
    }
  }

  return JSON.stringify({
    totalTextElements,
    sub12Count,
    sub12pxTextSharePct:
      totalTextElements > 0 ? Number(((sub12Count / totalTextElements) * 100).toFixed(1)) : 0,
    sub12Samples,
  });
})()`;

export const HEADING_INVERSIONS_EXPR = `(() => {
  const isExposedToAT = (el) => {
    if (el.closest('[aria-hidden="true"], [inert]')) return false;
    const ownStyle = getComputedStyle(el);
    if (ownStyle.visibility === 'hidden' || ownStyle.visibility === 'collapse') return false;
    for (let node = el; node; node = node.parentElement) {
      if (getComputedStyle(node).display === 'none') return false;
    }
    return true;
  };

  const isVisuallyHidden = (el) => {
    if (el.classList.contains('sr-only')) return true;
    const rect = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    if (rect.width <= 1 && rect.height <= 1 && style.overflow === 'hidden') return true;
    if (style.clip === 'rect(0px, 0px, 0px, 0px)' || style.clip === 'rect(0, 0, 0, 0)') return true;
    return false;
  };

  const headings = [...document.querySelectorAll('h1, h2, h3, h4, h5, h6')]
    .filter(isExposedToAT)
    .map((el) => ({
      level: Number(el.tagName.slice(1)),
      tag: el.tagName.toLowerCase(),
      text: (el.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 50),
      fontSize: parseFloat(getComputedStyle(el).fontSize),
      visuallyHidden: isVisuallyHidden(el),
    }));

  const visualInversions = [];
  const visibleByLevel = new Map();
  for (const h of headings) {
    if (h.visuallyHidden || !Number.isFinite(h.fontSize) || h.fontSize <= 0) continue;
    if (!visibleByLevel.has(h.level)) visibleByLevel.set(h.level, []);
    visibleByLevel.get(h.level).push(h);
  }

  const levels = [...visibleByLevel.keys()].sort((a, b) => a - b);
  for (let i = 0; i < levels.length; i += 1) {
    for (let j = i + 1; j < levels.length; j += 1) {
      const higherLevel = levels[i];
      const lowerLevel = levels[j];
      const minHigher = visibleByLevel
        .get(higherLevel)
        .reduce((best, item) => (item.fontSize < best.fontSize ? item : best));
      const maxLower = visibleByLevel
        .get(lowerLevel)
        .reduce((best, item) => (item.fontSize > best.fontSize ? item : best));
      if (maxLower.fontSize > minHigher.fontSize + 0.5) {
        visualInversions.push({
          higherTag: minHigher.tag,
          higherText: minHigher.text,
          higherSize: Number(minHigher.fontSize.toFixed(1)),
          lowerTag: maxLower.tag,
          lowerText: maxLower.text,
          lowerSize: Number(maxLower.fontSize.toFixed(1)),
        });
      }
    }
  }

  return JSON.stringify({
    headingCount: headings.length,
    visualHeadingInversions: visualInversions.length,
    visualInversions,
  });
})()`;

/**
 * Pure aggregator for per-tab visual hierarchy measurements.
 *
 * @param {Array<{
 *   tab: string;
 *   sub12Count: number;
 *   totalTextElements: number;
 *   axeHeadingViolations: number;
 *   visualHeadingInversions: number;
 *   axeViolations?: Array<{ id: string; nodes: number; targets: string[] }>;
 *   visualInversions?: Array<Record<string, unknown>>;
 *   sub12Samples?: Array<{ tag: string; fontSize: number; text: string }>;
 * }>} tabResults
 */
export function aggregateTabMeasurements(tabResults) {
  let sub12Count = 0;
  let totalTextElements = 0;
  let axeHeadingViolations = 0;
  let visualHeadingInversions = 0;

  const tabs = tabResults.map((entry) => {
    const tSub12 = Number(entry.sub12Count) || 0;
    const tTotal = Number(entry.totalTextElements) || 0;
    const tAxe = Number(entry.axeHeadingViolations) || 0;
    const tInv = Number(entry.visualHeadingInversions) || 0;
    sub12Count += tSub12;
    totalTextElements += tTotal;
    axeHeadingViolations += tAxe;
    visualHeadingInversions += tInv;

    return {
      tab: entry.tab,
      sub12pxTextSharePct: tTotal > 0 ? Number(((tSub12 / tTotal) * 100).toFixed(1)) : 0,
      sub12Count: tSub12,
      totalTextElements: tTotal,
      headingHierarchyViolations: tAxe + tInv,
      axeHeadingViolations: tAxe,
      visualHeadingInversions: tInv,
      axeViolations: entry.axeViolations ?? [],
      visualInversions: entry.visualInversions ?? [],
      sub12Samples: entry.sub12Samples ?? [],
    };
  });

  const sub12pxTextSharePct =
    totalTextElements > 0 ? Number(((sub12Count / totalTextElements) * 100).toFixed(1)) : 0;
  const headingHierarchyViolations = axeHeadingViolations + visualHeadingInversions;

  return {
    metrics: ['sub-12px-text-share', 'heading-hierarchy-violations'],
    seeded: true,
    viewport: { width: DEFAULT_VIEWPORT.width, height: DEFAULT_VIEWPORT.height },
    sub12pxTextSharePct,
    sub12Count,
    totalTextElements,
    headingHierarchyViolations,
    axeHeadingViolations,
    visualHeadingInversions,
    tabs,
  };
}

function getFreePort() {
  return new Promise((resolvePromise, rejectPromise) => {
    const server = createServer();
    server.unref();
    server.on('error', rejectPromise);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 12000;
      server.close(() => resolvePromise(port));
    });
  });
}

async function isServerHealthy(url) {
  try {
    const res = await fetch(`${url.replace(/\/+$/, '')}/api/health`);
    return res.ok;
  } catch {
    return false;
  }
}

async function ensureAppServer(explicitUrl) {
  if (explicitUrl) {
    return { url: explicitUrl.replace(/\/+$/, ''), stopServer: () => {} };
  }
  const defaultUrl = 'http://127.0.0.1:12000';
  if (await isServerHealthy(defaultUrl)) {
    return { url: defaultUrl, stopServer: () => {} };
  }

  if (!existsSync(path.join(REPO_ROOT, 'dist/index.html'))) {
    throw new Error(
      'dist/index.html not found. Run `npm run build` before running probe:visual-hierarchy.',
    );
  }

  const port = await getFreePort();
  const url = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ['--import', 'tsx', 'server.ts'], {
    cwd: REPO_ROOT,
    env: { ...process.env, NODE_ENV: 'production', PORT: String(port) },
    stdio: 'ignore',
  });

  const stopServer = () => {
    if (child.exitCode === null && child.signalCode === null) {
      try {
        child.kill('SIGKILL');
      } catch {
        // Already exited.
      }
    }
  };

  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`Temporary production server exited early with code ${child.exitCode}`);
    }
    if (await isServerHealthy(url)) {
      return { url, stopServer };
    }
    await sleep(300);
  }
  stopServer();
  throw new Error(`Timed out waiting for temporary production server at ${url}`);
}

async function ensureBrowserEndpoint(cdp) {
  try {
    await fetchJson(`${cdp}/json/version`);
    return () => {};
  } catch {
    return startBrowser(cdp);
  }
}

async function runAxeHeadingRules(client, axeSource) {
  const hasAxe = await client.evaluate(`Boolean(window.axe)`);
  if (!hasAxe) {
    await client.evaluate(axeSource);
  }
  const raw = await client.evaluate(`(async () => {
    const res = await window.axe.run(document, {
      runOnly: { type: 'rule', values: ['heading-order', 'empty-heading'] },
    });
    return JSON.stringify(
      res.violations.map((v) => ({
        id: v.id,
        nodes: v.nodes.length,
        targets: v.nodes.slice(0, 5).map((n) => (n.target || []).join(' ')),
      })),
    );
  })()`);
  const violations = JSON.parse(raw);
  const axeHeadingViolations = violations.reduce((sum, v) => sum + v.nodes, 0);
  return { axeHeadingViolations, axeViolations: violations };
}

export async function measureVisualHierarchy(options = {}) {
  const { url: explicitUrl = null, cdp = process.env.CDP_URL || 'http://127.0.0.1:9222' } = options;
  const axeSource = readFileSync(AXE_PATH, 'utf8');
  const seedJson = buildBuiltinCampaignSeed();

  const { url, stopServer } = await ensureAppServer(explicitUrl);
  const stopBrowser = await ensureBrowserEndpoint(cdp);
  const client = await connect(cdp);

  try {
    await client.send('Page.enable');
    await client.send('Runtime.enable');
    await client.send('Network.enable');
    await client.send('Network.setCacheDisabled', { cacheDisabled: true });
    await client.send('Emulation.setDeviceMetricsOverride', {
      width: DEFAULT_VIEWPORT.width,
      height: DEFAULT_VIEWPORT.height,
      deviceScaleFactor: DEFAULT_VIEWPORT.deviceScaleFactor,
      mobile: false,
    });

    await client.navigate(url, 1200);

    // Clear stale SW/caches and inject the deterministic built-in campaign seed
    await client.evaluate(`(async () => {
      try {
        const regs = await navigator.serviceWorker?.getRegistrations?.() ?? [];
        await Promise.all(regs.map((r) => r.unregister()));
        const keys = await caches?.keys?.() ?? [];
        await Promise.all(keys.map((k) => caches.delete(k)));
      } catch {}
      localStorage.clear();
      sessionStorage.clear();
      localStorage.setItem('fm27_command_hub_state_v1', ${JSON.stringify(seedJson)});
      return true;
    })()`);

    await client.send('Page.reload', { ignoreCache: true });
    await client.waitFor(SAVE_HYDRATED_MARKER_EXPR, {
      timeout: 20_000,
      interval: 300,
      label: 'builtin campaign seed hydration',
    });
    await sleep(600);

    const tabResults = [];
    for (const tab of DESKTOP_TABS) {
      const clicked = await clickTab(client.evaluate, sleep, tab);
      if (!clicked) {
        tabResults.push({
          tab,
          sub12Count: 0,
          totalTextElements: 0,
          axeHeadingViolations: 0,
          visualHeadingInversions: 0,
          axeViolations: [],
          visualInversions: [],
          sub12Samples: [],
        });
        continue;
      }
      await sleep(1000);

      const sub12 = JSON.parse(await client.evaluate(SUB12_DOM_PROBE_EXPR));
      const headingInv = JSON.parse(await client.evaluate(HEADING_INVERSIONS_EXPR));
      const axe = await runAxeHeadingRules(client, axeSource);

      tabResults.push({
        tab,
        sub12Count: sub12.sub12Count,
        totalTextElements: sub12.totalTextElements,
        sub12Samples: sub12.sub12Samples,
        axeHeadingViolations: axe.axeHeadingViolations,
        axeViolations: axe.axeViolations,
        visualHeadingInversions: headingInv.visualHeadingInversions,
        visualInversions: headingInv.visualInversions,
      });
    }

    return aggregateTabMeasurements(tabResults);
  } finally {
    try {
      client.close();
    } catch {
      // ignore
    }
    stopBrowser();
    stopServer();
  }
}

const isDirectExecution =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectExecution) {
  const args = parseArgs(process.argv);
  if (args.help) {
    process.stdout.write(
      'Usage: node scripts/probe-visual-hierarchy.mjs [--url=http://127.0.0.1:12000] [--cdp=http://127.0.0.1:9222]\n',
    );
    process.exit(0);
  }
  const report = await measureVisualHierarchy({ url: args.url, cdp: args.cdp });
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  process.exit(0);
}
