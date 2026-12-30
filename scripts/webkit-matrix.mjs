#!/usr/bin/env node
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * WebKit half of the device matrix: the same build measured in Safari, which is
 * the engine every iPhone and iPad uses. Chromium cannot stand in for it, and no
 * amount of Android testing tells you what happens in Safari.
 *
 *   npm run build
 *   NODE_ENV=production PORT=12000 npm start
 *   npm run device:webkit                       # needs Playwright + WebKit browsers
 *   npm run device:webkit -- --seed=<state.json>
 *
 * Playwright is deliberately not a dependency of this project: it exists for this
 * one check, and forcing every install and CI run to download a second engine is
 * not a good trade. Install it on demand:
 *
 *   npx playwright install --with-deps webkit
 *
 * Exit code 1 means the engine found a defect, which is the point of running it.
 */

import { mkdirSync } from 'node:fs';
import { clickTab, sleep } from './lib/browser.mjs';
import {
  MATRIX_SEEDED_VIEWS,
  MATRIX_TABS,
  MIN_INPUT_FONT_PX,
  STATE_KEY,
  WEBKIT_DEFAULT_ARGS,
  WEBKIT_PROFILES,
  buildDeviceMatrixProbe,
  classifyMatrixHttpErrors,
  clearBrowserCaches,
  closeMatrixModal,
  collectTabFailures,
  openMatrixSeededView,
  parseMatrixArgs,
  reportMatrixResults,
  resolveMatrixSeed,
} from './lib/device-matrix-helpers.mjs';

const MIN_TAP_PX_PHONE = 36;
const MIN_TAP_PX_TABLET = 32;
const DEFAULT_ARGS = WEBKIT_DEFAULT_ARGS;
const PROFILES = WEBKIT_PROFILES;

async function loadPlaywright() {
  for (const candidate of ['playwright', 'playwright-core']) {
    try {
      return await import(candidate);
    } catch {
      // try the next one
    }
  }
  console.error(
    'Playwright is not installed. Run `npm i -D playwright` (or use npx) and `npx playwright install --with-deps webkit` first.',
  );
  process.exit(2);
}

