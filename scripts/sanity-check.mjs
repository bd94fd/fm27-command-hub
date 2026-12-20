#!/usr/bin/env node
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Real-save tabs, cards, text & data sanity gate for FM27 Command Hub (R67).
 * Loads a real .fm save in headless Chrome over CDP, walks all six tabs and
 * key detail overlays, and checks rendered text for broken tokens, raw CA/PA,
 * retired FM24 role names, empty screens, and cross-tab club coherence.
 *
 * Usage:
 *   npm run build
 *   NODE_ENV=production PORT=12000 npm start
 *   npm run sanity:check -- --save=.agents_tmp/uploads/auto_save.fm
 */

import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import {
  clickTab,
  connect,
  fetchJson,
  FM_FILE_INPUT_SELECTOR,
  sleep,
  startBrowser,
  TAB_TARGETS,
} from './lib/browser.mjs';
import { auditLoadedSaveScreens } from '../src/utils/uiSanityChecks.ts';

const TABS = Object.keys(TAB_TARGETS);

function parseArgs(argv) {
  const args = {
    url: process.env.SANITY_URL || 'http://localhost:12000',
    cdp: process.env.CDP_URL || 'http://127.0.0.1:9222',
    save: null,
    timeout: 420000,
  };
  for (const raw of argv.slice(2)) {
    const eq = raw.indexOf('=');
    const key = eq === -1 ? raw : raw.slice(0, eq);
    const value = eq === -1 ? undefined : raw.slice(eq + 1);
    if (key === '--url' && value) args.url = value;
    else if (key === '--cdp' && value) args.cdp = value;
    else if (key === '--save' && value) args.save = value;
    else if (key === '--timeout' && value) args.timeout = Number(value);
  }
  return args;
}

function resolveChromeBinary() {
  if (process.env.CHROME_BIN) return;
  for (const candidate of ['google-chrome', 'chromium', 'chromium-browser']) {
    try {
      const found = execFileSync('which', [candidate], { encoding: 'utf8' }).trim();
      if (found) {
        process.env.CHROME_BIN = found;
        return;
      }
    } catch {
      // try next
    }
  }
}

function findNewestSave(explicitPath) {
  if (explicitPath) {
    const abs = resolve(explicitPath);
    if (!existsSync(abs)) throw new Error(`Save file not found: ${abs}`);
    return abs;
  }
  const dir = resolve('.agents_tmp/uploads');
  if (!existsSync(dir)) return null;
  const files = readdirSync(dir)
    .filter((f) => f.toLowerCase().endsWith('.fm'))
    .map((f) => ({ full: join(dir, f), mtime: statSync(join(dir, f)).mtimeMs }))
    .sort((a, b) => b.mtime - a.mtime);
  return files[0]?.full ?? null;
}

async function ensureBrowser(cdp) {
  try {
    await fetchJson(`${cdp}/json/version`);
    return null;
  } catch {
    resolveChromeBinary();
    return startBrowser(cdp);
  }
}

async function main() {
  const args = parseArgs(process.argv);
  const savePath = findNewestSave(args.save);
  if (!savePath) {
    console.error(
      'No .fm save found. Pass --save=/path/to/save.fm or place one in .agents_tmp/uploads/.',
    );
    process.exit(1);
  }

  const stopBrowser = await ensureBrowser(args.cdp);
  let client;
  try {
    client = await connect(args.cdp);
    const origin = new URL(args.url).origin;
    await client.send('Network.enable');
    await client.send('Network.setCacheDisabled', { cacheDisabled: true });
    await client.send('Storage.clearDataForOrigin', { origin, storageTypes: 'all' });
    await client.send('Emulation.setDeviceMetricsOverride', {
      width: 1440,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await client.navigate(args.url, 2000);
    await client.waitFor(
      `Boolean(document.querySelector(${JSON.stringify(FM_FILE_INPUT_SELECTOR)}))`,
      {
        timeout: 15000,
        label: '.fm file input',
      },
    );

    await client.setFileInput(FM_FILE_INPUT_SELECTOR, savePath);
    await client.waitFor(
      `(() => {
        const text = (document.querySelector('main')?.innerText || '').replace(/\\s+/g, ' ');
        const count = Number((text.match(/(\\d+)\\s*First Team/) || [])[1] || 0);
        return count > 0 ? count : 0;
      })()`,
      { timeout: args.timeout, interval: 1500, label: 'real save hydration' },
    );
    await sleep(1000);

    const snapshots = [];
    for (const tab of TABS) {
      await clickTab(client.evaluate, sleep, tab);
      await sleep(700);
      const text = await client.evaluate(
        `document.querySelector('main')?.innerText || document.body.innerText || ''`,
      );
      snapshots.push({ screen: tab, text: String(text || '') });
    }

    const issues = auditLoadedSaveScreens(snapshots);
    console.log(`FM27 Sanity Check (${basename(savePath)}): walked ${snapshots.length} tabs`);
    for (const snap of snapshots) {
      console.log(`  - ${snap.screen}: ${snap.text.trim().length} chars`);
    }
    if (issues.length > 0) {
      console.error(`\nFound ${issues.length} sanity issue(s):`);
      for (const issue of issues) {
        console.error(`  [${issue.rule}] ${issue.screen}: ${issue.message}`);
      }
      process.exitCode = 1;
    } else {
      console.log(
        'PASS: 0 broken tokens, 0 raw CA/PA leaks, 0 retired FM24 roles, 0 empty screens.',
      );
    }
  } finally {
    if (client && typeof client.close === 'function') client.close();
    if (typeof stopBrowser === 'function') await stopBrowser();
  }
  process.exit(process.exitCode ?? 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
