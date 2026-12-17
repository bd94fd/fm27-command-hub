#!/usr/bin/env node
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Deterministic seeded Chromium-over-CDP browser E2E gate for PR and release CI.
 * Runs without any external `.fm` save file by seeding the built-in campaign
 * fixture (`scripts/lib/campaign-seed.mjs`) into `localStorage` after bypassing
 * the VitePWA service worker and HTTP cache.
 *
 * Walks both desktop (`1440x900`, fine pointer + hover) and mobile (`390x844`,
 * coarse touch) viewports through:
 *   1. Clean onboarding empty state + served bundle verification
 *   2. Seeded campaign hydration (`Arsenal`, 14 players)
 *   3. Navigation and rendering across all six top-level tabs
 *   4. Interactive modal open/close (`PlayerDetailModal` on Squad)
 *   5. Campaign backup export, browser wipe, restore, and reload persistence
 *   6. State-mutating flows (stubbed Analyst chat reply + reload persistence,
 *      Shortlist target tracking + `localStorage` persistence after reload)
 *   7. Error-recovery flows (corrupt backup JSON validation, Analyst API HTTP 500
 *      and network failure fallback + follow-up recovery, corrupt `localStorage`
 *      boot recovery to onboarding)
 *   8. Zero uncaught runtime errors, zero unexpected console errors, zero
 *      unexpected HTTP >= 400 errors, and zero `AppErrorBoundary` fallbacks
 */

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import {
  clickTab,
  connect,
  fetchJson,
  SAVE_HYDRATED_MARKER_EXPR,
  sleep,
  startBrowser,
  TAB_TARGETS,
  withExpectedErrors,
  withFetchStub,
} from './lib/browser.mjs';
import { buildBuiltinCampaignSeed } from './lib/campaign-seed.mjs';

const AXE_PATH = resolve(process.cwd(), 'node_modules/axe-core/axe.min.js');

const STATE_KEY = 'fm27_command_hub_state_v1';
const CHAT_STORAGE_KEY = 'fm27_command_hub_chat_history_v1';
const TRACKED_TARGETS_KEY = 'fm27_command_hub_tracked_targets_v1';
const EXPECTED_CLUB = 'Arsenal';
const EXPECTED_PLAYERS = 14;
const SEEDED_SHORTLIST_TARGET = 'Benjamin Sesko';

const SEEDED_HYDRATED_EXPR = `(() => {
  const base = Number(${SAVE_HYDRATED_MARKER_EXPR}) || 0;
  if (base > 0) return base;
  const text = ((document.querySelector('header')?.innerText || '') + ' ' + (document.querySelector('main')?.innerText || '')).replace(/\\s+/g, ' ');
  if (text.includes(${JSON.stringify(EXPECTED_CLUB)}) && !/Awaiting \\.fm Save/i.test(text)) {
    return 1;
  }
  return 0;
})()`;

const TABS = [
  { label: 'Hub', expected: /Command Hub|Club KPIs|Arsenal|Analyst/i },
  { label: 'Squad', expected: /Squad|David Raya|William Saliba|Bukayo Saka/i },
  { label: 'Tactics', expected: /Tactics|4-3-3|Pitch|Formation|XI/i },
  { label: 'Transfers', expected: /Transfer|Shortlist|Squad Audit|Contracts/i },
  { label: 'Matches', expected: /Match|Chelsea|Inter Milan|Liverpool/i },
  { label: 'Staff', expected: /Staff|Albert Stuivenberg|Nicolas Jover/i },
];

const PROFILES = {
  desktop: {
    name: 'desktop',
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1,
    mobile: false,
    touch: false,
    userAgent: null,
    mediaFeatures: [
      { name: 'pointer', value: 'fine' },
      { name: 'hover', value: 'hover' },
      { name: 'any-pointer', value: 'fine' },
      { name: 'any-hover', value: 'hover' },
    ],
  },
  mobile: {
    name: 'mobile',
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    mobile: true,
    touch: true,
    userAgent:
      'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
    mediaFeatures: [
      { name: 'pointer', value: 'coarse' },
      { name: 'hover', value: 'none' },
      { name: 'any-pointer', value: 'coarse' },
      { name: 'any-hover', value: 'none' },
    ],
  },
};

function parseArgs(argv) {
  const args = {
    url: process.env.E2E_URL || 'http://127.0.0.1:12000',
    cdp: process.env.CDP_URL || 'http://127.0.0.1:9222',
    profiles: ['desktop', 'mobile'],
    screenshotDir: null,
    json: false,
    help: false,
  };
  for (const raw of argv.slice(2)) {
    const eq = raw.indexOf('=');
    const key = eq === -1 ? raw : raw.slice(0, eq);
    const value = eq === -1 ? undefined : raw.slice(eq + 1);
    if (key === '--url' && value) args.url = value;
    else if (key === '--cdp' && value) args.cdp = value;
    else if (key === '--profile' && value) {
      args.profiles = value === 'both' ? ['desktop', 'mobile'] : [value];
    } else if (key === '--screenshot-dir' && value) args.screenshotDir = value;
    else if (key === '--json') args.json = true;
    else if (key === '--help' || key === '-h') args.help = true;
    else throw new Error(`Unknown argument: ${raw}`);
  }
  return args;
}

async function currentBundle(url) {
  try {
    const response = await fetch(`${url.replace(/\/$/, '')}/`);
    const html = await response.text();
    return (html.match(/assets\/index-[A-Za-z0-9_-]+\.js/) || [null])[0];
  } catch {
    return null;
  }
}

async function hasErrorBoundary(client) {
  return Boolean(
    await client.evaluate(`(() => {
      const text = document.body?.innerText || '';
      if (/encountered an unexpected data issue/i.test(text)) return true;
      const alerts = [...document.querySelectorAll('[role="alert"]')];
      return alerts.some((el) => /Reload View|Copy Error Report/i.test(el.innerText || ''));
    })()`),
  );
}

async function captureScreenshot(client, dir, filename) {
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  const shot = await client.send('Page.captureScreenshot', { format: 'png' });
  const data = shot.result?.data;
  if (data) {
    writeFileSync(join(dir, filename), Buffer.from(data, 'base64'));
  }
}

