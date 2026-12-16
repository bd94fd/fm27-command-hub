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

import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { findChromeBinary } from './lib/browser.mjs';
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

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function fetchJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} -> ${res.status}`);
  return res.json();
}

async function ensureBrowser(cdp) {
  try {
    await fetchJson(`${cdp}/json/version`);
    return null;
  } catch {
    // No endpoint yet: start our own.
  }

  const port = new URL(cdp).port || '9222';
  const binary = findChromeBinary();
  const profile = mkdtempSync(join(tmpdir(), 'fm27-ui-audit-'));
  const child = spawn(
    binary,
    [
      '--headless=new',
      '--no-sandbox',
      '--disable-gpu',
      '--hide-scrollbars',
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${profile}`,
      'about:blank',
    ],
    { stdio: 'ignore' },
  );

  for (let attempt = 0; attempt < 40; attempt += 1) {
    await sleep(250);
    try {
      await fetchJson(`${cdp}/json/version`);
      return () => {
        child.kill();
        try {
          rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
        } catch {
          // Chromium may still be flushing the profile; a stray temp dir is harmless.
        }
      };
    } catch {
      // still booting
    }
  }
  child.kill();
  throw new Error(`Could not start ${binary} on ${cdp}. Set CHROME_BIN or pass --cdp.`);
}

async function connect(cdp) {
  const targets = await fetchJson(`${cdp}/json/list`);
  const page = targets.find((target) => target.type === 'page');
  if (!page) throw new Error('No page target available in the browser');

  const ws = new WebSocket(page.webSocketDebuggerUrl);
  const pending = new Map();
  let nextId = 0;

  ws.addEventListener('message', (event) => {
    const message = JSON.parse(event.data);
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

  return { send, evaluate, close: () => ws.close() };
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

const MOBILE_TAB_ALIASES = {
  Hub: { primary: 'Analyst', subTab: null },
  'Hub & Analyst': { primary: 'Analyst', subTab: null },
  Squad: { primary: 'Squad', subTab: null },
  Tactics: { primary: 'Tactics', subTab: null },
  'Tactics & Corners': { primary: 'Tactics', subTab: null },
  Transfers: { primary: 'Transfers', subTab: null },
  Matches: { primary: 'Matches', subTab: null },
  Staff: { primary: 'Staff', subTab: null },
};

async function clickTab(evaluate, label) {
  const shortLabel = label.split(/\s*[&·]\s*/)[0].trim();
  const alias = MOBILE_TAB_ALIASES[label] ?? { primary: shortLabel, subTab: null };
  const clickedMode = await evaluate(`(() => {
    const wanted = ${JSON.stringify(label)};
    const mobilePrimary = ${JSON.stringify(alias.primary)};
    const isVisible = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden'; };
    const mobileNav = document.querySelector('nav[aria-label="Mobile sections"]');
    if (mobileNav && isVisible(mobileNav)) {
      if (mobilePrimary === 'Analyst') {
        const askBtn = document.querySelector('button[aria-label="Ask AI Analyst"]');
        if (askBtn && isVisible(askBtn)) {
          askBtn.click();
          return 'mobile-header-ask';
        }
      }
      const mBtn = [...mobileNav.querySelectorAll('button')].find(
        (b) => isVisible(b) && (b.textContent.trim() === mobilePrimary || b.textContent.trim().startsWith(mobilePrimary)),
      );
      if (mBtn) {
        mBtn.click();
        return 'mobile-strip';
      }
    }
    const nav = document.querySelector('nav[aria-label="Primary sections"]');
    const scope = nav && isVisible(nav) ? nav : null;
    if (!scope) return '';
    const button =
      [...scope.querySelectorAll('button')].find(
        (b) => isVisible(b) && b.textContent.trim().startsWith(wanted),
      ) ||
      [...scope.querySelectorAll('button')].find(
        (b) => isVisible(b) && b.textContent.trim().startsWith(${JSON.stringify(shortLabel)}),
      );
    if (!button) return '';
    button.click();
    return 'desktop-nav';
  })()`);

  if (clickedMode === 'mobile-strip' && alias.subTab) {
    await sleep(350);
    await evaluate(`(() => {
      const subLabel = ${JSON.stringify(alias.subTab)};
      const scope = document.querySelector('main') || document;
      const buttons = [...scope.querySelectorAll('button')].filter((b) => b.getClientRects().length > 0);
      const subBtn =
        buttons.find((b) => b.textContent.trim() === subLabel) ||
        buttons.find((b) => b.textContent.trim().startsWith(subLabel));
      if (subBtn) subBtn.click();
      return Boolean(subBtn);
    })()`);
    return true;
  }
  if (clickedMode) return true;

  // Mobile uses the top-left Menu quick-switcher drawer (aria-controls="mobile-more-sheet").
  const opened = await evaluate(`(() => {
    if (document.getElementById('mobile-more-sheet')) return true;
    const menuBtn = document.querySelector('button[aria-controls="mobile-more-sheet"]');
    if (menuBtn && menuBtn.getClientRects().length > 0) {
      menuBtn.click();
      return true;
    }
    const more = [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'More');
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
  return evaluate(`(() => {
    const wanted = ${JSON.stringify(label)};
    const shortWanted = ${JSON.stringify(shortLabel)};
    const mobilePrimary = ${JSON.stringify(alias.primary)};
    const sheet = document.getElementById('mobile-more-sheet');
    if (!sheet) return false;
    const buttons = [...sheet.querySelectorAll('button')];
    const button =
      buttons.find((b) => b.textContent.trim().startsWith(wanted)) ||
      buttons.find((b) => b.textContent.trim().startsWith(shortWanted)) ||
      buttons.find((b) => b.textContent.trim().startsWith(mobilePrimary));
    if (!button) return false;
    button.click();
    return true;
  })()`);
}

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
  const { send, evaluate, close } = await connect(args.cdp);

  const report = { url: args.url, viewports: {}, dock: null, violations: [] };

  try {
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
      await send('Page.reload', { ignoreCache: true });
      await sleep(2500);

      const tabs = {};
      for (const tab of TABS) {
        if (!(await clickTab(evaluate, tab))) {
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
      await clickTab(evaluate, 'Squad');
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
    close();
    stopBrowser?.();
  }

  process.exit(report.violations.length ? 1 : 0);
}

main().catch((error) => {
  console.error(error.message);
  process.exit(2);
});
