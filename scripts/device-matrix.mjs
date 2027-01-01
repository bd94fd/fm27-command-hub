#!/usr/bin/env node
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Device matrix for the FM27 Command Hub: the same build measured as desktop
 * Chrome, Android Chrome at two sizes, Android in landscape, an installed PWA
 * in standalone display mode, and a phone with text scaled to 200%.
 *
 *   npm run build
 *   NODE_ENV=production PORT=12000 npm start
 *   npm run device:matrix
 *   npm run device:matrix -- --json
 *
 * Needs Node >= 22 (global WebSocket) and a Chromium binary, same as ui:audit.
 * Safari/WebKit is a separate run: see scripts/webkit-matrix.mjs.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { clickTab as clickTabShared, connect, ensureBrowser, sleep } from './lib/browser.mjs';
import {
  MATRIX_SEEDED_VIEWS,
  MATRIX_TABS,
  MIN_INPUT_FONT_PX,
  STATE_KEY,
  buildDeviceMatrixProbe,
  classifyMatrixHttpErrors,
  clearBrowserCaches,
  closeMatrixModal,
  collectTabFailures,
  openMatrixSeededView,
  parseMatrixArgs,
  reportMatrixResults,
  resolveMatrixSeed,
  summarizeMatrixProfileTabs,
} from './lib/device-matrix-helpers.mjs';

const MIN_TAP_PX = 36;
const MIN_MOUSE_TARGET_PX = 24;
const DEFAULT_ARGS = {
  url: 'http://localhost:12000',
  cdp: 'http://127.0.0.1:9222',
  json: false,
  only: null,
  seed: null,
  screenshots: null,
};

const ANDROID_UA =
  'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

const PROFILES = [
  {
    name: 'desktop-chrome',
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1,
    mobile: false,
    touch: false,
    note: 'Desktop Chrome',
  },
  {
    name: 'android-chrome',
    viewport: { width: 412, height: 915 },
    deviceScaleFactor: 2.625,
    mobile: true,
    touch: true,
    userAgent: ANDROID_UA,
    note: 'Pixel 7 portrait',
  },
  {
    name: 'pixel-10-pro-xl',
    viewport: { width: 448, height: 998 },
    deviceScaleFactor: 2.625,
    mobile: true,
    touch: true,
    userAgent: ANDROID_UA,
    note: 'Pixel 10 Pro XL portrait',
  },
  {
    name: 'android-small',
    viewport: { width: 320, height: 568 },
    deviceScaleFactor: 2,
    mobile: true,
    touch: true,
    userAgent: ANDROID_UA,
    note: 'Smallest common Android (iPhone SE class)',
  },
  {
    name: 'android-landscape',
    viewport: { width: 844, height: 390 },
    deviceScaleFactor: 2.625,
    mobile: true,
    touch: true,
    userAgent: ANDROID_UA,
    note: 'Phone in landscape, short viewport',
  },
  {
    name: 'pwa-standalone',
    viewport: { width: 412, height: 915 },
    deviceScaleFactor: 2.625,
    mobile: true,
    touch: true,
    userAgent: ANDROID_UA,
    standalone: true,
    note: 'Installed PWA, no browser chrome',
  },
  {
    name: 'text-200',
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    mobile: true,
    touch: true,
    userAgent: ANDROID_UA,
    rootFontScale: 2,
    note: 'Phone with text scaled to 200% (WCAG 1.4.4)',
  },
];