async function resetBrowserState(client, url) {
  await client.navigate(url, 1200);
  await client
    .evaluate(
      `(async () => {
        try { localStorage.clear(); sessionStorage.clear(); } catch {}
        try {
          const regs = (await navigator.serviceWorker?.getRegistrations?.()) ?? [];
          await Promise.all(regs.map((r) => r.unregister()));
        } catch {}
        try {
          const keys = (await caches?.keys?.()) ?? [];
          await Promise.all(keys.map((k) => caches.delete(k)));
        } catch {}
        try {
          const dbs = (await indexedDB.databases?.()) ?? [];
          await Promise.all(
            dbs.map(
              (dbInfo) =>
                new Promise((done) => {
                  const req = indexedDB.open(dbInfo.name);
                  req.onerror = req.onblocked = () => done();
                  req.onsuccess = () => {
                    const db = req.result;
                    const stores = [...db.objectStoreNames];
                    if (stores.length === 0) {
                      db.close();
                      done();
                      return;
                    }
                    const tx = db.transaction(stores, 'readwrite');
                    for (const store of stores) tx.objectStore(store).clear();
                    tx.oncomplete = tx.onerror = tx.onabort = () => {
                      db.close();
                      done();
                    };
                  };
                }),
            ),
          );
        } catch {}
        return true;
      })()`,
    )
    .catch(() => null);
  await client.send('Page.reload', { ignoreCache: true });
  await client.waitFor(`Boolean(document.querySelector('main[data-active-tab]'))`, {
    timeout: 20000,
    interval: 250,
    label: 'app shell after reset',
  });
  await sleep(600);
}

async function readHydratedSummary(client) {
  return client.evaluate(`(() => {
    const mainText = (document.querySelector('main')?.innerText || '').replace(/\\s+/g, ' ');
    const headerText = (document.querySelector('header')?.innerText || '').replace(/\\s+/g, ' ');
    let stored = null;
    try {
      const parsed = JSON.parse(localStorage.getItem(${JSON.stringify(STATE_KEY)}) || 'null');
      if (parsed) {
        stored = {
          clubName: parsed.clubName || parsed.hydratedFmSave?.clubName || null,
          players: Array.isArray(parsed.players) ? parsed.players.length : 0,
          matches: Array.isArray(parsed.matches) ? parsed.matches.length : 0,
          staff: Array.isArray(parsed.staff) ? parsed.staff.length : 0,
        };
      }
    } catch {}
    return {
      hydratedMarker: Number(${SEEDED_HYDRATED_EXPR}) || 0,
      hasClubText: ${JSON.stringify(EXPECTED_CLUB)} && (mainText.includes(${JSON.stringify(EXPECTED_CLUB)}) || headerText.includes(${JSON.stringify(EXPECTED_CLUB)})),
      stored,
    };
  })()`);
}

async function waitForDownload(downloadDir, { timeout = 30000 } = {}) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const files = existsSync(downloadDir)
      ? readdirSync(downloadDir).filter((file) => file.endsWith('.json'))
      : [];
    if (files.length > 0) {
      const fullPath = join(downloadDir, files[0]);
      if (statSync(fullPath).size > 512) return fullPath;
    }
    await sleep(300);
  }
  throw new Error(`No backup JSON download appeared in ${downloadDir}`);
}

async function waitForAnalystComposer(client, timeout = 20000) {
  return Boolean(
    await client
      .waitFor(
        `(() => {
          const box = document.querySelector('textarea[aria-label="Message your FM27 Tactical Analyst"]');
          const button = document.querySelector('button[aria-label="Send message"]');
          return Boolean(box && button && !button.disabled);
        })()`,
        { timeout, interval: 200, label: 'Analyst composer ready' },
      )
      .catch(() => false),
  );
}

async function sendAnalystPrompt(client, message, timeout = 20000) {
  const ready = await waitForAnalystComposer(client, timeout);
  if (!ready) return false;
  const typed = Boolean(
    await client
      .evaluate(
        `(() => {
          const box = document.querySelector('textarea[aria-label="Message your FM27 Tactical Analyst"]');
          if (!box) return false;
          const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
          if (!setter) return false;
          setter.call(box, ${JSON.stringify(message)});
          box.dispatchEvent(new Event('input', { bubbles: true }));
          return true;
        })()`,
      )
      .catch(() => false),
  );
  if (!typed) return false;
  await sleep(150);
  return Boolean(
    await client
      .evaluate(
        `(() => {
          const button = document.querySelector('button[aria-label="Send message"]');
          if (!button || button.disabled) return false;
          button.click();
          return true;
        })()`,
      )
      .catch(() => false),
  );
}

async function openTransfersShortlistSubTab(client) {
  const onTransfers = await clickTab(client.evaluate, sleep, 'Transfers');
  if (!onTransfers) return false;
  await sleep(300);
  const switched = Boolean(
    await client.evaluate(`(() => {
      const tabs = [...document.querySelectorAll('main [role="tab"]')].filter(
        (el) => el.getClientRects().length > 0,
      );
      const shortlistTab = tabs.find((el) => /^Shortlist/i.test((el.textContent || '').trim()));
      if (!shortlistTab) return false;
      shortlistTab.click();
      return true;
    })()`),
  );
  if (!switched) return false;
  return Boolean(
    await client
      .waitFor(
        `(document.querySelector('main')?.innerText || '').includes(${JSON.stringify(SEEDED_SHORTLIST_TARGET)})`,
        { timeout: 15000, interval: 250, label: `Shortlist target ${SEEDED_SHORTLIST_TARGET}` },
      )
      .catch(() => false),
  );
}

async function readShortlistTargetPinState(client, targetName) {
  return client.evaluate(`(() => {
    const articles = [...document.querySelectorAll('main article')];
    const card = articles.find((el) => (el.innerText || '').includes(${JSON.stringify(targetName)}));
    let buttonText = '';
    if (card) {
      const btn = [...card.querySelectorAll('button')].find((b) =>
        /★\\s*Pin(?:ned)?/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
      );
      buttonText = (btn?.textContent || '').replace(/\\s+/g, ' ').trim();
    }
    let storedNames = [];
    try {
      const raw = JSON.parse(localStorage.getItem(${JSON.stringify(TRACKED_TARGETS_KEY)}) || '[]');
      if (Array.isArray(raw)) {
        storedNames = raw
          .map((item) => (item && typeof item.name === 'string' ? item.name : ''))
          .filter(Boolean);
      }
    } catch {}
    return {
      foundCard: Boolean(card),
      buttonText,
      isPinnedInUi: /Pinned/i.test(buttonText),
      isPinnedInStorage: storedNames.includes(${JSON.stringify(targetName)}),
      storedCount: storedNames.length,
    };
  })()`);
}

