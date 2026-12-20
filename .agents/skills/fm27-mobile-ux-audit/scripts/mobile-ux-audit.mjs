#!/usr/bin/env node
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Repeatable mobile UX audit for FM27 Command Hub (R54 / R57 / R58 / R64).
 * Measures scroll depth, first-action position, bottom-nav clearance,
 * overlay stacking, one-hand reach, tap targets, and horizontal overflow
 * on the shipped production build loaded with a real .fm save.
 *
 * Usage:
 *   npm run build
 *   NODE_ENV=production PORT=12000 npm start
 *   npm run mobile:audit -- --save=.agents_tmp/uploads/auto_save.fm
 */

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import {
  clickTab,
  connect,
  fetchJson,
  FM_FILE_INPUT_SELECTOR,
  SAVE_HYDRATED_MARKER_EXPR,
  sleep,
  startBrowser,
  TAB_TARGETS,
} from '../../../../scripts/lib/browser.mjs';

const TABS = Object.keys(TAB_TARGETS);
const DEFAULT_VIEWPORTS = [
  { name: '390x844', width: 390, height: 844, deviceScaleFactor: 2 },
  { name: '412x915', width: 412, height: 915, deviceScaleFactor: 2 },
  { name: '448x998', width: 448, height: 998, deviceScaleFactor: 2.625 },
];
const MOBILE_UA =
  'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

function parseArgs(argv) {
  const args = {
    url: process.env.MOBILE_AUDIT_URL || 'http://localhost:12000',
    cdp: process.env.CDP_URL || 'http://127.0.0.1:9222',
    save: null,
    viewports: DEFAULT_VIEWPORTS,
    out: '.agents_tmp/mobile-ux-audit',
    compare: null,
    enforce: false,
    json: false,
    timeout: 420000,
    help: false,
  };
  for (const raw of argv.slice(2)) {
    const eq = raw.indexOf('=');
    const key = eq === -1 ? raw : raw.slice(0, eq);
    const value = eq === -1 ? undefined : raw.slice(eq + 1);
    if (key === '--url' && value) args.url = value;
    else if (key === '--cdp' && value) args.cdp = value;
    else if (key === '--save' && value) args.save = value;
    else if (key === '--out' && value) args.out = value;
    else if (key === '--compare' && value) args.compare = value;
    else if (key === '--timeout' && value) args.timeout = Number(value);
    else if (key === '--viewports' && value) {
      args.viewports = value.split(',').map((item) => {
        const [w, h] = item.trim().toLowerCase().split('x').map(Number);
        if (!w || !h) throw new Error(`Invalid viewport: ${item}`);
        return { name: `${w}x${h}`, width: w, height: h, deviceScaleFactor: 2 };
      });
    } else if (key === '--enforce') args.enforce = true;
    else if (key === '--json') args.json = true;
    else if (key === '--help' || key === '-h') args.help = true;
    else throw new Error(`Unknown argument: ${raw}`);
  }
  return args;
}

