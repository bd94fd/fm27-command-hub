#!/usr/bin/env node
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * UI audit for the FM27 Command Hub: touch-target sizes and horizontal
 * overflow, measured in a real browser against the production build.
 *
 *   npm run build
 *   NODE_ENV=production PORT=12000 npm start
 *   npm run ui:audit
 *
 * Needs Node >= 22 (global WebSocket) and a Chromium binary. When no DevTools
 * endpoint answers on --cdp, the script launches its own headless browser.
 */

import { readFileSync } from 'node:fs';
import {
  clickTab,
  connect,
  ensureBrowser,
  reloadAndWait,
  SAVE_HYDRATED_MARKER_EXPR,
  sleep,
} from './lib/browser.mjs';
import { buildBuiltinCampaignSeed } from './lib/campaign-seed.mjs';

const MIN_TAP_PX = 36;
const MIN_TYPOGRAPHY_PX = 12;
const TABS = ['Hub & Analyst', 'Squad', 'Tactics & Corners', 'Transfers', 'Matches', 'Staff'];
const VIEWPORTS = [
  {
    name: 'mobile',
    width: 390,
    height: 844,
    deviceScaleFactor: 2,
    mobile: true,
    enforceTargets: true,
  },
  {
    name: 'pixel-10-pro-xl',
    width: 448,
    height: 998,
    deviceScaleFactor: 2.625,
    mobile: true,
    enforceTargets: true,
  },
  {
    name: 'desktop-1280',
    width: 1280,
    height: 800,
    deviceScaleFactor: 1,
    mobile: false,
    enforceTargets: false,
  },
  {
    name: 'desktop',
    width: 1920,
    height: 1080,
    deviceScaleFactor: 1,
    mobile: false,
    enforceTargets: false,
  },
];

function parseArgs(argv) {
  const args = {
    url: 'http://localhost:12000',
    cdp: 'http://127.0.0.1:9222',
    seed: null,
    seeded: false,
    viewport: null,
    json: false,
  };
  for (const raw of argv.slice(2)) {
    const [key, value] = raw.replace(/^--/, '').split('=');
    if (key === 'json') args.json = true;
    else if (key === 'seeded') args.seeded = true;
    else if (key in args && value !== undefined) args[key] = value;
    else throw new Error(`Unknown argument: ${raw}`);
  }
  return args;
}

// Runs in the page: one pass over the visible viewport.
const PROBE = `(() => {
  const MIN = ${MIN_TAP_PX};
  const small = [];
  const isVisible = (el) => {
    const rect = el.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) return false;
    if (rect.top > window.innerHeight || rect.bottom < 0) return false;
    const style = getComputedStyle(el);
    if (style.visibility === 'hidden' || style.display === 'none' || Number(style.opacity) < 0.05) return false;
    if (el.closest('[aria-hidden="true"]')) return false;
    // Visually-hidden skip links and screen-reader text are not tappable.
    if (style.clip === 'rect(0px, 0px, 0px, 0px)' || style.clip === 'rect(0, 0, 0, 0)') return false;
    if (rect.width <= 1 && rect.height <= 1 && style.position === 'absolute') return false;
    return true;
  };

  for (const el of document.querySelectorAll('button, a[href], [role="button"], input:not([type="hidden"]), select, textarea')) {
    if (!isVisible(el)) continue;
    // A checkbox wrapped in a label is tapped through the label.
    const label = el.closest('label');
    const target = label && isVisible(label) ? label : el;
    const rect = target.getBoundingClientRect();
    if (rect.height >= MIN) continue;
    small.push({
      height: Math.round(rect.height),
      width: Math.round(rect.width),
      label: (el.getAttribute('aria-label') || el.textContent || el.tagName).trim().slice(0, 48),
    });
  }

  const smallTypography = [];
  for (const el of document.querySelectorAll('h1, h2, h3, h4, p, td')) {
    if (!isVisible(el)) continue;
    const text = (el.textContent || '').trim();
    if (!text) continue;
    const fontSize = parseFloat(getComputedStyle(el).fontSize);
    if (Number.isFinite(fontSize) && fontSize < ${MIN_TYPOGRAPHY_PX} - 0.05) {
      smallTypography.push({
        tag: el.tagName.toLowerCase(),
        fontSize: Number(fontSize.toFixed(1)),
        text: text.slice(0, 48),
      });
    }
  }

  const hasDirectText = (el) => {
    for (const child of el.childNodes) {
      if (child.nodeType === Node.TEXT_NODE && (child.textContent || '').trim().length > 0) {
        return true;
      }
    }
    return false;
  };

  let visibleUiTextCount = 0;
  const sub12UiElements = [];
  for (const el of document.querySelectorAll('div, span, button')) {
    if (!isVisible(el)) continue;
    if (el.closest('.type-pitch-chip')) continue;
    if (!hasDirectText(el)) continue;
    visibleUiTextCount += 1;
    const fontSize = parseFloat(getComputedStyle(el).fontSize);
    if (Number.isFinite(fontSize) && fontSize < ${MIN_TYPOGRAPHY_PX} - 0.05) {
      sub12UiElements.push({
        tag: el.tagName.toLowerCase(),
        fontSize: Number(fontSize.toFixed(1)),
        text: (el.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 48),
      });
    }
  }

  return JSON.stringify({
    viewportWidth: window.innerWidth,
    overflowX: document.documentElement.scrollWidth - window.innerWidth,
    smallTargets: small,
    smallTypography,
    visibleUiTextCount,
    sub12UiElements,
    sub12UiPct:
      visibleUiTextCount > 0
        ? Number(((sub12UiElements.length / visibleUiTextCount) * 100).toFixed(1))
        : 0,
  });
})()`;