async function checkHeadingHierarchy(client, axeSource, screenLabel, check) {
  const hasAxe = Boolean(await client.evaluate(`Boolean(window.axe)`));
  if (!hasAxe) {
    await client.evaluate(axeSource);
  }
  const raw = await client.evaluate(`(async () => {
    const axeRes = await axe.run(document, {
      runOnly: { type: 'rule', values: ['heading-order'] },
    });
    const axeViolations = axeRes.violations.flatMap((v) =>
      v.nodes.slice(0, 3).map((n) => (n.target || []).join(' ') + ': ' + (n.html || '').slice(0, 80)),
    );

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

    const sizeInversions = [];
    const visibleByLevel = new Map();
    for (const h of headings) {
      if (h.visuallyHidden || !Number.isFinite(h.fontSize) || h.fontSize <= 0) continue;
      if (!visibleByLevel.has(h.level)) visibleByLevel.set(h.level, []);
      visibleByLevel.get(h.level).push(h);
    }
    const levels = [...visibleByLevel.keys()].sort((a, b) => a - b);
    for (let i = 0; i < levels.length; i += 1) {
      for (let j = i + 1; j < levels.length; j += 1) {
        const minHigher = visibleByLevel
          .get(levels[i])
          .reduce((best, item) => (item.fontSize < best.fontSize ? item : best));
        const maxLower = visibleByLevel
          .get(levels[j])
          .reduce((best, item) => (item.fontSize > best.fontSize ? item : best));
        if (maxLower.fontSize > minHigher.fontSize + 0.5) {
          sizeInversions.push(
            minHigher.tag + '(' + minHigher.fontSize.toFixed(1) + 'px "' + minHigher.text + '") < ' +
            maxLower.tag + '(' + maxLower.fontSize.toFixed(1) + 'px "' + maxLower.text + '")',
          );
        }
      }
    }
    for (const h of visibleByLevel.get(2) || []) {
      if (h.fontSize < 13.5) {
        sizeInversions.push('h2(' + h.fontSize.toFixed(1) + 'px "' + h.text + '") < 14px');
      }
    }

    return JSON.stringify({
      count: headings.length,
      axeViolations,
      sizeInversions,
    });
  })()`);
  const parsed = JSON.parse(raw);
  const ok = parsed.axeViolations.length === 0 && parsed.sizeInversions.length === 0;
  const detail = ok
    ? `${parsed.count} headings`
    : [...parsed.axeViolations, ...parsed.sizeInversions].slice(0, 3).join(' | ');
  check(`heading-order & monotonic scale on ${screenLabel}`, ok, detail);
}