function resolveChromeBinary() {
  if (process.env.CHROME_BIN) return;
  for (const candidate of ['chromium', 'google-chrome', 'chromium-browser']) {
    try {
      const found = execFileSync('which', [candidate], { encoding: 'utf8' }).trim();
      if (found) {
        process.env.CHROME_BIN = found;
        return;
      }
    } catch {
      // try next candidate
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
    .map((f) => {
      const full = join(dir, f);
      return { full, mtime: statSync(full).mtimeMs };
    })
    .sort((a, b) => b.mtime - a.mtime);
  return files[0]?.full ?? null;
}

function median(values) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? Number(((sorted[mid - 1] + sorted[mid]) / 2).toFixed(2))
    : Number(sorted[mid].toFixed(2));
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

async function clearBrowserState(client, origin) {
  await client.send('Network.enable');
  await client.send('Network.setCacheDisabled', { cacheDisabled: true });
  await client.navigate('about:blank', 500).catch(() => null);
  await client.send('Storage.clearDataForOrigin', {
    origin,
    storageTypes: 'all',
  });
}

async function setMobileViewport(client, vp) {
  await client.send('Emulation.setDeviceMetricsOverride', {
    width: vp.width,
    height: vp.height,
    deviceScaleFactor: vp.deviceScaleFactor,
    mobile: true,
  });
  await client.send('Emulation.setTouchEmulationEnabled', {
    enabled: true,
    maxTouchPoints: 5,
  });
  await client.send('Network.setUserAgentOverride', {
    userAgent: MOBILE_UA,
  });
}

async function importRealSave(client, savePath, timeoutMs) {
  const hasInput = await client.waitFor(
    `Boolean(document.querySelector(${JSON.stringify(FM_FILE_INPUT_SELECTOR)}))`,
    {
      timeout: 15000,
      label: '.fm file input',
    },
  );
  if (!hasInput) throw new Error('Could not find .fm file input on first-run screen');

  await client.setFileInput(FM_FILE_INPUT_SELECTOR, savePath);

  // Wait until the decoded save is hydrated into the UI (desktop, MobileClubHome, or AI Analyst).
  await client.waitFor(SAVE_HYDRATED_MARKER_EXPR, {
    timeout: timeoutMs,
    interval: 1500,
    label: 'real save hydration',
  });

  // Wait for the debounced auto-save to land so reloading at the second viewport keeps the save.
  for (let attempt = 0; attempt < 25; attempt += 1) {
    const stored = await client.evaluate(
      `Boolean(localStorage.getItem('fm27_command_hub_state_v1'))`,
    );
    if (stored) break;
    await sleep(200);
  }
  await sleep(800);
}

const MEASURE_TAB_EXPRESSION = `(() => {
  const vh = window.innerHeight;
  const vw = window.innerWidth;
  const docEl = document.documentElement;
  const scrollHeight = Math.max(docEl.scrollHeight, document.body?.scrollHeight || 0);
  const scrollWidth = Math.max(docEl.scrollWidth, document.body?.scrollWidth || 0);
  const overflowPx = Math.max(0, Math.round(scrollWidth - vw));
  const screens = Number((scrollHeight / vh).toFixed(2));

  const isVisible = (el) => {
    const style = getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return false;
    if (el.closest('[aria-hidden="true"]')) return false;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    if (style.clip === 'rect(0px, 0px, 0px, 0px)' || style.clip === 'rect(0, 0, 0, 0)') return false;
    if (rect.width <= 1 && rect.height <= 1 && style.position === 'absolute') return false;
    return true;
  };

  const main = document.querySelector('main') || document.body;
  const interactiveSelector = 'button, a[href], input:not([type="hidden"]), select, textarea, [role="button"]';
  const allInteractive = [...document.querySelectorAll(interactiveSelector)].filter(isVisible);
  const mainInteractive = [...main.querySelectorAll(interactiveSelector)].filter(isVisible);

  // 1. First primary action in main
  const firstActionEl = mainInteractive.find((el) => {
    const rect = el.getBoundingClientRect();
    return rect.height >= 28 && rect.width >= 40;
  }) || mainInteractive[0] || null;

  let firstAction = null;
  if (firstActionEl) {
    const r = firstActionEl.getBoundingClientRect();
    const absTop = Math.round(r.top + window.scrollY);
    const absBottom = Math.round(r.bottom + window.scrollY);
    firstAction = {
      label: (firstActionEl.getAttribute('aria-label') || firstActionEl.textContent || firstActionEl.tagName).trim().slice(0, 60),
      top: absTop,
      bottom: absBottom,
      withinFirstScreen: absBottom <= vh,
    };
  }

  // 2. Tap targets (<36px hard floor, <44px mobile preferred)
  const under36 = [];
  const under44 = [];
  for (const el of allInteractive) {
    const r = el.getBoundingClientRect();
    const h = Math.round(r.height);
    const w = Math.round(r.width);
    const label = (el.getAttribute('aria-label') || el.textContent || el.tagName).trim().replace(/\\s+/g, ' ').slice(0, 50);
    if (h < 36) under36.push({ label, width: w, height: h });
    else if (h < 44 || w < 44) under44.push({ label, width: w, height: h });
  }

  // 3. One-hand reach (lower 60% thumb zone: centreY >= vh * 0.40) for viewport-visible main controls
  const inViewportMain = mainInteractive.filter((el) => {
    const r = el.getBoundingClientRect();
    return r.bottom > 0 && r.top < vh;
  });
  let inThumbZone = 0;
  const topOnlyControls = [];
  for (const el of inViewportMain) {
    const r = el.getBoundingClientRect();
    const centerY = r.top + r.height / 2;
    if (centerY >= vh * 0.4) inThumbZone += 1;
    else if (r.top < vh * 0.18) {
      topOnlyControls.push((el.getAttribute('aria-label') || el.textContent || el.tagName).trim().slice(0, 40));
    }
  }
  const thumbZonePct = inViewportMain.length
    ? Math.round((inThumbZone / inViewportMain.length) * 100)
    : 100;

  // 4. Bottom-nav clearance
  const nav = document.querySelector('nav[aria-label="Mobile navigation"]');
  const navRect = nav && isVisible(nav) ? nav.getBoundingClientRect() : null;
  const bottomNavOverlaps = [];
  if (navRect) {
    for (const el of allInteractive) {
      if (nav.contains(el)) continue;
      const r = el.getBoundingClientRect();
      const overlaps =
        r.bottom > navRect.top + 2 &&
        r.top < navRect.bottom &&
        r.right > navRect.left &&
        r.left < navRect.right;
      if (overlaps) {
        bottomNavOverlaps.push({
          label: (el.getAttribute('aria-label') || el.textContent || el.tagName).trim().slice(0, 50),
          top: Math.round(r.top),
          bottom: Math.round(r.bottom),
          navTop: Math.round(navRect.top),
        });
      }
    }
  }

  return {
    scrollHeight,
    innerHeight: vh,
    screens,
    overflowPx,
    firstAction,
    tapTargets: {
      total: allInteractive.length,
      under36Count: under36.length,
      under44Count: under44.length,
      under36Sample: under36.slice(0, 8),
    },
    oneHandReach: {
      visibleMainControls: inViewportMain.length,
      thumbZonePct,
      topEdgeControls: topOnlyControls.slice(0, 6),
    },
    bottomNavClearance: {
      navPresent: Boolean(navRect),
      overlapCount: bottomNavOverlaps.length,
      overlaps: bottomNavOverlaps.slice(0, 6),
    },
  };
})()`;

const MEASURE_OVERLAY_EXPRESSION = `(() => {
  const vh = window.innerHeight;
  const vw = window.innerWidth;
  const dialog =
    document.querySelector('[role="dialog"]') ||
    document.getElementById('mobile-more-sheet');
  if (!dialog) return { opened: false };

  const nav =
    document.querySelector('nav[aria-label="Mobile sections"]') ||
    document.querySelector('nav[aria-label="Mobile navigation"]');
  const parseZ = (el) => {
    let cur = el;
    while (cur && cur !== document.documentElement) {
      const z = Number.parseInt(getComputedStyle(cur).zIndex, 10);
      if (!Number.isNaN(z)) return z;
      cur = cur.parentElement;
    }
    return 0;
  };
  const dialogZ = parseZ(dialog);
  const navZ = nav ? parseZ(nav) : 0;

  // Check for clipping ancestors above the overlay
  const clippingAncestors = [];
  let parent = dialog.parentElement;
  while (parent && parent !== document.body && parent !== document.documentElement) {
    const s = getComputedStyle(parent);
    if (
      s.overflow === 'hidden' ||
      s.overflowY === 'hidden' ||
      s.transform !== 'none' ||
      (s.backdropFilter && s.backdropFilter !== 'none')
    ) {
      clippingAncestors.push(parent.tagName.toLowerCase());
    }
    parent = parent.parentElement;
  }

  const interactive = [...dialog.querySelectorAll('button, a[href], input, select, [role="button"]')].filter((el) => {
    const style = getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return false;
    if (el.closest('[aria-hidden="true"]')) return false;
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return false;
    if (style.clip === 'rect(0px, 0px, 0px, 0px)' || style.clip === 'rect(0, 0, 0, 0)') return false;
    if (r.width <= 1 && r.height <= 1 && style.position === 'absolute') return false;
    return true;
  });
  let inThumbZone = 0;
  let under36 = 0;
  for (const el of interactive) {
    const r = el.getBoundingClientRect();
    if (r.top + r.height / 2 >= vh * 0.4) inThumbZone += 1;
    if (r.height < 36) under36 += 1;
  }

  const overflowPx = Math.max(0, Math.round(document.documentElement.scrollWidth - vw));
  return {
    opened: true,
    dialogZ,
    navZ,
    aboveBottomNav: dialogZ >= navZ,
    clippingAncestors,
    overflowPx,
    interactiveCount: interactive.length,
    under36Count: under36,
    thumbZonePct: interactive.length ? Math.round((inThumbZone / interactive.length) * 100) : 100,
  };
})()`;

async function measureOverlays(client) {
  const overlays = [];

  // 1. Mobile Menu / More sheet
  const moreOpened = await client.evaluate(`(() => {
    const btn = document.querySelector('button[aria-controls="mobile-more-sheet"]');
    if (!btn) return false;
    btn.click();
    return true;
  })()`);
  if (moreOpened) {
    await sleep(500);
    const result = await client.evaluate(MEASURE_OVERLAY_EXPRESSION);
    overlays.push({ name: 'More sheet', ...result });
    await client.pressEscape();
    await sleep(400);
  }

  // 2. Share & Export dialog (via More sheet on mobile or direct button on desktop)
  const shareTrigger = await client.evaluate(`(() => {
    const direct = [...document.querySelectorAll('button')].find(
      (b) => b.getClientRects().length > 0 && /share|export/i.test(b.textContent || b.getAttribute('aria-label') || ''),
    );
    if (direct) {
      direct.click();
      return 'direct';
    }
    const menuBtn = document.querySelector('button[aria-controls="mobile-more-sheet"]');
    if (menuBtn && menuBtn.getClientRects().length > 0) {
      menuBtn.click();
      return 'opened-sheet';
    }
    return '';
  })()`);
  let shareOpened = shareTrigger === 'direct';
  if (shareTrigger === 'opened-sheet') {
    await sleep(450);
    shareOpened = Boolean(
      await client.evaluate(`(() => {
        const sheet = document.getElementById('mobile-more-sheet');
        if (!sheet) return false;
        const btn = [...sheet.querySelectorAll('button')].find((b) => /Share/i.test(b.textContent || ''));
        if (!btn) return false;
        btn.click();
        return true;
      })()`),
    );
  }
  if (shareOpened) {
    await sleep(600);
    const result = await client.evaluate(MEASURE_OVERLAY_EXPRESSION);
    overlays.push({ name: 'Share & Export', ...result });
    await client.pressEscape();
    await sleep(400);
  }

  // 3. Player Detail modal from Squad tab
  await clickTab(client.evaluate, sleep, 'Squad');
  await sleep(450);
  const playerOpened = await client.evaluate(`(() => {
    const main = document.querySelector('main');
    if (!main) return false;
    const rowBtn =
      [...main.querySelectorAll('table tbody tr button, [data-player-id] button, [role="row"] button')].find(
        (b) => b.getClientRects().length > 0,
      ) ||
      [...main.querySelectorAll('button')].find(
        (b) =>
          b.getClientRects().length > 0 &&
          /★/.test(b.textContent || '') &&
          !/show all|show more|filter|sort|compare|export/i.test(b.textContent || ''),
      );
    if (!rowBtn) return false;
    rowBtn.click();
    return true;
  })()`);
  if (playerOpened) {
    await sleep(600);
    const result = await client.evaluate(MEASURE_OVERLAY_EXPRESSION);
    overlays.push({ name: 'Player Detail', ...result });
    await client.pressEscape();
    await sleep(400);
  }

  return overlays;
}

function summarizeViewport(vp, tabs, overlays) {
  const screens = tabs.map((t) => t.screens);
  const tabsWithFirstActionInScreen = tabs.filter((t) => t.firstAction?.withinFirstScreen).length;
  const totalUnder36 =
    tabs.reduce((sum, t) => sum + t.tapTargets.under36Count, 0) +
    overlays.reduce((sum, o) => sum + (o.under36Count || 0), 0);
  const totalUnder44 = tabs.reduce((sum, t) => sum + t.tapTargets.under44Count, 0);
  const totalOverflowTabs =
    tabs.filter((t) => t.overflowPx > 0).length +
    overlays.filter((o) => (o.overflowPx || 0) > 0).length;
  const totalBottomNavOverlaps = tabs.reduce(
    (sum, t) => sum + t.bottomNavClearance.overlapCount,
    0,
  );
  const totalOverlayStackingIssues = overlays.filter(
    (o) => o.opened && (!o.aboveBottomNav || (o.clippingAncestors?.length || 0) > 0),
  ).length;
  const avgThumbZonePct = tabs.length
    ? Math.round(tabs.reduce((sum, t) => sum + t.oneHandReach.thumbZonePct, 0) / tabs.length)
    : 100;

  return {
    name: vp.name,
    width: vp.width,
    height: vp.height,
    summary: {
      medianScreens: median(screens),
      tabsWithFirstActionInScreen,
      totalTabs: tabs.length,
      totalUnder36,
      totalUnder44,
      totalOverflowTabs,
      totalBottomNavOverlaps,
      totalOverlayStackingIssues,
      avgThumbZonePct,
    },
    tabs,
    overlays,
  };
}

function compareReports(baseline, current) {
  const deltas = [];
  for (const curVp of current.viewports) {
    const baseVp = baseline.viewports?.find((v) => v.name === curVp.name);
    if (!baseVp) continue;
    const b = baseVp.summary;
    const c = curVp.summary;
    const pctChange = b.medianScreens
      ? Number((((c.medianScreens - b.medianScreens) / b.medianScreens) * 100).toFixed(1))
      : 0;
    deltas.push({
      viewport: curVp.name,
      medianScreensBefore: b.medianScreens,
      medianScreensAfter: c.medianScreens,
      medianScreensDeltaPct: pctChange,
      firstActionInScreenDelta: c.tabsWithFirstActionInScreen - b.tabsWithFirstActionInScreen,
      under36Delta: c.totalUnder36 - b.totalUnder36,
      overflowTabsDelta: c.totalOverflowTabs - b.totalOverflowTabs,
      bottomNavOverlapsDelta: c.totalBottomNavOverlaps - b.totalBottomNavOverlaps,
      thumbZonePctDelta: c.avgThumbZonePct - b.avgThumbZonePct,
    });
  }
  return deltas;
}

function renderMarkdown(report) {
  const lines = [
    `# FM27 Mobile UX Audit`,
    ``,
    `- Generated: ${report.generatedAt}`,
    `- URL: ${report.url}`,
    `- Save: ${report.save ? `${report.save.name} (${report.save.sizeMB} MB)` : 'none'}`,
    ``,
  ];
  for (const vp of report.viewports) {
    const s = vp.summary;
    lines.push(`## Viewport ${vp.name}`);
    lines.push(
      `Median scroll depth: **${s.medianScreens} screens** | First action in 1 screen: **${s.tabsWithFirstActionInScreen}/${s.totalTabs}** | Targets <36px: **${s.totalUnder36}** | Overflow tabs: **${s.totalOverflowTabs}** | Bottom-nav overlaps: **${s.totalBottomNavOverlaps}** | Overlay stacking issues: **${s.totalOverlayStackingIssues}** | Avg thumb-zone reach: **${s.avgThumbZonePct}%**`,
    );
    lines.push(``);
    lines.push(
      `| Tab | Screens | First action in 1 screen | <36px | <44px | Overflow (px) | Nav overlaps | Thumb zone |`,
    );
    lines.push(`| --- | ---: | --- | ---: | ---: | ---: | ---: | ---: |`);
    for (const t of vp.tabs) {
      lines.push(
        `| ${t.tab} | ${t.screens} | ${t.firstAction ? (t.firstAction.withinFirstScreen ? 'Yes' : `No (${t.firstAction.top}px)`) : 'None'} | ${t.tapTargets.under36Count} | ${t.tapTargets.under44Count} | ${t.overflowPx} | ${t.bottomNavClearance.overlapCount} | ${t.oneHandReach.thumbZonePct}% |`,
      );
    }
    if (vp.overlays.length) {
      lines.push(``);
      lines.push(
        `| Overlay | Opened | Above bottom nav | Clipping ancestors | <36px | Overflow (px) | Thumb zone |`,
      );
      lines.push(`| --- | --- | --- | --- | ---: | ---: | ---: |`);
      for (const o of vp.overlays) {
        lines.push(
          `| ${o.name} | ${o.opened ? 'Yes' : 'No'} | ${o.opened ? (o.aboveBottomNav ? 'Yes' : 'No') : '-'} | ${o.opened ? (o.clippingAncestors.length ? o.clippingAncestors.join(', ') : 'None') : '-'} | ${o.under36Count ?? '-'} | ${o.overflowPx ?? '-'} | ${o.thumbZonePct !== undefined ? `${o.thumbZonePct}%` : '-'} |`,
        );
      }
    }
    lines.push(``);
  }
  if (report.comparison?.length) {
    lines.push(`## Before vs After Comparison`);
    lines.push(
      `| Viewport | Median screens | Delta | First-action delta | <36px delta | Overflow delta | Nav overlap delta |`,
    );
    lines.push(`| --- | --- | ---: | ---: | ---: | ---: | ---: |`);
    for (const d of report.comparison) {
      lines.push(
        `| ${d.viewport} | ${d.medianScreensBefore} -> ${d.medianScreensAfter} | ${d.medianScreensDeltaPct}% | ${d.firstActionInScreenDelta} | ${d.under36Delta} | ${d.overflowTabsDelta} | ${d.bottomNavOverlapsDelta} |`,
      );
    }
    lines.push(``);
  }
  return lines.join('\n');
}

async function main() {
  const args = parseArgs(process.argv);
  if (args.help) {
    console.log(
      'Usage: node mobile-ux-audit.mjs [--url=http://localhost:12000] [--save=path.fm] [--viewports=390x844,412x915] [--out=.agents_tmp/mobile-ux-audit] [--compare=before.json] [--json]',
    );
    return;
  }

  const savePath = findNewestSave(args.save);
  if (!savePath) {
    throw new Error(
      'No .fm save found. Pass --save=<path> or place a real save in .agents_tmp/uploads/.',
    );
  }
  const saveStat = statSync(savePath);
  const stopBrowser = await ensureBrowser(args.cdp);
  let client;

  try {
    client = await connect(args.cdp);
    const origin = new URL(args.url).origin;
    await clearBrowserState(client, origin);

    const viewportResults = [];
    for (let i = 0; i < args.viewports.length; i += 1) {
      const vp = args.viewports[i];
      await setMobileViewport(client, vp);
      if (i === 0) {
        await client.navigate(args.url, 2000);
        await importRealSave(client, savePath, args.timeout);
      } else {
        await client.navigate(args.url, 1800);
        await client
          .waitFor(SAVE_HYDRATED_MARKER_EXPR, {
            timeout: 15000,
            interval: 200,
            label: 'reloaded save hydration',
          })
          .catch(() => null);
      }

      const tabs = [];
      for (const tabLabel of TABS) {
        const switched = await clickTab(client.evaluate, sleep, tabLabel);
        await client.evaluate('window.scrollTo(0, 0)');
        await sleep(300);
        const metrics = await client.evaluate(MEASURE_TAB_EXPRESSION);
        tabs.push({ tab: tabLabel, switched, ...metrics });
      }

      const overlays = await measureOverlays(client);
      viewportResults.push(summarizeViewport(vp, tabs, overlays));
    }

    const report = {
      generatedAt: new Date().toISOString(),
      url: args.url,
      save: {
        name: basename(savePath),
        sizeMB: Number((saveStat.size / (1024 * 1024)).toFixed(1)),
      },
      consoleErrors: client.consoleErrors,
      httpErrors: client.httpErrors,
      viewports: viewportResults,
    };

    if (args.compare) {
      const baseline = JSON.parse(readFileSync(resolve(args.compare), 'utf8'));
      report.comparison = compareReports(baseline, report);
    }

    const outDir = resolve(args.out);
    mkdirSync(outDir, { recursive: true });
    writeFileSync(join(outDir, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
    const markdown = renderMarkdown(report);
    writeFileSync(join(outDir, 'report.md'), `${markdown}\n`);

    if (args.json) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log(markdown);
      console.log(
        `Saved report to ${join(outDir, 'report.json')} and ${join(outDir, 'report.md')}`,
      );
    }

    if (args.enforce) {
      const failures = [];
      for (const vp of report.viewports) {
        const s = vp.summary;
        const maxMedian = vp.width <= 390 ? 5.0 : 4.5;
        if (s.medianScreens > maxMedian) {
          failures.push(
            `${vp.name}: median scroll depth ${s.medianScreens} exceeds gate ceiling ${maxMedian} screens`,
          );
        }
        if (s.tabsWithFirstActionInScreen < s.totalTabs) {
          failures.push(
            `${vp.name}: only ${s.tabsWithFirstActionInScreen}/${s.totalTabs} tabs have first action in 1 screen`,
          );
        }
        if (s.totalOverflowTabs > 0) {
          failures.push(
            `${vp.name}: ${s.totalOverflowTabs} tab(s)/overlay(s) have horizontal overflow`,
          );
        }
        if (s.totalOverlayStackingIssues > 0) {
          failures.push(`${vp.name}: ${s.totalOverlayStackingIssues} overlay stacking issue(s)`);
        }
      }
      if (failures.length > 0) {
        console.error('FAIL: mobile UX regression gate breached:');
        for (const f of failures) console.error(`  - ${f}`);
        process.exitCode = 1;
      } else {
        console.log('PASS: mobile UX regression gate clean across all viewports');
      }
    }
  } finally {
    client?.close();
    stopBrowser?.();
  }
}

main().catch((err) => {
  console.error(err?.stack || String(err));
  process.exit(1);
});