async function run() {
  const args = parseMatrixArgs(process.argv, DEFAULT_ARGS);
  const profiles = args.only ? PROFILES.filter((p) => p.name === args.only) : PROFILES;
  if (profiles.length === 0) throw new Error(`No profile named ${args.only}`);

  const seed = resolveMatrixSeed(args.seed);
  if (args.screenshots) mkdirSync(args.screenshots, { recursive: true });

  const { webkit } = await loadPlaywright();
  const browser = await webkit.launch();
  const results = [];

  for (const profile of profiles) {
    const context = await browser.newContext({
      viewport: profile.viewport,
      deviceScaleFactor: profile.deviceScaleFactor,
      isMobile: true,
      hasTouch: true,
      userAgent: profile.userAgent,
      reducedMotion: 'no-preference',
    });
    if (profile.standalone) {
      await context.addInitScript(() => {
        const real = window.matchMedia.bind(window);
        window.matchMedia = (query) =>
          query.includes('display-mode: standalone')
            ? {
                matches: true,
                media: query,
                addEventListener() {},
                removeEventListener() {},
                addListener() {},
                removeListener() {},
                onchange: null,
                dispatchEvent: () => false,
              }
            : real(query);
        Object.defineProperty(navigator, 'standalone', { get: () => true, configurable: true });
      });
    }
    if (seed) {
      await context.addInitScript(
        ([key, value]) => {
          try {
            window.localStorage.setItem(key, value);
          } catch {
            // first document may not have an origin yet
          }
        },
        [STATE_KEY, seed],
      );
    }
    const page = await context.newPage();
    const consoleErrors = [];
    page.on('console', (message) => {
      if (message.type() === 'error') consoleErrors.push(message.text().slice(0, 160));
    });
    page.on('pageerror', (error) => consoleErrors.push(`uncaught: ${String(error).slice(0, 160)}`));
    const rawHttpErrors = [];
    page.on('response', async (response) => {
      if (response.status() < 400) return;
      const url = response.url().slice(0, 120);
      let body = '';
      try {
        body = (await response.text()).slice(0, 400);
      } catch {
        // body already gone
      }
      rawHttpErrors.push({
        status: response.status(),
        url,
        line: `${response.status()} ${url}`,
        body,
      });
    });

    const evaluate = (expr) => page.evaluate(expr);
    await page.goto(`${args.url}/?tab=hub&webkit=${profile.name}`, { waitUntil: 'load' });
    await clearBrowserCaches(evaluate);
    await page.goto(`${args.url}/?tab=hub&webkit=${profile.name}`, { waitUntil: 'load' });
    await page.evaluate(() => document.fonts.ready.then(() => true));
    await page.waitForTimeout(1200);
    if (profile.rootFontScale) {
      await page.evaluate((scale) => {
        document.documentElement.style.fontSize = `${16 * scale}px`;
      }, profile.rootFontScale);
      await page.waitForTimeout(500);
    }

    const floor = profile.viewport.width >= 700 ? MIN_TAP_PX_TABLET : MIN_TAP_PX_PHONE;
    const probeExpr = buildDeviceMatrixProbe(floor, MIN_INPUT_FONT_PX);
    const entry = {
      profile: profile.name,
      note: profile.note,
      seeded: Boolean(seed),
      tabs: [],
      failures: [],
    };
    for (const label of MATRIX_TABS) {
      const opened = await clickTab(evaluate, sleep, label);
      await page.waitForTimeout(900);
      const probe = await evaluate(probeExpr);
      entry.tabs.push({ tab: label, opened, ...probe });
      if (args.screenshots) {
        await page.screenshot({
          path: `${args.screenshots}/${profile.name}-${label.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.png`,
        });
      }
    }
    if (seed) {
      for (const view of MATRIX_SEEDED_VIEWS) {
        const outcome = await openMatrixSeededView(evaluate, sleep, clickTab, view);
        const probe = await evaluate(probeExpr);
        entry.tabs.push({
          tab: view.label,
          opened: outcome.opened,
          ...(outcome.openError ? { openError: outcome.openError } : {}),
          ...probe,
        });
        if (args.screenshots && outcome.opened) {
          await page.screenshot({
            path: `${args.screenshots}/${profile.name}-${view.label.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.png`,
          });
        }
        if (view.kind === 'modal' && outcome.opened) {
          await closeMatrixModal(evaluate, () => page.keyboard.press('Escape'), sleep);
        }
      }
    }
    entry.failures.push(
      ...collectTabFailures(entry.tabs, {
        minTapPx: floor,
        minInputFontPx: MIN_INPUT_FONT_PX,
        unopenedMessage: 'navigation did not reach that tab, so this row measured the wrong screen',
      }),
    );

    // A local build has no GEMINI_API_KEY, so Analyst requests cannot succeed here.
    // That is the harness's environment, not a device defect.
    const classifiedHttp = classifyMatrixHttpErrors(rawHttpErrors);
    entry.unexercised = classifiedHttp.unexercised;
    entry.httpErrors = classifiedHttp.httpErrors;
    if (entry.httpErrors.length > 0) entry.failures.push(`http: ${entry.httpErrors[0]}`);
    // An ignored viewport key is a harmless Safari notice, and a bare "Failed to load
    // resource" line duplicates the HTTP entry reported above with its URL.
    entry.consoleErrors = [...new Set(consoleErrors)]
      .filter((line) => !/viewport argument key/i.test(line))
      .filter((line) => !/^Failed to load resource/i.test(line))
      .slice(0, 5);
    if (entry.consoleErrors.length > 0) entry.failures.push(`console: ${entry.consoleErrors[0]}`);
    results.push(entry);
    await context.close();
  }

  await browser.close();

  reportMatrixResults(results, {
    json: args.json,
    formatJsonPayload: (entries) => ({ engine: 'webkit', profiles: entries }),
    formatTextLines: (entries, failed) => {
      const lines = [];
      for (const entry of entries) {
        const overflow = Math.max(...entry.tabs.map((tab) => tab.overflowX));
        lines.push(
          `${entry.failures.length === 0 ? 'PASS' : 'FAIL'} ${entry.profile.padEnd(16)} (${entry.note}${entry.seeded ? ', loaded save' : ''}) overflow=${overflow}px`,
        );
        if (entry.unexercised.length > 0) {
          lines.push(
            `     ~ Analyst chat not exercised: no GEMINI_API_KEY in this environment (${entry.unexercised[0]})`,
          );
        }
        for (const failure of entry.failures) lines.push(`     - ${failure}`);
      }
      lines.push(
        failed.length === 0
          ? `PASS: ${entries.length} Safari profiles clean`
          : `FAIL: ${failed.length} of ${entries.length} Safari profiles have findings`,
      );
      return lines;
    },
  });
}

run().catch((error) => {
  console.error(error.message || error);
  process.exitCode = 1;
});