async function runProfile(client, profile, args, seedJson, bundleName, axeSource, results) {
  const started = Date.now();
  const consoleBaseline = client.consoleErrors.length;
  const httpBaseline = client.httpErrors.length;
  const downloadDir = mkdtempSync(join(tmpdir(), `fm27-e2e-${profile.name}-`));

  const check = (name, ok, detail = '') => {
    results.push({ profile: profile.name, name, ok, detail });
    const mark = ok ? 'ok  ' : 'FAIL';
    console.log(`  ${mark} ${name}${detail ? ` — ${detail}` : ''}`);
    return ok;
  };

  try {
    await client.send('Browser.setDownloadBehavior', {
      behavior: 'allow',
      downloadPath: downloadDir,
      eventsEnabled: true,
    });
    await client.send('Network.setBypassServiceWorker', { bypass: true });
    await client.send('Network.setCacheDisabled', { cacheDisabled: true });
    await client.send('Emulation.setDeviceMetricsOverride', {
      width: profile.viewport.width,
      height: profile.viewport.height,
      deviceScaleFactor: profile.deviceScaleFactor,
      mobile: profile.mobile,
    });
    await client.send('Emulation.setEmulatedMedia', { features: profile.mediaFeatures });
    await client.send('Emulation.setTouchEmulationEnabled', {
      enabled: profile.touch,
      maxTouchPoints: profile.touch ? 5 : 0,
    });
    if (profile.userAgent) {
      await client.send('Emulation.setUserAgentOverride', { userAgent: profile.userAgent });
    }

    // 1. Onboarding empty state
    await resetBrowserState(client, args.url);
    const onboarding = await client.evaluate(`(() => {
      const text = (document.querySelector('main')?.innerText || '').replace(/\\s+/g, ' ');
      const scripts = [...document.querySelectorAll('script[src]')].map((s) => s.getAttribute('src')).join(' ');
      return {
        hasShell: Boolean(document.querySelector('main[data-active-tab]')),
        alreadyHydrated: Boolean(${SAVE_HYDRATED_MARKER_EXPR}),
        mentionsImport: /Start with your save file|\\.fm|Import|Squad View/i.test(text),
        scripts,
      };
    })()`);
    const onboardingBoundary = await hasErrorBoundary(client);
    check(
      'onboarding empty state renders cleanly without hydrated save',
      Boolean(
        onboarding?.hasShell &&
        !onboarding.alreadyHydrated &&
        onboarding.mentionsImport &&
        !onboardingBoundary,
      ),
      onboardingBoundary ? 'AppErrorBoundary rendered' : '',
    );
    if (bundleName) {
      check(
        'browser loaded current production bundle',
        Boolean(onboarding?.scripts && onboarding.scripts.includes(bundleName)),
        bundleName,
      );
    }

    // 2. Seed deterministic campaign state and hydrate
    await client.evaluate(
      `localStorage.setItem(${JSON.stringify(STATE_KEY)}, ${JSON.stringify(seedJson)}); true;`,
    );
    await client.send('Page.reload', { ignoreCache: true });
    await client.waitFor(SEEDED_HYDRATED_EXPR, {
      timeout: 20000,
      interval: 300,
      label: 'seeded campaign hydration',
    });
    await sleep(600);
    const hydrated = await readHydratedSummary(client);
    const hydratedBoundary = await hasErrorBoundary(client);
    check(
      'seeded campaign hydrates Arsenal with 14 players',
      Boolean(
        hydrated.hydratedMarker > 0 &&
        hydrated.hasClubText &&
        hydrated.stored?.clubName === EXPECTED_CLUB &&
        hydrated.stored?.players === EXPECTED_PLAYERS &&
        !hydratedBoundary,
      ),
      `${hydrated.stored?.clubName || 'none'} · ${hydrated.stored?.players || 0} players`,
    );
    await captureScreenshot(client, args.screenshotDir, `e2e-${profile.name}-hub.png`);

    if (profile.name === 'desktop') {
      await client.evaluate(`(() => {
        const ev = new Event('beforeinstallprompt', { cancelable: true });
        ev.prompt = () => Promise.resolve();
        ev.userChoice = Promise.resolve({ outcome: 'dismissed', platform: 'web' });
        window.dispatchEvent(ev);
        return ev.defaultPrevented;
      })()`);
      await sleep(200);
      const desktopInstallMenu = await client.evaluate(`(() => {
        const trigger = document.querySelector('button[aria-label="More actions"]');
        if (!trigger) return { hasTrigger: false, hasInstallItem: false };
        trigger.click();
        return { hasTrigger: true, hasInstallItem: false };
      })()`);
      let hasInstallMenuItem = false;
      if (desktopInstallMenu?.hasTrigger) {
        await sleep(200);
        hasInstallMenuItem = Boolean(
          await client.evaluate(`(() => {
            const menu = document.getElementById('desktop-header-overflow-menu');
            const items = menu ? [...menu.querySelectorAll('[role="menuitem"]')] : [];
            const found = items.some((el) => /Install App/i.test(el.textContent || ''));
            const trigger = document.querySelector('button[aria-label="More actions"]');
            if (trigger) trigger.click();
            return found;
          })()`),
        );
        await sleep(150);
      }
      check(
        'desktop header overflow menu exposes Install App after beforeinstallprompt',
        hasInstallMenuItem,
        hasInstallMenuItem ? 'Install App menuitem present' : 'Install App menuitem missing',
      );
    }

    // 3. Navigate all six top-level tabs
    const desktopInstallBannerLeaks = [];
    for (const tab of TABS) {
      const opened = await clickTab(client.evaluate, sleep, tab.label);
      if (!opened) {
        check(`tab ${tab.label} opens and renders`, false, 'clickTab returned false');
        continue;
      }
      const tabState = await client.evaluate(`(() => {
        const main = document.querySelector('main[data-active-tab]');
        const text = (main?.innerText || '').replace(/\\s+/g, ' ').trim();
        const installBanner = document.querySelector('[aria-label="Install FM27 Command Hub"]');
        const installBannerVisible = Boolean(
          installBanner &&
            installBanner.getClientRects().length > 0 &&
            window.getComputedStyle(installBanner).display !== 'none',
        );
        return {
          activeTab: main?.getAttribute('data-active-tab') || null,
          textLen: text.length,
          text,
          installBannerVisible,
        };
      })()`);
      if (profile.name === 'desktop' && tabState.installBannerVisible) {
        desktopInstallBannerLeaks.push(tab.label);
      }
      const boundary = await hasErrorBoundary(client);
      const expectedTabKey = TAB_TARGETS[tab.label].tab;
      const ok = Boolean(
        tabState.activeTab === expectedTabKey &&
        tabState.textLen > 120 &&
        tab.expected.test(tabState.text) &&
        !boundary,
      );
      check(
        `tab ${tab.label} opens and renders`,
        ok,
        boundary
          ? 'AppErrorBoundary rendered'
          : `${tabState.activeTab} · ${tabState.textLen} chars`,
      );
      if (ok) {
        await checkHeadingHierarchy(client, axeSource, tab.label, check);
      }
    }

    // 3b. Seeded sub-views heading-order & monotonic scale gate
    for (const urlSubView of [
      { label: 'Hub — Finances', query: '?tab=sync&panel=finances' },
      { label: 'Hub — Journey', query: '?tab=sync&panel=journey' },
      { label: 'Tactics — Match Prep', query: '?tab=tactics&panel=prep' },
      { label: 'Tactics — Set Pieces', query: '?tab=tactics&panel=setpieces' },
    ]) {
      const targetUrl = new URL(urlSubView.query, args.url).toString();
      await client.navigate(targetUrl, 1000);
      await checkHeadingHierarchy(client, axeSource, urlSubView.label, check);
    }

    if (await clickTab(client.evaluate, sleep, 'Squad')) {
      for (const subTab of ['Analytics', 'Compare', 'Training', 'Progress']) {
        const switched = await client.evaluate(`(() => {
          const btn = [...document.querySelectorAll('main [role="tab"]')].find(
            (el) => el.getClientRects().length > 0 && (el.textContent || '').trim() === ${JSON.stringify(subTab)},
          );
          if (!btn) return false;
          btn.click();
          return true;
        })()`);
        if (switched) {
          await sleep(450);
          await checkHeadingHierarchy(client, axeSource, `Squad — ${subTab}`, check);
        }
      }
      // Return to Players sub-tab before step 4 clicks a player row
      await client.evaluate(`(() => {
        const btn = [...document.querySelectorAll('main [role="tab"]')].find(
          (el) => el.getClientRects().length > 0 && (el.textContent || '').trim() === 'Players',
        );
        if (btn) btn.click();
      })()`);
      await sleep(300);
    }

    if (await clickTab(client.evaluate, sleep, 'Staff')) {
      for (const subTab of [
        { label: 'Matrix', re: '^(Training & Dept Matrix|Matrix)$' },
        { label: 'Org Chart', re: '^Org Chart$' },
      ]) {
        const switched = await client.evaluate(`(() => {
          const re = new RegExp(${JSON.stringify(subTab.re)}, 'i');
          const btn = [...document.querySelectorAll('main [role="tab"]')].find(
            (el) => el.getClientRects().length > 0 && re.test((el.textContent || '').trim()),
          );
          if (!btn) return false;
          btn.click();
          return true;
        })()`);
        if (switched) {
          await sleep(450);
          await checkHeadingHierarchy(client, axeSource, `Staff — ${subTab.label}`, check);
        }
      }
    }
    if (profile.name === 'desktop') {
      check(
        'desktop profile hides floating PWA install banner across populated tabs after beforeinstallprompt',
        desktopInstallBannerLeaks.length === 0,
        desktopInstallBannerLeaks.length === 0
          ? 'hidden on all 6 tabs'
          : `visible on: ${desktopInstallBannerLeaks.join(', ')}`,
      );
    }

    // 4. Interactive modal flow: open PlayerDetailModal on Squad and close with Escape
    const onSquad = await clickTab(client.evaluate, sleep, 'Squad');
    let modalOpened = false;
    let modalClosed = false;
    let modalDetail = '';
    if (onSquad) {
      await sleep(400);
      const clickedPlayer = await client.evaluate(`(() => {
        const scope = document.querySelector('main') || document;
        const buttons = [...scope.querySelectorAll('button')].filter((b) => b.getClientRects().length > 0);
        const target = buttons.find((b) => /David Raya|William Saliba|Bukayo Saka/i.test(b.textContent || ''));
        if (target) {
          target.click();
          return target.textContent.trim().slice(0, 40);
        }
        const rows = [...scope.querySelectorAll('tr, [role="button"]')].filter((el) => el.getClientRects().length > 0);
        const row = rows.find((el) => /David Raya|William Saliba|Bukayo Saka/i.test(el.textContent || ''));
        if (row) {
          row.click();
          return (row.textContent || '').trim().slice(0, 40);
        }
        return '';
      })()`);
      if (clickedPlayer) {
        modalOpened = Boolean(
          await client
            .waitFor(
              `(() => {
                const dialog = document.querySelector('[role="dialog"]');
                return Boolean(dialog && /David Raya|William Saliba|Bukayo Saka/i.test(dialog.innerText || ''));
              })()`,
              { timeout: 10000, interval: 200, label: 'PlayerDetailModal dialog' },
            )
            .catch(() => false),
        );
        const modalBoundary = await hasErrorBoundary(client);
        if (modalBoundary) modalOpened = false;
        if (modalOpened) {
          await captureScreenshot(
            client,
            args.screenshotDir,
            `e2e-${profile.name}-player-modal.png`,
          );
          await checkHeadingHierarchy(client, axeSource, 'PlayerDetailModal (Overview)', check);
          for (const modalTab of [
            { label: 'Attributes', re: '^(Attributes|Attrs)$' },
            { label: 'Roles & Pitch', re: '^(Roles & Pitch|Roles)$' },
            { label: 'Engine & Charts', re: '^(Engine & Charts|Charts)$' },
            { label: 'Stats & Contract', re: '^(Stats & Contract|Contract)$' },
          ]) {
            const tabSwitched = await client.evaluate(`(() => {
              const dialog = document.querySelector('[role="dialog"]');
              if (!dialog) return false;
              const re = new RegExp(${JSON.stringify(modalTab.re)}, 'i');
              const btn = [...dialog.querySelectorAll('button[role="tab"], button')].find((b) =>
                re.test((b.innerText || b.textContent || '').trim()),
              );
              if (!btn) return false;
              btn.click();
              return true;
            })()`);
            if (tabSwitched) {
              await sleep(450);
              await checkHeadingHierarchy(
                client,
                axeSource,
                `PlayerDetailModal (${modalTab.label})`,
                check,
              );
            }
          }
          await client.pressEscape();
          await sleep(350);
          modalClosed = Boolean(
            await client.evaluate(`!document.querySelector('[role="dialog"]')`),
          );
          if (!modalClosed) {
            await client.evaluate(`(() => {
              const closeBtn = document.querySelector('[role="dialog"] button[aria-label*="Close"], [role="dialog"] button[aria-label*="close"]');
              if (closeBtn) closeBtn.click();
            })()`);
            await sleep(300);
            modalClosed = Boolean(
              await client.evaluate(`!document.querySelector('[role="dialog"]')`),
            );
          }
        }
        modalDetail = clickedPlayer;
      } else {
        modalDetail = 'no clickable player row found';
      }
    } else {
      modalDetail = 'could not return to Squad tab';
    }
    check(
      'PlayerDetailModal opens and closes cleanly',
      modalOpened && modalClosed,
      `${modalDetail} (opened=${modalOpened}, closed=${modalClosed})`,
    );

    // 5. Backup export, wipe, restore, and reload persistence
    await clickTab(client.evaluate, sleep, 'Hub');
    const exportMode = await client.evaluate(`(() => {
      const direct = [...document.querySelectorAll('button')].find(
        (b) => b.getClientRects().length > 0 && (b.getAttribute('aria-label') || '').includes('Export campaign snapshot'),
      );
      if (direct) {
        direct.click();
        return 'direct';
      }
      const moreActions = document.querySelector('button[aria-label="More actions"]');
      if (moreActions && moreActions.getClientRects().length > 0) {
        moreActions.click();
        return 'opened-desktop-menu';
      }
      const menuBtn = document.querySelector('button[aria-controls="mobile-more-sheet"]');
      if (menuBtn && menuBtn.getClientRects().length > 0) {
        menuBtn.click();
        return 'opened-sheet';
      }
      return '';
    })()`);
    let exported = exportMode === 'direct';
    if (exportMode === 'opened-desktop-menu') {
      await sleep(250);
      exported = Boolean(
        await client.evaluate(`(() => {
          const menu = document.getElementById('desktop-header-overflow-menu');
          if (!menu) return false;
          const btn = [...menu.querySelectorAll('button')].find(
            (b) => (b.getAttribute('aria-label') || '').includes('Export campaign snapshot') || /Backup/i.test(b.textContent || ''),
          );
          if (!btn) return false;
          btn.click();
          return true;
        })()`),
      );
    } else if (exportMode === 'opened-sheet') {
      await sleep(400);
      exported = Boolean(
        await client.evaluate(`(() => {
          const sheet = document.getElementById('mobile-more-sheet');
          if (!sheet) return false;
          const btn = [...sheet.querySelectorAll('button')].find((b) => /Export JSON Backup|Backup/i.test(b.textContent || ''));
          if (!btn) return false;
          btn.click();
          return true;
        })()`),
      );
    }
    let backupPath = null;
    let backupValid = false;
    if (exported) {
      try {
        backupPath = await waitForDownload(downloadDir);
        const parsed = JSON.parse(readFileSync(backupPath, 'utf8'));
        const playerCount = Array.isArray(parsed?.players) ? parsed.players.length : 0;
        backupValid = playerCount === EXPECTED_PLAYERS;
        check(
          'campaign backup exports valid JSON snapshot',
          backupValid,
          `${basename(backupPath)} · ${playerCount} players`,
        );
      } catch (error) {
        check('campaign backup exports valid JSON snapshot', false, error.message);
      }
    } else {
      check('campaign backup exports valid JSON snapshot', false, 'Backup control not found');
    }

    if (backupPath && backupValid) {
      await resetBrowserState(client, args.url);
      const cleared = await client.evaluate(`!Boolean(${SAVE_HYDRATED_MARKER_EXPR})`);
      check('wiping storage returns to empty onboarding state', cleared);

      await client.setFileInput('input[accept=".json"]', backupPath);
      const restored = await client
        .waitFor(
          `Boolean(${SEEDED_HYDRATED_EXPR}) && /Restored campaign snapshot/i.test(document.body.innerText || '')`,
          { timeout: 20000, interval: 300, label: 'backup restore hydration' },
        )
        .catch(() => false);
      await sleep(500);
      const afterRestore = await readHydratedSummary(client);
      const restoreBoundary = await hasErrorBoundary(client);
      check(
        'restoring backup rehydrates campaign state',
        Boolean(
          restored &&
          afterRestore.stored?.players === EXPECTED_PLAYERS &&
          afterRestore.stored?.clubName === EXPECTED_CLUB &&
          !restoreBoundary,
        ),
        `${afterRestore.stored?.clubName || 'none'} · ${afterRestore.stored?.players || 0} players`,
      );

      // Wait briefly for debounced persistence, then reload
      await sleep(800);
      await client.send('Page.reload', { ignoreCache: true });
      await client.waitFor(SEEDED_HYDRATED_EXPR, {
        timeout: 20000,
        interval: 300,
        label: 'post-reload persistence',
      });
      await sleep(500);
      const afterReload = await readHydratedSummary(client);
      const reloadBoundary = await hasErrorBoundary(client);
      check(
        'restored campaign persists across full page reload',
        Boolean(
          afterReload.hydratedMarker > 0 &&
          afterReload.stored?.players === EXPECTED_PLAYERS &&
          afterReload.stored?.clubName === EXPECTED_CLUB &&
          !reloadBoundary,
        ),
        `${afterReload.stored?.clubName || 'none'} · ${afterReload.stored?.players || 0} players`,
      );
    } else {
      check('wiping storage returns to empty onboarding state', false, 'skipped — no backup file');
      check('restoring backup rehydrates campaign state', false, 'skipped — no backup file');
      check(
        'restored campaign persists across full page reload',
        false,
        'skipped — no backup file',
      );
    }

    // 6. State-mutating flows: Analyst chat stubbed reply + Shortlist target tracking
    const analystStubMarker = `SEEDED-STUB-ANALYST-${profile.name.toUpperCase()}`;
    const onHubForChat = await clickTab(client.evaluate, sleep, 'Hub');
    let chatStubOk = false;
    let chatStubDetail = '';
    if (onHubForChat) {
      await withFetchStub(
        client,
        {
          urlPattern: '*tactical-chat*',
          status: 200,
          json: {
            analysisMarkdown: `## ${analystStubMarker}\n\nRotate Bukayo Saka after 65 minutes and protect William Saliba ahead of Nottingham Forest.`,
            sourceCitations: [],
          },
        },
        async (stub) => {
          const sent = await sendAnalystPrompt(
            client,
            `Seeded E2E (${profile.name}): who should we rotate for Nottingham Forest?`,
          );
          if (!sent) {
            chatStubDetail = 'Analyst composer was not ready';
            return;
          }
          const rendered = Boolean(
            await client
              .waitFor(
                `(document.querySelector('main')?.innerText || '').includes(${JSON.stringify(analystStubMarker)})`,
                { timeout: 15000, interval: 250, label: 'stubbed Analyst reply' },
              )
              .catch(() => false),
          );
          const composerSettled = await waitForAnalystComposer(client, 15000);
          const chatBoundary = await hasErrorBoundary(client);
          chatStubOk = Boolean(
            rendered && composerSettled && stub.intercepted.length >= 1 && !chatBoundary,
          );
          chatStubDetail = chatBoundary
            ? 'AppErrorBoundary rendered'
            : `${stub.intercepted.length} intercepted · marker=${rendered}`;
        },
      );
    } else {
      chatStubDetail = 'could not open Hub tab';
    }
    check(
      'Analyst chat submits prompt and renders stubbed 200 JSON reply',
      chatStubOk,
      chatStubDetail,
    );

    let chatPersistedOk = false;
    let chatPersistedDetail = '';
    if (chatStubOk) {
      await sleep(400);
      await client.send('Page.reload', { ignoreCache: true });
      await client.waitFor(SEEDED_HYDRATED_EXPR, {
        timeout: 20000,
        interval: 300,
        label: 'post-chat reload hydration',
      });
      await sleep(400);
      await clickTab(client.evaluate, sleep, 'Hub');
      const persistedInUi = Boolean(
        await client
          .waitFor(
            `(document.querySelector('main')?.innerText || '').includes(${JSON.stringify(analystStubMarker)})`,
            { timeout: 15000, interval: 250, label: 'persisted Analyst transcript after reload' },
          )
          .catch(() => false),
      );
      const persistedInStorage = Boolean(
        await client.evaluate(
          `(localStorage.getItem(${JSON.stringify(CHAT_STORAGE_KEY)}) || '').includes(${JSON.stringify(analystStubMarker)})`,
        ),
      );
      const reloadChatBoundary = await hasErrorBoundary(client);
      chatPersistedOk = Boolean(persistedInUi && persistedInStorage && !reloadChatBoundary);
      chatPersistedDetail = reloadChatBoundary
        ? 'AppErrorBoundary rendered'
        : `ui=${persistedInUi}, storage=${persistedInStorage}`;
    } else {
      chatPersistedDetail = 'skipped — stubbed Analyst reply failed';
    }
    check(
      'Analyst chat transcript persists across full page reload',
      chatPersistedOk,
      chatPersistedDetail,
    );

    const shortlistOpened = await openTransfersShortlistSubTab(client);
    let shortlistPinOk = false;
    let shortlistPinDetail = '';
    if (shortlistOpened) {
      const clickedPin = Boolean(
        await client.evaluate(`(() => {
          const articles = [...document.querySelectorAll('main article')];
          const card = articles.find((el) =>
            (el.innerText || '').includes(${JSON.stringify(SEEDED_SHORTLIST_TARGET)}),
          );
          if (!card) return false;
          const btn = [...card.querySelectorAll('button')].find((b) =>
            /★\\s*Pin(?:ned)?/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
          );
          if (!btn) return false;
          btn.click();
          return true;
        })()`),
      );
      if (clickedPin) {
        await client
          .waitFor(
            `(() => {
              const raw = localStorage.getItem(${JSON.stringify(TRACKED_TARGETS_KEY)}) || '';
              return raw.includes(${JSON.stringify(SEEDED_SHORTLIST_TARGET)});
            })()`,
            { timeout: 10000, interval: 200, label: 'tracked target localStorage persistence' },
          )
          .catch(() => false);
        await sleep(300);
        const pinState = await readShortlistTargetPinState(client, SEEDED_SHORTLIST_TARGET);
        const shortlistBoundary = await hasErrorBoundary(client);
        shortlistPinOk = Boolean(
          pinState?.isPinnedInUi && pinState?.isPinnedInStorage && !shortlistBoundary,
        );
        shortlistPinDetail = shortlistBoundary
          ? 'AppErrorBoundary rendered'
          : `${SEEDED_SHORTLIST_TARGET} · ui="${pinState?.buttonText || 'missing'}" · stored=${pinState?.storedCount ?? 0}`;
      } else {
        shortlistPinDetail = `Pin button not found for ${SEEDED_SHORTLIST_TARGET}`;
      }
    } else {
      shortlistPinDetail = 'could not open Transfers Shortlist sub-tab';
    }
    check(
      'Shortlist target tracking pins Benjamin Sesko and persists to localStorage',
      shortlistPinOk,
      shortlistPinDetail,
    );

    let shortlistReloadOk = false;
    let shortlistReloadDetail = '';
    if (shortlistPinOk) {
      await client.send('Page.reload', { ignoreCache: true });
      await client.waitFor(SEEDED_HYDRATED_EXPR, {
        timeout: 20000,
        interval: 300,
        label: 'post-shortlist reload hydration',
      });
      await sleep(400);
      const reopenedShortlist = await openTransfersShortlistSubTab(client);
      const reloadedPinState = reopenedShortlist
        ? await readShortlistTargetPinState(client, SEEDED_SHORTLIST_TARGET)
        : null;
      const shortlistReloadBoundary = await hasErrorBoundary(client);
      shortlistReloadOk = Boolean(
        reopenedShortlist &&
        reloadedPinState?.isPinnedInUi &&
        reloadedPinState?.isPinnedInStorage &&
        !shortlistReloadBoundary,
      );
      shortlistReloadDetail = shortlistReloadBoundary
        ? 'AppErrorBoundary rendered'
        : `${SEEDED_SHORTLIST_TARGET} · ui="${reloadedPinState?.buttonText || 'missing'}" · stored=${reloadedPinState?.storedCount ?? 0}`;
    } else {
      shortlistReloadDetail = 'skipped — initial Shortlist pin failed';
    }
    check(
      'Shortlist tracked target persists across full page reload',
      shortlistReloadOk,
      shortlistReloadDetail,
    );

    // 7. Error-recovery flows: corrupt backup JSON, Analyst 500 + network failure + recovery,
    //    and corrupt localStorage boot recovery
    const corruptBackupPath = join(downloadDir, 'corrupt-backup.json');
    writeFileSync(corruptBackupPath, '{not valid json', 'utf8');
    await clickTab(client.evaluate, sleep, 'Hub');
    await client.setFileInput('input[accept=".json"]', corruptBackupPath);
    const corruptBackupErrorShown = Boolean(
      await client
        .waitFor(`/not valid JSON/i.test(document.body?.innerText || '')`, {
          timeout: 10000,
          interval: 200,
          label: 'corrupt backup validation message',
        })
        .catch(() => false),
    );
    await sleep(300);
    const afterCorruptBackup = await readHydratedSummary(client);
    const corruptBackupBoundary = await hasErrorBoundary(client);
    check(
      'corrupt backup JSON upload shows validation error without losing Arsenal state',
      Boolean(
        corruptBackupErrorShown &&
        afterCorruptBackup.hydratedMarker > 0 &&
        afterCorruptBackup.stored?.clubName === EXPECTED_CLUB &&
        afterCorruptBackup.stored?.players === EXPECTED_PLAYERS &&
        !corruptBackupBoundary,
      ),
      corruptBackupBoundary
        ? 'AppErrorBoundary rendered'
        : `errorShown=${corruptBackupErrorShown} · ${afterCorruptBackup.stored?.clubName || 'none'} · ${afterCorruptBackup.stored?.players || 0} players`,
    );

    // 7b. Analyst API HTTP 500 -> graceful fallback
    let analyst500Ok = false;
    let analyst500Detail = '';
    await withExpectedErrors(client, { http: /^500\s+.*tactical-chat/ }, async (errScope) => {
      await withFetchStub(
        client,
        {
          urlPattern: '*tactical-chat*',
          status: 500,
          json: { error: 'Injected E2E HTTP 500 failure' },
        },
        async (stub) => {
          const sent = await sendAnalystPrompt(
            client,
            `Seeded E2E HTTP 500 (${profile.name}): summarize match prep risks.`,
          );
          if (!sent) {
            analyst500Detail = 'Analyst composer was not ready';
            return;
          }
          const fallbackShown = Boolean(
            await client
              .waitFor(
                `(() => {
                    const text = (document.querySelector('main')?.innerText || '').replace(/\\s+/g, ' ');
                    return /Answered locally|unavailable right now|could not complete/i.test(text);
                  })()`,
                { timeout: 20000, interval: 250, label: 'Analyst HTTP 500 fallback notice' },
              )
              .catch(() => false),
          );
          const composerReady = await waitForAnalystComposer(client, 15000);
          const boundary = await hasErrorBoundary(client);
          analyst500Ok = Boolean(
            fallbackShown &&
            composerReady &&
            stub.intercepted.length >= 1 &&
            errScope.matchedHttp.length >= 1 &&
            !boundary,
          );
          analyst500Detail = boundary
            ? 'AppErrorBoundary rendered'
            : `fallback=${fallbackShown}, intercepted=${stub.intercepted.length}, scoped500=${errScope.matchedHttp.length}`;
        },
      );
    });
    check(
      'Analyst API HTTP 500 falls back cleanly without AppErrorBoundary',
      analyst500Ok,
      analyst500Detail,
    );

    // 7c. Analyst API failed network request -> graceful fallback
    let analystNetFailOk = false;
    let analystNetFailDetail = '';
    await withExpectedErrors(client, { http: /tactical-chat/ }, async () => {
      await withFetchStub(
        client,
        {
          urlPattern: '*tactical-chat*',
          failReason: 'Failed',
        },
        async (stub) => {
          const sent = await sendAnalystPrompt(
            client,
            `Seeded E2E network failure (${profile.name}): highlight set-piece threats.`,
          );
          if (!sent) {
            analystNetFailDetail = 'Analyst composer was not ready';
            return;
          }
          const fallbackShown = Boolean(
            await client
              .waitFor(
                `(() => {
                  const text = (document.querySelector('main')?.innerText || '').replace(/\\s+/g, ' ');
                  return /Could not reach Live AI Analyst|Answered locally|offline/i.test(text);
                })()`,
                { timeout: 20000, interval: 250, label: 'Analyst network failure fallback notice' },
              )
              .catch(() => false),
          );
          const composerReady = await waitForAnalystComposer(client, 15000);
          const boundary = await hasErrorBoundary(client);
          analystNetFailOk = Boolean(
            fallbackShown && composerReady && stub.intercepted.length >= 1 && !boundary,
          );
          analystNetFailDetail = boundary
            ? 'AppErrorBoundary rendered'
            : `fallback=${fallbackShown}, intercepted=${stub.intercepted.length}`;
        },
      );
    });
    check(
      'Analyst API failed network request falls back cleanly without AppErrorBoundary',
      analystNetFailOk,
      analystNetFailDetail,
    );

    // 7d. Follow-up Analyst prompt recovers after failures
    const recoveryMarker = `SEEDED-RECOVERY-REPLY-${profile.name.toUpperCase()}`;
    let analystRecoveryOk = false;
    let analystRecoveryDetail = '';
    await withFetchStub(
      client,
      {
        urlPattern: '*tactical-chat*',
        status: 200,
        json: {
          analysisMarkdown: `## ${recoveryMarker}\n\nLive Analyst recovered cleanly after injected failures.`,
          sourceCitations: [],
        },
      },
      async (stub) => {
        const sent = await sendAnalystPrompt(
          client,
          `Seeded E2E recovery (${profile.name}): confirm live Analyst answers again.`,
        );
        if (!sent) {
          analystRecoveryDetail = 'Analyst composer was not ready after failures';
          return;
        }
        const recovered = Boolean(
          await client
            .waitFor(
              `(document.querySelector('main')?.innerText || '').includes(${JSON.stringify(recoveryMarker)})`,
              { timeout: 15000, interval: 250, label: 'Analyst follow-up recovery reply' },
            )
            .catch(() => false),
        );
        const composerReady = await waitForAnalystComposer(client, 15000);
        const boundary = await hasErrorBoundary(client);
        analystRecoveryOk = Boolean(
          recovered && composerReady && stub.intercepted.length >= 1 && !boundary,
        );
        analystRecoveryDetail = boundary
          ? 'AppErrorBoundary rendered'
          : `recovered=${recovered}, intercepted=${stub.intercepted.length}`;
      },
    );
    check(
      'Analyst chat accepts and renders follow-up prompt after API failures',
      analystRecoveryOk,
      analystRecoveryDetail,
    );

    // 7e. Corrupt localStorage state boots cleanly to empty onboarding
    await resetBrowserState(client, args.url);
    await client.evaluate(
      `localStorage.setItem(${JSON.stringify(STATE_KEY)}, '{corrupt-seeded-e2e-json'); true;`,
    );
    await client.send('Page.reload', { ignoreCache: true });
    await client.waitFor(`Boolean(document.querySelector('main[data-active-tab]'))`, {
      timeout: 20000,
      interval: 250,
      label: 'app shell after corrupt localStorage reload',
    });
    await sleep(600);
    const corruptBoot = await client.evaluate(`(() => {
      const text = (document.querySelector('main')?.innerText || '').replace(/\\s+/g, ' ');
      return {
        hasShell: Boolean(document.querySelector('main[data-active-tab]')),
        alreadyHydrated: Boolean(${SAVE_HYDRATED_MARKER_EXPR}),
        mentionsImport: /Start with your save file|\\.fm|Import|Squad View/i.test(text),
      };
    })()`);
    const corruptBootBoundary = await hasErrorBoundary(client);
    check(
      'corrupt localStorage state recovers cleanly to empty onboarding',
      Boolean(
        corruptBoot?.hasShell &&
        !corruptBoot.alreadyHydrated &&
        corruptBoot.mentionsImport &&
        !corruptBootBoundary,
      ),
      corruptBootBoundary
        ? 'AppErrorBoundary rendered'
        : `shell=${Boolean(corruptBoot?.hasShell)}, hydrated=${Boolean(corruptBoot?.alreadyHydrated)}`,
    );

    // 8. Zero console/runtime errors and zero HTTP >= 400 errors
    const newConsoleErrors = client.consoleErrors.slice(consoleBaseline);
    const newHttpErrors = client.httpErrors.slice(httpBaseline);
    check(
      'zero uncaught runtime or console errors',
      newConsoleErrors.length === 0,
      newConsoleErrors.slice(0, 3).join(' | '),
    );
    check(
      'zero HTTP >= 400 errors',
      newHttpErrors.length === 0,
      newHttpErrors.slice(0, 3).join(' | '),
    );
  } finally {
    try {
      rmSync(downloadDir, { recursive: true, force: true });
    } catch {
      // Best-effort temp cleanup
    }
  }

  console.log(`  done in ${((Date.now() - started) / 1000).toFixed(1)}s`);
}