async function applyProfile(send, evaluate, profile, url, seedPayload) {
  await send('Emulation.setDeviceMetricsOverride', {
    width: profile.viewport.width,
    height: profile.viewport.height,
    deviceScaleFactor: profile.deviceScaleFactor,
    mobile: profile.mobile,
  });
  await send('Emulation.setTouchEmulationEnabled', {
    enabled: Boolean(profile.touch),
    maxTouchPoints: profile.touch ? 5 : 1,
  });
  if (profile.userAgent) {
    await send('Emulation.setUserAgentOverride', { userAgent: profile.userAgent });
  }
  // CDP cannot emulate display-mode, so an installed app is simulated the only honest
  // way left: answer the two queries the app itself uses to detect it.
  await send('Page.navigate', { url: 'about:blank' });
  await send('Page.enable');
  const shimIds = [];
  if (profile.standalone) {
    const added = await send('Page.addScriptToEvaluateOnNewDocument', {
      source: `(() => {
        const real = window.matchMedia.bind(window);
        window.matchMedia = (query) =>
          query.includes('display-mode: standalone')
            ? { matches: true, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false }
            : real(query);
        Object.defineProperty(navigator, 'standalone', { get: () => true, configurable: true });
      })();`,
    });
    if (added.result?.identifier) shimIds.push(added.result.identifier);
  }
  if (seedPayload) {
    const seeded = await send('Page.addScriptToEvaluateOnNewDocument', {
      source: `try { localStorage.setItem(${JSON.stringify(STATE_KEY)}, ${JSON.stringify(seedPayload)}); } catch {}`,
    });
    if (seeded.result?.identifier) shimIds.push(seeded.result.identifier);
  }
  // Clears any emulation left over from an earlier run in a reused browser.
  await send('Emulation.setEmulatedMedia', { features: [] });
  // An HTTP-cached bundle would be measured instead of the current dist/.
  await send('Network.setCacheDisabled', { cacheDisabled: true });
  await send('Page.navigate', { url });
  await sleep(1500);
  // A service worker left from an earlier build would serve stale assets, and the
  // measurement would describe code that is not in dist/.
  await clearBrowserCaches(evaluate);
  await send('Page.navigate', { url });
  await sleep(1500);
  // Fonts decide whether the header truncates, so measure after the swap, not during it.
  await evaluate(`document.fonts.ready.then(() => true)`).catch(() => null);
  await sleep(1200);
  if (profile.rootFontScale) {
    // Tailwind measures in rem, so scaling the root font is how a phone with large
    // text actually renders this UI.
    await send('Runtime.evaluate', {
      expression: `document.documentElement.style.fontSize = '${16 * profile.rootFontScale}px'`,
    });
    await sleep(500);
  }
  return { shimIds };
}

async function readPwaState(evaluate) {
  return evaluate(`(async () => {
    const registration = await navigator.serviceWorker?.getRegistration?.();
    const link = document.querySelector('link[rel="manifest"]');
    let manifest = null;
    try { manifest = link ? await (await fetch(link.href)).json() : null; } catch { manifest = null; }
    return {
      serviceWorker: Boolean(registration),
      display: manifest?.display ?? null,
      startUrl: manifest?.start_url ?? null,
      icons: Array.isArray(manifest?.icons) ? manifest.icons.map((i) => i.sizes) : null,
      themeColor: manifest?.theme_color ?? null,
      viewportMeta: document.querySelector('meta[name="viewport"]')?.content ?? null,
      installPromptVisible: [...document.querySelectorAll('button, [role="button"]')]
        .some((el) => /add to home screen|install/i.test(el.textContent || '')),
    };
  })()`);
}