async function measureDock(evaluate) {
  return evaluate(`(() => {
    const dock = [...document.querySelectorAll('div')]
      .find((d) => /Compare Tray/i.test(d.textContent || '') && getComputedStyle(d).position === 'fixed');
    if (!dock) return JSON.stringify({ found: false });
    const nav = [...document.querySelectorAll('div, nav')]
      .filter((n) => getComputedStyle(n).position === 'fixed')
      .map((n) => n.getBoundingClientRect())
      .filter((r) => r.height > 40 && r.bottom >= window.innerHeight - 2 && r.width > 300)
      .pop();
    const rect = dock.getBoundingClientRect();
    return JSON.stringify({
      found: true,
      gapAboveNav: nav ? Math.round(nav.top - rect.bottom) : null,
      leftInset: Math.round(rect.left),
      rightInset: Math.round(window.innerWidth - rect.right),
      height: Math.round(rect.height),
    });
  })()`);
}

async function main() {
  const args = parseArgs(process.argv);
  const seed =
    args.seeded || args.seed === 'builtin'
      ? buildBuiltinCampaignSeed()
      : args.seed
        ? readFileSync(args.seed, 'utf8')
        : null;
  const activeViewports = args.viewport
    ? VIEWPORTS.filter((v) => v.name === args.viewport)
    : args.seeded || args.seed === 'builtin'
      ? VIEWPORTS.filter((v) => v.name === 'desktop-1280')
      : VIEWPORTS.filter((v) => v.name !== 'desktop-1280');
  if (activeViewports.length === 0) {
    throw new Error(`Unknown viewport: ${args.viewport}`);
  }
  const stopBrowser = await ensureBrowser(args.cdp);
  let client = null;

  const report = { url: args.url, viewports: {}, dock: null, violations: [] };

  try {
    client = await connect(args.cdp);
    const { send, evaluate } = client;
    await send('Page.enable');
    await send('Runtime.enable');
    await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });

    for (const viewport of activeViewports) {
      await send('Emulation.setDeviceMetricsOverride', {
        width: viewport.width,
        height: viewport.height,
        deviceScaleFactor: viewport.deviceScaleFactor,
        mobile: viewport.mobile,
      });
      await send('Page.navigate', { url: args.url });
      await sleep(1500);

      // A stale service worker would audit the previous build.
      await evaluate(`(async () => {
        try {
          const registrations = await navigator.serviceWorker.getRegistrations();
          await Promise.all(registrations.map((r) => r.unregister()));
          const keys = await caches.keys();
          await Promise.all(keys.map((k) => caches.delete(k)));
        } catch {}
        ${seed ? `localStorage.setItem('fm27_command_hub_state_v1', ${JSON.stringify(seed)});` : ''}
        return true;
      })()`);
      await reloadAndWait(
        client,
        seed
          ? SAVE_HYDRATED_MARKER_EXPR
          : `document.readyState === 'complete' && Boolean(document.querySelector('main'))`,
        {
          timeout: 20_000,
          interval: 250,
          label: seed ? 'seeded campaign hydration' : 'initial main shell readiness',
        },
      );
      await sleep(500);

      const tabs = {};
      for (const tab of TABS) {
        if (!(await clickTab(evaluate, sleep, tab))) {
          tabs[tab] = { error: 'tab button not found' };
          report.violations.push(`${viewport.name}/${tab}: tab button not found`);
          continue;
        }
        await sleep(1500);
        const result = JSON.parse(await evaluate(PROBE));
        tabs[tab] = result;
        if (result.overflowX > 0) {
          report.violations.push(
            `${viewport.name}/${tab}: horizontal overflow ${result.overflowX}px`,
          );
        }
        if (viewport.enforceTargets && result.smallTargets.length > 0) {
          report.violations.push(
            `${viewport.name}/${tab}: ${result.smallTargets.length} target(s) under ${MIN_TAP_PX}px`,
          );
        }
        if (result.smallTypography && result.smallTypography.length > 0) {
          report.violations.push(
            `${viewport.name}/${tab}: ${result.smallTypography.length} heading/body/cell element(s) under ${MIN_TYPOGRAPHY_PX}px (${result.smallTypography
              .slice(0, 3)
              .map((t) => `<${t.tag}> ${t.fontSize}px "${t.text}"`)
              .join(', ')})`,
          );
        }
      }
      report.viewports[viewport.name] = tabs;
    }

    if (seed) {
      await send('Emulation.setDeviceMetricsOverride', {
        width: 390,
        height: 844,
        deviceScaleFactor: 2,
        mobile: true,
      });
      await sleep(500);
      await clickTab(evaluate, sleep, 'Squad');
      await sleep(1500);
      const toggled = await evaluate(`(() => {
        const toggle = [...document.querySelectorAll('button')]
          .find((b) => (b.getAttribute('aria-label') || '').includes('compare tray'));
        if (!toggle) return false;
        toggle.click();
        return true;
      })()`);
      if (toggled) {
        await sleep(1000);
        report.dock = JSON.parse(await measureDock(evaluate));
        if (report.dock.found && report.dock.gapAboveNav !== null && report.dock.gapAboveNav < 0) {
          report.violations.push(
            `mobile/dock: overlaps bottom nav by ${-report.dock.gapAboveNav}px`,
          );
        }
      } else {
        report.dock = { found: false, reason: 'no compare toggle on the squad list' };
      }
    }

    if (args.json) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      for (const [name, tabs] of Object.entries(report.viewports)) {
        const enforced = VIEWPORTS.find((v) => v.name === name)?.enforceTargets;
        console.log(`\n${name}${enforced ? '' : ' (pointer layout, target sizes informational)'}`);
        for (const [tab, result] of Object.entries(tabs)) {
          if (result.error) {
            console.log(`  ${tab.padEnd(18)} ${result.error}`);
            continue;
          }
          const targets = result.smallTargets.length
            ? `  <-- ${result.smallTargets.map((t) => `${t.height}px ${t.label}`).join(', ')}`
            : '';
          const sub12 = result.smallTypography?.length ?? 0;
          const sub12Ui = result.sub12UiElements?.length ?? 0;
          const sub12UiPct = result.sub12UiPct ?? 0;
          console.log(
            `  ${tab.padEnd(18)} overflowX=${String(result.overflowX).padStart(3)}px  under${MIN_TAP_PX}px=${result.smallTargets.length}  sub${MIN_TYPOGRAPHY_PX}px=${sub12}  sub${MIN_TYPOGRAPHY_PX}ui=${sub12Ui}(${sub12UiPct}%)${targets}`,
          );
        }
      }
      if (report.dock) {
        console.log(
          report.dock.found
            ? `\ndock: ${report.dock.gapAboveNav}px above bottom nav, insets ${report.dock.leftInset}/${report.dock.rightInset}px`
            : `\ndock: skipped (${report.dock.reason})`,
        );
      }
      console.log(
        report.violations.length
          ? `\nFAIL (${report.violations.length})\n${report.violations.map((v) => `  - ${v}`).join('\n')}`
          : `\nPASS: no overflow and no touch targets under ${MIN_TAP_PX}px`,
      );
    }
  } finally {
    client?.close();
    stopBrowser?.();
  }

  process.exit(report.violations.length ? 1 : 0);
}

main().catch((error) => {
  console.error(error.message);
  process.exit(2);
});