async function main() {
  const args = parseArgs(process.argv);
  if (args.help) {
    console.log(
      'Usage: npm run e2e:seeded -- [--url=http://127.0.0.1:12000] [--cdp=http://127.0.0.1:9222] [--profile=desktop|mobile|both] [--screenshot-dir=/tmp/shots] [--json]',
    );
    return;
  }

  const seedJson = buildBuiltinCampaignSeed();
  const axeSource = readFileSync(AXE_PATH, 'utf8');
  const bundleName = await currentBundle(args.url);
  if (!bundleName) {
    throw new Error(`Could not reach app at ${args.url}. Start the production server first.`);
  }

  let stopBrowser = () => {};
  try {
    await fetchJson(`${args.cdp}/json/version`);
  } catch {
    stopBrowser = await startBrowser(args.cdp);
  }

  const results = [];
  const client = await connect(args.cdp);
  try {
    await client.send('Page.enable');
    await client.send('Runtime.enable');
    await client.send('Network.enable');
    await client.send('DOM.enable');

    for (const name of args.profiles) {
      const profile = PROFILES[name];
      if (!profile) throw new Error(`Unknown profile: ${name}`);
      console.log(`\n${profile.name} (${profile.viewport.width}x${profile.viewport.height})`);
      await runProfile(client, profile, args, seedJson, bundleName, axeSource, results);
    }
  } finally {
    client.close();
    stopBrowser();
  }

  const failures = results.filter((entry) => !entry.ok);
  if (args.json) {
    console.log(JSON.stringify({ url: args.url, bundle: bundleName, results }, null, 2));
  }
  console.log('');
  if (failures.length === 0) {
    console.log(
      `PASS: ${results.length} seeded E2E checks clean across ${args.profiles.join(', ')}`,
    );
    process.exit(0);
  }
  console.error(`FAIL: ${failures.length} of ${results.length} seeded E2E checks failed`);
  for (const failure of failures) {
    console.error(`  - [${failure.profile}] ${failure.name}: ${failure.detail}`);
  }
  process.exit(1);
}

main().catch((error) => {
  console.error(error?.message || String(error));
  process.exit(1);
});