async function run() {
  const args = parseMatrixArgs(process.argv, DEFAULT_ARGS);
  const profiles = args.only ? PROFILES.filter((p) => p.name === args.only) : PROFILES;
  if (profiles.length === 0) throw new Error(`No profile named ${args.only}`);

  if (args.screenshots) mkdirSync(args.screenshots, { recursive: true });
  const seed = resolveMatrixSeed(args.seed);
  const stopBrowser = await ensureBrowser(args.cdp);
  const client = await connect(args.cdp);
  const results = [];

  try {
    await client.send('Runtime.enable');
    for (const profile of profiles) {
      const url = `${args.url}/?tab=hub&matrix=${profile.name}`;
      client.consoleErrors.length = 0;
      client.httpErrors.length = 0;
      client.httpErrorDetails.length = 0;
      await client.navigate('about:blank', 200);
      const shim = await applyProfile(client.send, client.evaluate, profile, url, seed);

      const entry = { profile: profile.name, note: profile.note, seeded: Boolean(seed), tabs: [] };
      const minTapFloor = profile.touch ? MIN_TAP_PX : MIN_MOUSE_TARGET_PX;
      const minInputFontFloor = profile.touch ? MIN_INPUT_FONT_PX : 0;
      const probeExpr = buildDeviceMatrixProbe(minTapFloor, minInputFontFloor);
      for (const label of MATRIX_TABS) {
        const opened = await clickTabShared(client.evaluate, sleep, label);
        await sleep(900);
        if (args.screenshots) {
          const shot = await client.send('Page.captureScreenshot', { format: 'png' });
          const name = `${profile.name}-${label.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.png`;
          if (shot.result?.data)
            writeFileSync(`${args.screenshots}/${name}`, Buffer.from(shot.result.data, 'base64'));
        }
        const probe = await client.evaluate(probeExpr);
        entry.tabs.push({ tab: label, opened, ...probe });
      }

      if (seed) {
        for (const view of MATRIX_SEEDED_VIEWS) {
          const outcome = await openMatrixSeededView(client.evaluate, sleep, clickTabShared, view);
          if (args.screenshots && outcome.opened) {
            const shot = await client.send('Page.captureScreenshot', { format: 'png' });
            const name = `${profile.name}-${view.label.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.png`;
            if (shot.result?.data)
              writeFileSync(`${args.screenshots}/${name}`, Buffer.from(shot.result.data, 'base64'));
          }
          const probe = await client.evaluate(probeExpr);
          entry.tabs.push({
            tab: view.label,
            opened: outcome.opened,
            ...(outcome.openError ? { openError: outcome.openError } : {}),
            ...probe,
          });
          if (view.kind === 'modal' && outcome.opened) {
            await closeMatrixModal(client.evaluate, () => client.pressEscape(), sleep, view);
          }
        }
      }

      entry.pwa = await readPwaState(client.evaluate);
      await client.waitForHttpErrorBodies();
      const classifiedHttp = classifyMatrixHttpErrors(client.httpErrorDetails);
      client.httpErrors.length = 0;
      client.httpErrorDetails.length = 0;
      for (const identifier of shim.shimIds) {
        await client.send('Page.removeScriptToEvaluateOnNewDocument', { identifier });
      }
      entry.consoleErrors = [...new Set(client.consoleErrors)].slice(0, 5);
      entry.failures = collectTabFailures(entry.tabs, {
        minTapPx: minTapFloor,
        minInputFontPx: MIN_INPUT_FONT_PX,
        profile: profile.name,
      });
      // The install banner is pointless once the app is on the home screen.
      if (profile.standalone && entry.pwa.installPromptVisible) {
        entry.failures.push('standalone: install banner is still offered inside the installed app');
      }
      if (entry.tabs[0].standalone !== Boolean(profile.standalone)) {
        entry.failures.push(
          `standalone detection mismatch (app reports ${entry.tabs[0].standalone})`,
        );
      }
      if (entry.consoleErrors.length > 0) {
        entry.failures.push(`console: ${entry.consoleErrors[0]}`);
      }
      entry.unexercised = classifiedHttp.unexercised;
      entry.httpErrors = classifiedHttp.httpErrors;
      if (entry.httpErrors.length > 0) entry.failures.push(`http: ${entry.httpErrors[0]}`);
      results.push(entry);
    }
  } finally {
    client.close();
    if (stopBrowser) stopBrowser();
  }

  reportMatrixResults(results, {
    json: args.json,
    formatJsonPayload: (entries) => ({ profiles: entries }),
    formatTextLines: (entries, failed) => {
      const lines = [];
      for (const entry of entries) {
        const status = entry.failures.length === 0 ? 'PASS' : 'FAIL';
        const { maxOverflowX: overflow, totalSmallTargets } = summarizeMatrixProfileTabs(
          entry.tabs,
        );
        lines.push(
          `${status} ${entry.profile.padEnd(18)} (${entry.note}${entry.seeded ? ', loaded save' : ''}) ` +
            `overflow=${overflow}px smallTargets=${totalSmallTargets} ` +
            `root=${entry.tabs[0].rootFontSize}px standalone=${entry.tabs[0].standalone}`,
        );
        if (entry.unexercised?.length > 0) {
          lines.push(
            `     ~ Analyst API not exercised here (no GEMINI_API_KEY in this environment)`,
          );
        }
        for (const failure of entry.failures) lines.push(`     - ${failure}`);
      }
      lines.push(
        failed.length === 0
          ? `PASS: ${entries.length} profiles clean`
          : `FAIL: ${failed.length} of ${entries.length} profiles have findings`,
      );
      return lines;
    },
  });
}

run().catch((err) => {
  console.error(err.message || err);
  process.exitCode = 1;
});
