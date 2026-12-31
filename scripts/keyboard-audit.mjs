#!/usr/bin/env node
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Keyboard sweep for the FM27 Command Hub (roadmap R25). The accessibility gate
 * checks the first twelve tab stops and two sheets; this one walks every section,
 * every view inside a section, and every overlay, so a control that only responds
 * to a pointer cannot hide in a screen the other gate never opens.
 *
 *   npm run build
 *   NODE_ENV=production PORT=12000 npm start
 *   npm run keyboard:audit
 *   npm run keyboard:audit -- --save=/path/to/save.fm
 *   npm run keyboard:audit -- --profile=desktop --json
 *
 * It drives Chromium over the DevTools protocol, the same way `a11y:audit` does.
 * A clean run means keyboard users can reach and see every control, open a player
 * from the squad table, and open and close every sheet. It is not a screen-reader
 * test; the manual checklist in docs/accessibility.md still applies.
 */

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  applyProfileEmulation,
  clickTab,
  connect,
  FM_FILE_INPUT_SELECTOR,
  reloadAndWait,
  SAVE_HYDRATED_MARKER_EXPR,
  sleep,
  startBrowser,
  TAB_TARGETS,
} from './lib/browser.mjs';
import { AUDIT_NESTED_TABLISTS } from './lib/browser-audit-manifest.mjs';
import { buildBuiltinCampaignSeed } from './lib/campaign-seed.mjs';

const TABS = Object.keys(TAB_TARGETS);

const VIEWPORTS = {
  desktop: {
    name: 'desktop',
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1,
    mobile: false,
    touch: false,
    userAgent: null,
  },
  mobile: {
    name: 'mobile',
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    mobile: true,
    touch: true,
    userAgent:
      'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  },
};

function parseArgs(argv) {
  const args = {
    url: process.env.KEYBOARD_URL || 'http://localhost:12000',
    cdp: process.env.CDP_URL || 'http://127.0.0.1:9222',
    save: null,
    seed: null,
    profiles: ['desktop', 'mobile'],
    out: '.playwright-mcp/r25-keyboard',
    json: false,
    maxStops: 80,
    views: 6,
    timeout: 300000,
  };
  for (const raw of argv.slice(2)) {
    const [key, value] = raw.split('=');
    if (key === '--url') args.url = value;
    else if (key === '--cdp') args.cdp = value;
    else if (key === '--save') args.save = value;
    else if (key === '--seed') args.seed = value || 'builtin';
    else if (key === '--profile')
      args.profiles = value === 'both' ? ['desktop', 'mobile'] : [value];
    else if (key === '--out') args.out = value;
    else if (key === '--max-stops') args.maxStops = Number(value);
    else if (key === '--views') args.views = Number(value);
    else if (key === '--timeout') args.timeout = Number(value);
    else if (key === '--json') args.json = true;
    else if (key === '--help') args.help = true;
    else throw new Error(`Unknown argument ${raw}`);
  }
  return args;
}

/** Chromium only runs a button's default activation when the key carries its code. */
async function pressActivationKey(client, key) {
  const spec =
    key === 'Enter'
      ? {
          key: 'Enter',
          code: 'Enter',
          windowsVirtualKeyCode: 13,
          nativeVirtualKeyCode: 13,
          text: '\r',
        }
      : { key: ' ', code: 'Space', windowsVirtualKeyCode: 32, nativeVirtualKeyCode: 32, text: ' ' };
  await client.send('Input.dispatchKeyEvent', { type: 'keyDown', ...spec });
  await client.send('Input.dispatchKeyEvent', { type: 'keyUp', ...spec });
}

async function pressNavKey(client, key) {
  const codes = {
    ArrowDown: { code: 'ArrowDown', windowsVirtualKeyCode: 40, nativeVirtualKeyCode: 40 },
    ArrowUp: { code: 'ArrowUp', windowsVirtualKeyCode: 38, nativeVirtualKeyCode: 38 },
    Home: { code: 'Home', windowsVirtualKeyCode: 36, nativeVirtualKeyCode: 36 },
    End: { code: 'End', windowsVirtualKeyCode: 35, nativeVirtualKeyCode: 35 },
  };
  const spec = { key, ...(codes[key] || {}) };
  await client.send('Input.dispatchKeyEvent', { type: 'keyDown', ...spec });
  await client.send('Input.dispatchKeyEvent', { type: 'keyUp', ...spec });
}

async function pressTabNavKey(client, key) {
  const specs = {
    ArrowRight: {
      key: 'ArrowRight',
      code: 'ArrowRight',
      windowsVirtualKeyCode: 39,
      nativeVirtualKeyCode: 39,
    },
    ArrowLeft: {
      key: 'ArrowLeft',
      code: 'ArrowLeft',
      windowsVirtualKeyCode: 37,
      nativeVirtualKeyCode: 37,
    },
    Home: {
      key: 'Home',
      code: 'Home',
      windowsVirtualKeyCode: 36,
      nativeVirtualKeyCode: 36,
    },
    End: {
      key: 'End',
      code: 'End',
      windowsVirtualKeyCode: 35,
      nativeVirtualKeyCode: 35,
    },
  };
  const spec = specs[key];
  if (!spec) throw new Error(`Unsupported navigation key: ${key}`);
  await client.send('Input.dispatchKeyEvent', { type: 'keyDown', ...spec });
  await client.send('Input.dispatchKeyEvent', { type: 'keyUp', ...spec });
}

const TABLIST_STRUCTURE_PROBE = `(() => {
  const lists = [...document.querySelectorAll('[role="tablist"]')].filter(
    (el) => el.getClientRects().length > 0,
  );
  return lists.map((list, listIndex) => {
    const label = (list.getAttribute('aria-label') || '(unnamed)').trim();
    const tabs = [...list.querySelectorAll('[role="tab"]')].filter(
      (tab) => tab.getClientRects().length > 0,
    );
    const activeIndex = tabs.findIndex((tab) => tab.getAttribute('aria-selected') === 'true');
    const activeTab = activeIndex >= 0 ? tabs[activeIndex] : null;
    const rovingOk =
      tabs.length > 0 &&
      activeIndex >= 0 &&
      tabs.every((tab, idx) => tab.tabIndex === (idx === activeIndex ? 0 : -1));
    const allHaveControls = tabs.every((tab) => Boolean(tab.getAttribute('aria-controls')));
    const panelId = activeTab?.getAttribute('aria-controls') || '';
    const panel = panelId ? document.getElementById(panelId) : null;
    const panelOk = Boolean(
      allHaveControls &&
        activeTab &&
        panel &&
        panel.getAttribute('role') === 'tabpanel' &&
        panel.getAttribute('aria-labelledby') === activeTab.id,
    );
    return {
      listIndex,
      label,
      onNav: list.tagName === 'NAV',
      tabCount: tabs.length,
      activeIndex,
      activeId: activeTab?.id || '',
      rovingOk,
      panelOk,
      panelDetail: !allHaveControls
        ? 'missing aria-controls'
        : !panel
          ? 'panel #' + panelId + ' not found'
          : panel.getAttribute('role') !== 'tabpanel'
            ? 'panel missing role="tabpanel"'
            : panel.getAttribute('aria-labelledby') !== activeTab?.id
              ? 'aria-labelledby mismatch'
              : '',
    };
  });
})()`;

async function checkVisibleTablists(client, scopeLabel, check) {
  const lists = await client.evaluate(TABLIST_STRUCTURE_PROBE);
  if (!Array.isArray(lists) || lists.length === 0) return;

  for (const list of lists) {
    check(
      `${scopeLabel} tablist "${list.label}": not placed on <nav>`,
      !list.onNav,
      list.onNav ? 'role="tablist" overrides <nav> landmark' : '',
    );
    check(
      `${scopeLabel} tablist "${list.label}": roving tabIndex on active tab only`,
      list.rovingOk,
      list.rovingOk ? `${list.tabCount} tabs` : 'inactive tab is tabbable or active tab is -1',
    );
    check(
      `${scopeLabel} tablist "${list.label}": aria-controls links to role="tabpanel"`,
      list.panelOk,
      list.panelDetail,
    );

    if (list.tabCount < 2 || list.activeIndex < 0) continue;

    const focused = await client.evaluate(`(() => {
      const lists = [...document.querySelectorAll('[role="tablist"]')].filter((el) => el.getClientRects().length > 0);
      const target = lists[${list.listIndex}];
      if (!target) return false;
      const tabs = [...target.querySelectorAll('[role="tab"]')].filter((tab) => tab.getClientRects().length > 0);
      const active = tabs[${list.activeIndex}];
      if (!active) return false;
      active.focus();
      return document.activeElement === active;
    })()`);
    if (!focused) continue;

    await pressTabNavKey(client, 'ArrowRight');
    await sleep(120);
    const afterRight = await client.evaluate(`(() => {
      const lists = [...document.querySelectorAll('[role="tablist"]')].filter((el) => el.getClientRects().length > 0);
      const target = lists[${list.listIndex}];
      if (!target) return null;
      const tabs = [...target.querySelectorAll('[role="tab"]')].filter((tab) => tab.getClientRects().length > 0);
      const expectedIdx = (${list.activeIndex} + 1) % tabs.length;
      const expected = tabs[expectedIdx];
      return {
        movedFocus: document.activeElement === expected,
        selected: expected?.getAttribute('aria-selected') === 'true',
      };
    })()`);

    await pressTabNavKey(client, 'ArrowLeft');
    await sleep(120);
    const afterLeft = await client.evaluate(`(() => {
      const lists = [...document.querySelectorAll('[role="tablist"]')].filter((el) => el.getClientRects().length > 0);
      const target = lists[${list.listIndex}];
      if (!target) return null;
      const tabs = [...target.querySelectorAll('[role="tab"]')].filter((tab) => tab.getClientRects().length > 0);
      const expected = tabs[${list.activeIndex}];
      return {
        movedFocus: document.activeElement === expected,
        selected: expected?.getAttribute('aria-selected') === 'true',
      };
    })()`);

    await pressTabNavKey(client, 'End');
    await sleep(120);
    const afterEnd = await client.evaluate(`(() => {
      const lists = [...document.querySelectorAll('[role="tablist"]')].filter((el) => el.getClientRects().length > 0);
      const target = lists[${list.listIndex}];
      if (!target) return null;
      const tabs = [...target.querySelectorAll('[role="tab"]')].filter((tab) => tab.getClientRects().length > 0);
      const expected = tabs[tabs.length - 1];
      return {
        movedFocus: document.activeElement === expected,
        selected: expected?.getAttribute('aria-selected') === 'true',
      };
    })()`);

    await pressTabNavKey(client, 'Home');
    await sleep(120);
    const afterHome = await client.evaluate(`(() => {
      const lists = [...document.querySelectorAll('[role="tablist"]')].filter((el) => el.getClientRects().length > 0);
      const target = lists[${list.listIndex}];
      if (!target) return null;
      const tabs = [...target.querySelectorAll('[role="tab"]')].filter((tab) => tab.getClientRects().length > 0);
      const expected = tabs[0];
      return {
        movedFocus: document.activeElement === expected,
        selected: expected?.getAttribute('aria-selected') === 'true',
      };
    })()`);

    // Restore original active tab so subsequent view sweeps start cleanly.
    await client.evaluate(`(() => {
      const lists = [...document.querySelectorAll('[role="tablist"]')].filter((el) => el.getClientRects().length > 0);
      const target = lists[${list.listIndex}];
      if (!target) return false;
      const tabs = [...target.querySelectorAll('[role="tab"]')].filter((tab) => tab.getClientRects().length > 0);
      tabs[${list.activeIndex}]?.click();
      return true;
    })()`);
    await sleep(120);

    const navOk = Boolean(
      afterRight?.movedFocus &&
      afterRight?.selected &&
      afterLeft?.movedFocus &&
      afterLeft?.selected &&
      afterEnd?.movedFocus &&
      afterEnd?.selected &&
      afterHome?.movedFocus &&
      afterHome?.selected,
    );
    check(
      `${scopeLabel} tablist "${list.label}": ArrowRight/ArrowLeft/Home/End switch tabs`,
      navOk,
      navOk ? '' : JSON.stringify({ afterRight, afterLeft, afterEnd, afterHome }),
    );
  }
}

const STOP_PROBE = `(() => {
  const el = document.activeElement;
  if (!el || el === document.body) return { onBody: true };
  const style = getComputedStyle(el);
  const svgFocusRing = [...el.querySelectorAll('[data-focus-ring="true"]')].some(
    (node) => parseFloat(getComputedStyle(node).opacity) > 0.5,
  );
  const ring =
    (style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0) ||
    (style.boxShadow !== 'none' && style.boxShadow !== '') ||
    svgFocusRing;
  const rect = el.getBoundingClientRect();
  return {
    tag: el.tagName,
    name: (el.getAttribute('aria-label') || el.textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 48),
    ring,
    hidden: !!el.closest('[aria-hidden="true"]'),
    visible: rect.width > 0 && rect.height > 0,
    inDialog: !!el.closest('[role="dialog"]'),
  };
})()`;

/**
 * A control a pointer can use but the keyboard cannot. SVG marks are excluded:
 * a chart's bars sit beside a real button that changes the same selection, and
 * the sweep proves that separately. A <label> is excluded because the control it
 * wraps is what takes focus.
 */
const POINTER_ONLY_PROBE = `(() => {
  const main = document.querySelector('main');
  if (!main) return { count: 0, sample: [] };
  const focusable = (el) => el.matches('a[href], button, summary, input, select, textarea, [tabindex]:not([tabindex="-1"])');
  const untabbable = [...main.querySelectorAll('*')].filter((el) => {
    const style = getComputedStyle(el);
    if (style.cursor !== 'pointer') return false;
    if (el.getClientRects().length === 0) return false;
    if (el.closest('a[href], button, summary, [tabindex]:not([tabindex="-1"])')) return false;
    if (el.closest('svg, label')) return false;
    const row = el.closest('tr');
    if (row && row.querySelector('a[href], button')) return false;
    return !focusable(el);
  });
  const roots = [];
  for (const el of untabbable) {
    if (roots.some((root) => root.contains(el))) continue;
    roots.push(el);
  }
  return {
    count: roots.length,
    sample: roots.slice(0, 4).map((el) => el.tagName + ' "' + (el.textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 34) + '"'),
  };
})()`;

const DIALOG_PROBE = `(() => {
  const surfaces = [...document.querySelectorAll('[role="dialog"][aria-modal="true"]')];
  const surface = surfaces[surfaces.length - 1] || null;
  if (!surface) return { open: false, count: 0 };
  const labelledBy = surface.getAttribute('aria-labelledby');
  const heading = labelledBy ? document.getElementById(labelledBy) : null;
  const name = (surface.getAttribute('aria-label') || heading?.textContent || '').trim();
  return {
    open: true,
    count: surfaces.length,
    name,
    focusInside: surface.contains(document.activeElement),
  };
})()`;

async function preparePage(client, browserSend, profile, args) {
  await applyProfileEmulation(browserSend, profile);
  await client.navigate('about:blank', 400).catch(() => null);
  await browserSend('Storage.clearDataForOrigin', {
    origin: new URL(args.url).origin,
    storageTypes: 'all',
  }).catch(() => null);
  await client.navigate(args.url, 3000);
}

async function walkTabStops(client, limit) {
  await client.evaluate(
    `(() => { document.activeElement?.blur?.(); window.scrollTo(0, 0); return true; })()`,
  );
  const stops = [];
  for (let i = 0; i < limit; i += 1) {
    await client.pressTab();
    await sleep(20);
    const stop = await client.evaluate(STOP_PROBE);
    if (stop.onBody) {
      stops.push({ onBody: true });
      break;
    }
    // Tabbing past the last control lands back on the first one; stop there.
    if (stops.length > 2 && stop.tag === stops[0].tag && stop.name === stops[0].name) break;
    stops.push(stop);
  }
  return stops;
}

function summariseStops(stops) {
  const real = stops.filter((stop) => !stop.onBody);
  return {
    count: real.length,
    noRing: real.filter((stop) => !stop.ring),
    hidden: real.filter((stop) => stop.hidden),
    invisible: real.filter((stop) => !stop.visible),
    endedOnBody: stops.length > 0 && Boolean(stops[stops.length - 1].onBody),
  };
}

async function sweepSection(client, args, tab, results, check) {
  await client.evaluate(`window.scrollTo(0, 0)`).catch(() => null);
  await sleep(100);
  const opened = await client.evaluate(`(() => {
    const nav = [...document.querySelectorAll('nav[aria-label="Mobile sections"], nav[aria-label="Mobile navigation"], nav[aria-label="Primary sections"]')].find((n) => n.getClientRects().length > 0);
    return nav ? nav.querySelectorAll('button').length > 0 : false;
  })()`);
  if (!opened) {
    check(`${tab}: navigation is present`, false, 'no section navigation on screen');
    return;
  }
  // Navigate with the keyboard, then confirm the section rendered.
  const target = TAB_TARGETS[tab];
  const isDesktopNav = await client.evaluate(`(() => {
    const desktopNav = document.querySelector('nav[aria-label="Primary sections"]');
    return Boolean(desktopNav && desktopNav.getClientRects().length > 0);
  })()`);

  if (isDesktopNav && (target.nav || target.sheet)) {
    await client.evaluate(`(() => {
      const nav = document.querySelector('nav[aria-label="Primary sections"]');
      const label = ${JSON.stringify(target.nav || target.sheet)};
      const button = [...nav.querySelectorAll('button')].find((b) => b.textContent.trim().startsWith(label));
      button?.focus();
      return Boolean(button);
    })()`);
    await pressActivationKey(client, 'Enter');
    await sleep(900);
  } else if (target.mobileHeaderAria) {
    await client.evaluate(`(() => {
      const btn = document.querySelector('button[aria-label=${JSON.stringify(target.mobileHeaderAria)}]');
      btn?.focus();
      return Boolean(btn);
    })()`);
    await pressActivationKey(client, 'Enter');
    await sleep(900);
  } else if (target.mobileNav && target.tab !== 'staff') {
    await client.evaluate(`(() => {
      const strip = [...document.querySelectorAll('nav[aria-label="Mobile sections"]')].find((n) => n.getClientRects().length > 0);
      const button = strip ? [...strip.querySelectorAll('button')].find((b) => b.textContent.trim().startsWith(${JSON.stringify(target.mobileNav)})) : null;
      button?.focus();
      return Boolean(button);
    })()`);
    await pressActivationKey(client, 'Enter');
    await sleep(700);
    if (target.mobileSubTab) {
      await client.evaluate(`(() => {
        const subLabel = ${JSON.stringify(target.mobileSubTab)};
        const scope = document.querySelector('main') || document;
        const subTabs = [...scope.querySelectorAll('[role="tablist"] button[role="tab"]')].filter((b) => b.getClientRects().length > 0);
        const button = subTabs.find((b) => b.textContent.trim() === subLabel || b.textContent.trim().startsWith(subLabel));
        button?.focus();
        return Boolean(button);
      })()`);
      await pressActivationKey(client, 'Enter');
      await sleep(700);
    }
  } else {
    // Staff and secondary workspaces sit inside the Menu quick-switcher drawer on mobile.
    const reached = await client.evaluate(`(() => {
      const menuBtn = document.querySelector('button[aria-label="Open navigation menu"]');
      if (menuBtn && menuBtn.getClientRects().length > 0) {
        menuBtn.focus();
        return true;
      }
      const nav = document.querySelector('nav[aria-label="Mobile navigation"]');
      const more = nav ? [...nav.querySelectorAll('button')].find((b) => b.textContent.trim() === 'More') : null;
      if (!more) return false;
      more.focus();
      return true;
    })()`);
    if (reached) {
      await pressActivationKey(client, 'Enter');
      await sleep(600);
      await client.evaluate(`(() => {
        const sheet = document.getElementById('mobile-more-sheet') || document;
        const button = [...sheet.querySelectorAll('button')].find((b) => b.textContent.trim().startsWith(${JSON.stringify(target.sheet || target.nav)}));
        button?.focus();
        return Boolean(button);
      })()`);
      await pressActivationKey(client, 'Enter');
      await sleep(900);
    }
  }
  const rendered = await client.evaluate(
    `document.querySelector('main[data-active-tab]')?.getAttribute('data-active-tab') ?? null`,
  );
  check(`${tab}: Enter on the section button opens it`, rendered === target.tab, String(rendered));

  const stops = await walkTabStops(client, args.maxStops);
  const summary = summariseStops(stops);
  check(
    `${tab}: ${summary.count} keyboard stops, each with a visible focus indicator`,
    summary.count > 0 && summary.noRing.length === 0,
    summary.noRing.length ? `no ring on ${summary.noRing[0].tag} "${summary.noRing[0].name}"` : '',
  );
  check(
    `${tab}: no keyboard stop hides inside aria-hidden`,
    summary.hidden.length === 0,
    summary.hidden.length ? `${summary.hidden[0].tag} "${summary.hidden[0].name}"` : '',
  );
  check(
    `${tab}: no keyboard stop is zero-sized`,
    summary.invisible.length === 0,
    summary.invisible.length ? `${summary.invisible[0].tag} "${summary.invisible[0].name}"` : '',
  );

  const pointer = await client.evaluate(POINTER_ONLY_PROBE);
  check(
    `${tab}: every pointer control is reachable by keyboard`,
    pointer.count === 0,
    pointer.count ? `${pointer.count} pointer-only, e.g. ${pointer.sample[0]}` : '',
  );

  await checkVisibleTablists(client, tab, check);

  // Separate [role="tab"] sub-views from [aria-pressed] filter chips and look up
  // targets by stable identity (id, aria-controls, or label) so filter chips never
  // crowd out sub-tabs and DOM mutations never cause stale numeric index clicks.
  // Scope to the primary (shallowest) tablist in <main> so switching a parent tab
  // never unmounts a nested tablist queued in the same sweep (nested tablists like
  // SeasonRecapAwardsCard and ScoutTargetDetailModal are audited explicitly).
  const tabViews = await client.evaluate(`(() => {
      const lists = [...document.querySelectorAll('main [role="tablist"]')].filter(
        (el) => el.getClientRects().length > 0,
      );
      if (lists.length === 0) return [];
      const depthOf = (el) => {
        let d = 0;
        let cur = el.parentElement;
        while (cur) {
          d += 1;
          cur = cur.parentElement;
        }
        return d;
      };
      const minDepth = Math.min(...lists.map(depthOf));
      const primaryLists = lists.filter((el) => depthOf(el) === minDepth);
      return primaryLists.flatMap((list) =>
        [...list.querySelectorAll('[role="tab"]')]
          .filter((el) => el.getClientRects().length > 0)
          .map((el) => ({
            id: el.id || '',
            ariaControls: el.getAttribute('aria-controls') || '',
            tablistLabel: (list.getAttribute('aria-label') || '').trim(),
            label: (el.getAttribute('aria-label') || el.textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 40),
            active: el.getAttribute('aria-selected') === 'true',
          })),
      );
    })()`);

  const filterChips =
    await client.evaluate(`(() => [...document.querySelectorAll('main [aria-pressed]:not([role="tab"])')]
    .filter((el) => el.getClientRects().length > 0)
    .map((el) => ({
      id: el.id || '',
      ariaLabel: (el.getAttribute('aria-label') || '').trim(),
      label: (el.getAttribute('aria-label') || el.textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 40),
      active: el.getAttribute('aria-pressed') === 'true',
    })))()`);

  const maxChips = Math.min(args.views, 3);
  let checkedChips = 0;
  for (const chip of filterChips) {
    if (chip.active || checkedChips >= maxChips) continue;
    const clicked = await client.evaluate(`(() => {
      const target =
        (${JSON.stringify(chip.id)} ? document.getElementById(${JSON.stringify(chip.id)}) : null) ||
        [...document.querySelectorAll('main [aria-pressed]:not([role="tab"])')].find((el) => {
          if (el.getClientRects().length === 0) return false;
          if (${JSON.stringify(chip.ariaLabel)} && (el.getAttribute('aria-label') || '').trim() === ${JSON.stringify(chip.ariaLabel)}) {
            return true;
          }
          const text = (el.getAttribute('aria-label') || el.textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 40);
          return text === ${JSON.stringify(chip.label)};
        });
      if (!target || target.getClientRects().length === 0) return false;
      target.scrollIntoView({ block: 'center' });
      target.click();
      return true;
    })()`);
    check(
      `${tab} → filter "${chip.label}": control is clickable by stable identity`,
      Boolean(clicked),
      clicked ? '' : 'filter chip not found after DOM update',
    );
    if (!clicked) continue;
    checkedChips += 1;
    await sleep(250);
    const chipPointer = await client.evaluate(POINTER_ONLY_PROBE);
    check(
      `${tab} → filter "${chip.label}": every pointer control is reachable by keyboard`,
      chipPointer.count === 0,
      chipPointer.count ? `${chipPointer.count} pointer-only, e.g. ${chipPointer.sample[0]}` : '',
    );
  }

  for (const view of tabViews) {
    if (view.active) continue;
    const clicked = await client.evaluate(`(() => {
      const byId = ${JSON.stringify(view.id)} ? document.getElementById(${JSON.stringify(view.id)}) : null;
      const byControls = ${JSON.stringify(view.ariaControls)}
        ? document.querySelector('main [role="tab"][aria-controls="' + ${JSON.stringify(view.ariaControls)} + '"]')
        : null;
      const byLabel = [...document.querySelectorAll('main [role="tab"]')].find((el) => {
        if (el.getClientRects().length === 0) return false;
        const tablistLabel = (el.closest('[role="tablist"]')?.getAttribute('aria-label') || '').trim();
        if (${JSON.stringify(view.tablistLabel)} && tablistLabel !== ${JSON.stringify(view.tablistLabel)}) return false;
        const text = (el.getAttribute('aria-label') || el.textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 40);
        return text === ${JSON.stringify(view.label)};
      });
      const el = (byId && byId.getClientRects().length > 0 ? byId : null) ||
        (byControls && byControls.getClientRects().length > 0 ? byControls : null) ||
        byLabel;
      if (!el) return false;
      el.scrollIntoView({ block: 'center' });
      el.click();
      return true;
    })()`);
    check(
      `${tab} → ${view.label}: sub-tab opens by stable identity`,
      Boolean(clicked),
      clicked ? '' : `tab selector not found (id="${view.id}", label="${view.label}")`,
    );
    if (!clicked) continue;
    await sleep(350);
    const viewPointer = await client.evaluate(POINTER_ONLY_PROBE);
    check(
      `${tab} → ${view.label}: every pointer control is reachable by keyboard`,
      viewPointer.count === 0,
      viewPointer.count ? `${viewPointer.count} pointer-only, e.g. ${viewPointer.sample[0]}` : '',
    );
    const viewStops = summariseStops(await walkTabStops(client, 20));
    check(
      `${tab} → ${view.label}: the first stops show a focus ring`,
      viewStops.noRing.length === 0,
      viewStops.noRing.length
        ? `no ring on ${viewStops.noRing[0].tag} "${viewStops.noRing[0].name}"`
        : `${viewStops.count} stops`,
    );
  }
  return results;
}

async function checkDialog(client, label, openScript, check, { expectedBaseDialogs = 0 } = {}) {
  await client.evaluate(openScript);
  await client
    .waitFor(
      `document.querySelectorAll('[role="dialog"][aria-modal="true"]').length > ${expectedBaseDialogs}`,
      { timeout: 1800, interval: 80, label: `${label} dialog` },
    )
    .catch(() => null);
  await sleep(150);
  const opened = await client.evaluate(DIALOG_PROBE);
  if (!opened.open || opened.count <= expectedBaseDialogs) {
    check(
      `${label}: opens and is a named modal dialog`,
      false,
      'no role="dialog" surface appeared',
    );
    return;
  }
  check(
    `${label}: opens and is a named modal dialog`,
    opened.name.length > 0,
    opened.name || 'unnamed',
  );
  check(`${label}: focus moves inside`, opened.focusInside);

  let escaped = -1;
  for (let i = 0; i < 45; i += 1) {
    await client.pressTab();
    await sleep(25);
    const state = await client.evaluate(DIALOG_PROBE);
    if (!state.open || state.count <= expectedBaseDialogs) break;
    if (!state.focusInside) {
      escaped = i;
      break;
    }
  }
  check(
    `${label}: Tab stays inside`,
    escaped === -1,
    escaped === -1 ? '45 presses' : `left at press ${escaped}`,
  );

  await client.pressEscape();
  await sleep(600);
  const after = await client.evaluate(`(() => {
    const surfaces = document.querySelectorAll('[role="dialog"][aria-modal="true"]');
    const active = document.activeElement;
    return {
      closed: surfaces.length <= ${expectedBaseDialogs},
      tag: active?.tagName || 'none',
      onBody: !active || active === document.body,
      name: (active?.getAttribute?.('aria-label') || active?.textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 40),
    };
  })()`);
  check(`${label}: Escape closes it`, after.closed);
  check(
    `${label}: focus returns to the control that opened it`,
    !after.onBody,
    after.onBody ? 'focus fell to <body>' : `${after.tag} "${after.name}"`,
  );
}

async function checkDisclosureDrawer(client, label, findTriggerExpr, panelSelector, check) {
  const focused = await client.evaluate(`(() => {
    const btn = (${findTriggerExpr});
    if (!btn) return false;
    btn.scrollIntoView({ block: 'center' });
    btn.focus();
    return document.activeElement === btn;
  })()`);
  check(`${label}: trigger is focusable`, Boolean(focused));
  if (!focused) return;

  await pressActivationKey(client, 'Enter');
  await sleep(600);
  const opened = await client.evaluate(`(() => {
    const btn = (${findTriggerExpr});
    const panel = document.querySelector(${JSON.stringify(panelSelector)});
    return {
      expanded: btn?.getAttribute('aria-expanded') === 'true',
      panelPresent: Boolean(panel && panel.getClientRects().length > 0),
    };
  })()`);
  check(
    `${label}: Enter expands drawer with aria-expanded="true"`,
    Boolean(opened.expanded && opened.panelPresent),
    `expanded=${opened.expanded}, panel=${opened.panelPresent}`,
  );
  if (!opened.panelPresent) return;

  // Verify Tab reaches focusable controls inside the expanded disclosure drawer
  let reachedControl = false;
  for (let i = 0; i < 35; i += 1) {
    await client.pressTab();
    await sleep(25);
    const inPanel = await client.evaluate(`(() => {
      const panel = document.querySelector(${JSON.stringify(panelSelector)});
      return Boolean(panel && panel.contains(document.activeElement));
    })()`);
    if (inPanel) {
      reachedControl = true;
      break;
    }
  }
  check(`${label}: Tab reaches interactive controls inside drawer`, reachedControl);

  // Refocus trigger and collapse with Enter
  await client.evaluate(`(() => {
    const btn = (${findTriggerExpr});
    if (btn) btn.focus();
  })()`);
  await pressActivationKey(client, 'Enter');
  await sleep(400);
  const closed = await client.evaluate(`(() => {
    const btn = (${findTriggerExpr});
    return {
      collapsed: btn?.getAttribute('aria-expanded') === 'false',
      onTrigger: document.activeElement === btn,
    };
  })()`);
  check(
    `${label}: Enter collapses drawer and keeps focus on trigger`,
    Boolean(closed.collapsed && closed.onTrigger),
    `collapsed=${closed.collapsed}, onTrigger=${closed.onTrigger}`,
  );
}

async function checkMetricInfoPopoverInsideModal(client, profile, check) {
  const triggerFocused = await client.evaluate(`(() => {
    const surfaces = [...document.querySelectorAll('[role="dialog"][aria-modal="true"]')];
    const modal = surfaces[surfaces.length - 1];
    if (!modal) return { found: false };
    const trigger = [...modal.querySelectorAll('button[aria-label^="Explain "]')].find(
      (b) => b.getClientRects().length > 0,
    );
    if (!trigger) return { found: false };
    trigger.focus();
    return { found: true, label: trigger.getAttribute('aria-label') || '' };
  })()`);
  check(
    'MetricInfoPopover trigger inside player profile is focusable',
    triggerFocused.found,
    triggerFocused.label || 'not found',
  );
  if (!triggerFocused.found) return;

  await pressActivationKey(client, 'Enter');
  await sleep(500);

  if (profile.mobile) {
    const opened = await client.evaluate(`(() => {
      const surfaces = [...document.querySelectorAll('[role="dialog"][aria-modal="true"]')];
      const top = surfaces[surfaces.length - 1] || null;
      const labelledBy = top?.getAttribute('aria-labelledby');
      const heading = labelledBy ? document.getElementById(labelledBy) : null;
      return {
        count: surfaces.length,
        hasLabelledBy: Boolean(labelledBy && heading && heading.textContent?.trim()),
        focusInsideTop: Boolean(top && top.contains(document.activeElement)),
      };
    })()`);
    check(
      'MetricInfoPopover opens as stacked modal sheet above player profile',
      opened.count >= 2 && opened.hasLabelledBy && opened.focusInsideTop,
      `modals=${opened.count}, focusInside=${opened.focusInsideTop}`,
    );

    let escaped = -1;
    for (let i = 0; i < 10; i += 1) {
      await client.pressTab();
      await sleep(25);
      const inside = await client.evaluate(`(() => {
        const surfaces = [...document.querySelectorAll('[role="dialog"][aria-modal="true"]')];
        const top = surfaces[surfaces.length - 1];
        return Boolean(top && top.contains(document.activeElement));
      })()`);
      if (!inside) {
        escaped = i;
        break;
      }
    }
    check(
      'MetricInfoPopover mobile sheet traps Tab without leaking to player profile',
      escaped === -1,
      escaped === -1 ? '10 presses' : `left at press ${escaped}`,
    );
  } else {
    const opened = await client.evaluate(`(() => {
      const trigger = [...document.querySelectorAll('button[aria-label^="Explain "]')].find(
        (b) => b.getAttribute('aria-expanded') === 'true',
      );
      const dialogId = trigger?.getAttribute('aria-controls');
      const dialog = dialogId ? document.getElementById(dialogId) : null;
      const labelledBy = dialog?.getAttribute('aria-labelledby');
      const heading = labelledBy ? document.getElementById(labelledBy) : null;
      return {
        open: Boolean(dialog && dialog.getAttribute('role') === 'dialog'),
        hasLabelledBy: Boolean(labelledBy && heading && heading.textContent?.trim()),
        focusInside: Boolean(dialog && dialog.contains(document.activeElement)),
      };
    })()`);
    check(
      'MetricInfoPopover opens anchored dialog with aria-controls, aria-labelledby, and focus inside',
      opened.open && opened.hasLabelledBy && opened.focusInside,
      `open=${opened.open}, labelledBy=${opened.hasLabelledBy}, focusInside=${opened.focusInside}`,
    );
  }

  await client.pressEscape();
  await sleep(500);
  const afterEscape = await client.evaluate(`(() => {
    const modalCount = document.querySelectorAll('[role="dialog"][aria-modal="true"]').length;
    const expandedCount = document.querySelectorAll('button[aria-label^="Explain "][aria-expanded="true"]').length;
    const active = document.activeElement;
    return {
      modalCount,
      expandedCount,
      returnedToTrigger: Boolean(active && /^Explain /.test(active.getAttribute('aria-label') || '')),
      activeLabel: active?.getAttribute?.('aria-label') || active?.tagName || 'none',
    };
  })()`);
  check(
    'Escape closes only MetricInfoPopover, leaves player profile open, and restores focus to ? trigger',
    afterEscape.modalCount === 1 &&
      afterEscape.expandedCount === 0 &&
      afterEscape.returnedToTrigger,
    `modals=${afterEscape.modalCount}, expanded=${afterEscape.expandedCount}, active=${afterEscape.activeLabel}`,
  );
}

async function checkAnalystLevelPicker(client, profile, check) {
  await client.evaluate(`window.scrollTo(0, 0)`).catch(() => null);
  await client.evaluate(`(() => {
    const desktopNav = document.querySelector('nav[aria-label="Primary sections"]');
    if (desktopNav && desktopNav.getClientRects().length > 0) {
      const btn = [...desktopNav.querySelectorAll('button')].find((b) =>
        b.textContent.trim().startsWith('Hub'),
      );
      btn?.click();
      return true;
    }
    const ask = document.querySelector('button[aria-label="Ask AI Analyst"]');
    if (ask && ask.getClientRects().length > 0) {
      ask.click();
      return true;
    }
    return false;
  })()`);
  await sleep(1000);
  await client.evaluate(`(() => {
    const existing = [...document.querySelectorAll('button[aria-label^="Analyst Reasoning Depth:"]')].find(
      (b) => b.getClientRects().length > 0,
    );
    if (existing) return true;
    const analystTab = [...document.querySelectorAll('main [role="tab"], main button')].find(
      (b) => b.getClientRects().length > 0 && /^(AI Analyst|Analyst|Overview)$/i.test((b.innerText || b.textContent || '').trim()),
    );
    if (analystTab) {
      analystTab.click();
      return true;
    }
    return false;
  })()`);
  await sleep(500);

  const trigger = await client.evaluate(`(() => {
    const btn = [...document.querySelectorAll('button[aria-label^="Analyst Reasoning Depth:"]')].find(
      (b) => b.getClientRects().length > 0,
    );
    if (!btn) return { found: false };
    btn.focus();
    return { found: true, label: btn.getAttribute('aria-label') || '' };
  })()`);
  check('AnalystLevelPicker trigger is focusable', trigger.found, trigger.label || 'not found');
  if (!trigger.found) return;

  await pressActivationKey(client, 'Enter');
  await sleep(600);

  if (profile.mobile) {
    const opened = await client.evaluate(`(() => {
      const btn = [...document.querySelectorAll('button[aria-label^="Analyst Reasoning Depth:"]')].find(
        (b) => b.getAttribute('aria-expanded') === 'true',
      );
      const dialogId = btn?.getAttribute('aria-controls');
      const dialog = dialogId ? document.getElementById(dialogId) : null;
      return {
        open: Boolean(dialog && dialog.getAttribute('aria-modal') === 'true'),
        focusInside: Boolean(dialog && dialog.contains(document.activeElement)),
      };
    })()`);
    check(
      'AnalystLevelPicker opens MobileSheetFrame with aria-modal and focus inside',
      opened.open && opened.focusInside,
      `open=${opened.open}, focusInside=${opened.focusInside}`,
    );

    let escaped = -1;
    for (let i = 0; i < 10; i += 1) {
      await client.pressTab();
      await sleep(25);
      const state = await client.evaluate(DIALOG_PROBE);
      if (!state.open) break;
      if (!state.focusInside) {
        escaped = i;
        break;
      }
    }
    check(
      'AnalystLevelPicker mobile sheet traps Tab inside',
      escaped === -1,
      escaped === -1 ? '10 presses' : `left at press ${escaped}`,
    );

    await client.pressEscape();
    await sleep(500);
    const restored = await client.evaluate(`(() => ({
      closed: !document.querySelector('[role="dialog"][aria-modal="true"]'),
      returned: /^Analyst Reasoning Depth:/.test(document.activeElement?.getAttribute?.('aria-label') || ''),
    }))()`);
    check(
      'Escape closes AnalystLevelPicker mobile sheet and restores focus to trigger',
      restored.closed && restored.returned,
    );
  } else {
    const opened = await client.evaluate(`(() => {
      const btn = [...document.querySelectorAll('button[aria-label^="Analyst Reasoning Depth:"]')].find(
        (b) => b.getAttribute('aria-expanded') === 'true',
      );
      const dialogId = btn?.getAttribute('aria-controls');
      const dialog = dialogId ? document.getElementById(dialogId) : null;
      const active = document.activeElement;
      return {
        open: Boolean(dialog && dialog.getAttribute('role') === 'dialog'),
        onSelectedOption: Boolean(
          dialog &&
            dialog.contains(active) &&
            active?.getAttribute?.('role') === 'option' &&
            active?.getAttribute?.('aria-selected') === 'true',
        ),
        initialText: (active?.textContent || '').trim().slice(0, 24),
      };
    })()`);
    check(
      'AnalystLevelPicker opens desktop dialog and moves focus to selected option',
      opened.open && opened.onSelectedOption,
      opened.initialText || 'not on selected option',
    );

    await pressNavKey(client, 'ArrowDown');
    await sleep(100);
    await pressNavKey(client, 'Home');
    await sleep(100);
    const atHome = await client.evaluate(`(() => {
      const options = [...document.querySelectorAll('[role="listbox"] [role="option"]')];
      const tabIndices = options.map((o) => o.tabIndex);
      return {
        isFirst: options[0] === document.activeElement,
        roving: tabIndices[0] === 0 && tabIndices.slice(1).every((t) => t === -1),
      };
    })()`);
    await pressNavKey(client, 'End');
    await sleep(100);
    const atEnd = await client.evaluate(`(() => {
      const options = [...document.querySelectorAll('[role="listbox"] [role="option"]')];
      return options[options.length - 1] === document.activeElement;
    })()`);
    await pressNavKey(client, 'ArrowUp');
    await sleep(100);
    check(
      'AnalystLevelPicker supports ArrowDown, ArrowUp, Home, End with roving tabIndex',
      atHome.isFirst && atHome.roving && atEnd,
      `home=${atHome.isFirst}, roving=${atHome.roving}, end=${atEnd}`,
    );

    await pressActivationKey(client, 'Enter');
    await sleep(400);
    const afterSelect = await client.evaluate(`(() => ({
      closed: !document.querySelector('button[aria-label^="Analyst Reasoning Depth:"][aria-expanded="true"]'),
      returned: /^Analyst Reasoning Depth:/.test(document.activeElement?.getAttribute?.('aria-label') || ''),
    }))()`);
    check(
      'Enter on AnalystLevelPicker option commits selection and returns focus to trigger',
      afterSelect.closed && afterSelect.returned,
    );
  }
}

async function runProfile(client, browserSend, profile, args, savePath, results) {
  const started = Date.now();
  const check = (name, ok, detail = '') => {
    results.push({ profile: profile.name, check: name, ok, detail });
    console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
    return ok;
  };

  await preparePage(client, browserSend, profile, args);

  // The skip link is the first thing Tab reaches on a fresh page.
  await client.evaluate(
    `(() => { document.activeElement?.blur?.(); window.scrollTo(0, 0); return true; })()`,
  );
  await client.pressTab();
  await sleep(80);
  const skip = await client.evaluate(`(() => {
    const el = document.activeElement;
    if (!el || el === document.body) return { found: false };
    return {
      found: /skip/i.test((el.textContent || '') + (el.getAttribute('aria-label') || '')),
      text: (el.textContent || '').trim().slice(0, 30),
    };
  })()`);
  check('the first Tab stop is the skip link', skip.found, skip.text || 'not found');
  if (skip.found) {
    await pressActivationKey(client, 'Enter');
    await sleep(300);
    const landed = await client.evaluate(`(() => {
      const active = document.activeElement;
      const main = document.querySelector('main');
      return { insideMain: Boolean(main && main.contains(active)), tag: active?.tagName || 'none' };
    })()`);
    check('the skip link puts focus in the main landmark', landed.insideMain, landed.tag);
    await client.navigate(args.url, 2500);
  }

  if (!savePath && !args.seed) {
    console.log(
      `  section sweeps skipped (no --save or --seed); ${Math.round((Date.now() - started) / 1000)}s`,
    );
    return;
  }

  if (args.seed) {
    const seedPayload =
      args.seed === 'builtin' ? buildBuiltinCampaignSeed() : readFileSync(args.seed, 'utf8');
    await client.evaluate(`(() => {
      localStorage.removeItem('fm27_developer_diagnostics_v1');
      localStorage.setItem('fm27_command_hub_state_v1', ${JSON.stringify(seedPayload)});
      return true;
    })()`);
    await reloadAndWait(client, SAVE_HYDRATED_MARKER_EXPR, {
      timeout: args.timeout,
      interval: 400,
      label: 'the squad after seed reload',
    }).catch(() => null);
  } else {
    await client.evaluate(`(() => {
      localStorage.removeItem('fm27_developer_diagnostics_v1');
      return true;
    })()`);
    await client.waitFor(`!!document.querySelector(${JSON.stringify(FM_FILE_INPUT_SELECTOR)})`, {
      timeout: 30000,
      interval: 500,
      label: 'the import input',
    });
    await client.setFileInput(FM_FILE_INPUT_SELECTOR, savePath);
    await client
      .waitFor(SAVE_HYDRATED_MARKER_EXPR, {
        timeout: args.timeout,
        interval: 1500,
        label: 'the squad after import',
      })
      .catch(() => null);
  }
  const loaded = Boolean(await client.evaluate(SAVE_HYDRATED_MARKER_EXPR));
  if (!loaded) {
    const visible = await client.evaluate(
      `(document.body.innerText || '').replace(/\\s+/g, ' ').slice(0, 240)`,
    );
    console.log(`  save did not load; the page shows: ${visible}`);
  }
  check('save loaded for the section sweeps', loaded);
  if (!loaded) return;

  for (const tab of TABS) {
    await sweepSection(client, args, tab, results, check);
  }

  // Opening a player from the squad table is the path a keyboard user needs most.
  await client.evaluate(`window.scrollTo(0, 0)`).catch(() => null);
  await client.evaluate(`(() => {
    const nav = [...document.querySelectorAll('nav[aria-label="Mobile sections"], nav[aria-label="Mobile navigation"], nav[aria-label="Primary sections"]')].find((n) => n.getClientRects().length > 0);
    const button = nav ? [...nav.querySelectorAll('button')].find((b) => b.textContent.trim().startsWith('Squad')) : null;
    button?.click();
    return Boolean(button);
  })()`);
  await sleep(1000);
  await client.evaluate(`(() => {
    const btn = [...document.querySelectorAll('main button[role="tab"], main button')].find(
      (b) => b.getClientRects().length > 0 && /^(Players|Roster)$/i.test((b.innerText || b.textContent || '').trim()),
    );
    if (btn) btn.click();
  })()`);
  await sleep(500);
  const opener = await client.evaluate(`(() => {
    const row = document.querySelector('main table tbody tr[tabindex]');
    if (row) {
      row.focus();
      return { found: true, kind: 'row', name: (row.textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 30) };
    }
    const card = [...document.querySelectorAll('main button')].find((button) =>
      button.getClientRects().length > 0 && /\u2605/.test(button.textContent || '')
    );
    if (!card) return { found: false };
    card.focus();
    return { found: true, kind: 'card', name: (card.textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 30) };
  })()`);
  check(
    `a squad ${profile.mobile ? 'card' : 'row'} can take focus`,
    opener.found && opener.kind === (profile.mobile ? 'card' : 'row'),
    opener.found ? `${opener.kind} "${opener.name}"` : 'no focusable player control',
  );
  if (opener.found) {
    await pressActivationKey(client, 'Enter');
    await sleep(1500);
    const dialog = await client.evaluate(DIALOG_PROBE);
    check(
      `Enter on a squad ${opener.kind} opens the player profile`,
      dialog.open,
      dialog.name || 'no dialog',
    );
    if (dialog.open) {
      await checkMetricInfoPopoverInsideModal(client, profile, check);
    }
    await client.pressEscape();
    await sleep(600);
    const returned = await client.evaluate(`(() => {
      const active = document.activeElement;
      const surface = !!document.querySelector('[role="dialog"][aria-modal="true"]');
      return {
        tag: active?.tagName || 'none',
        onBody: !active || active === document.body,
        // The card list re-renders the button; focus must come back to a player control.
        isPlayerControl: Boolean(active && (active.tagName === 'TR' || active.tagName === 'BUTTON')),
        surface,
      };
    })()`);
    check(
      'Escape from the player profile returns focus to the player control',
      returned.isPlayerControl && !returned.surface,
      returned.onBody ? 'focus fell to <body>' : returned.tag,
    );
  }

  // On mobile these live behind the More sheet, which closes as the sheet opens.
  const openFromMore = (matcher) => `(async () => {
    const menuBtn = document.querySelector('button[aria-label="Open navigation menu"]');
    const nav = document.querySelector('nav[aria-label="Mobile navigation"]');
    const more =
      (menuBtn && menuBtn.getClientRects().length > 0 ? menuBtn : null) ||
      (nav ? [...nav.querySelectorAll('button')].find((b) => b.textContent.trim() === 'More') : null);
    if (more) {
      more.focus();
      more.click();
      await new Promise((r) => setTimeout(r, 400));
    }
    const scope = document.getElementById('mobile-more-sheet') || document;
    const button = [...scope.querySelectorAll('button')].find((b) =>
      b.getClientRects().length > 0 && ${matcher}
    );
    if (!button) return false;
    button.focus();
    button.click();
    return true;
  })()`;

  await checkDialog(
    client,
    'share sheet',
    profile.mobile
      ? openFromMore(
          `/Share and export|Share & Export|Share/i.test((b.textContent || '') + (b.getAttribute('aria-label') || ''))`,
        )
      : `(async () => {
      const direct = [...document.querySelectorAll('button')].find((b) => b.getClientRects().length > 0 && /Share and export/i.test(b.getAttribute('aria-label') || ''));
      if (direct) {
        direct.focus();
        direct.click();
        return true;
      }
      const overflowBtn = [...document.querySelectorAll('header button')].find(
        (b) => b.getClientRects().length > 0 && /More actions/i.test(b.getAttribute('aria-label') || ''),
      );
      if (!overflowBtn) return false;
      overflowBtn.focus();
      overflowBtn.click();
      await new Promise((r) => setTimeout(r, 250));
      const menu = document.getElementById('desktop-header-overflow-menu') || document;
      const item = [...menu.querySelectorAll('[role="menuitem"], button')].find(
        (b) => b.getClientRects().length > 0 && /Share/i.test((b.textContent || '') + (b.getAttribute('aria-label') || '')),
      );
      if (!item) return false;
      item.focus();
      item.click();
      return true;
    })()`,
    check,
  );

  await checkDialog(
    client,
    'knowledge base',
    profile.mobile
      ? openFromMore(
          `/Knowledge Base/i.test((b.textContent || '') + (b.getAttribute('aria-label') || ''))`,
        )
      : `(() => {
      const button = [...document.querySelectorAll('button')].find((b) => b.getClientRects().length > 0 && /FM27 KB/i.test(b.getAttribute('aria-label') || ''));
      if (!button) return false;
      button.focus();
      button.click();
      return true;
    })()`,
    check,
  );

  const beforePalette = await client.evaluate(`(() => {
    const candidates = [
      ...document.querySelectorAll('nav[aria-label="Primary sections"] button, nav[aria-label="Mobile sections"] button, header button'),
    ].filter((el) => el.getClientRects().length > 0 && !el.disabled);
    const trigger = candidates[0] || null;
    if (trigger) trigger.focus();
    const active = document.activeElement;
    return {
      onBody: !active || active === document.body,
      label: (active?.getAttribute?.('aria-label') || active?.textContent || active?.tagName || 'none')
        .replace(/\\s+/g, ' ')
        .trim()
        .slice(0, 40),
    };
  })()`);
  check(
    'a visible control holds focus before opening command palette',
    !beforePalette.onBody,
    beforePalette.label,
  );
  await client.evaluate(
    `(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true })); return true; })()`,
  );
  await sleep(1200);
  const palette = await client.evaluate(DIALOG_PROBE);
  check(
    'Ctrl+K opens the command palette with focus inside',
    palette.open && palette.focusInside,
    palette.name || 'no dialog',
  );
  await client.pressEscape();
  await sleep(500);
  const paletteClosed = await client.evaluate(
    `(() => ({ closed: !document.querySelector('[role="dialog"][aria-modal="true"]'), onBody: document.activeElement === document.body }))()`,
  );
  check('Escape closes the command palette', paletteClosed.closed);
  check(
    'Escape from the command palette returns focus to the page',
    !paletteClosed.onBody,
    paletteClosed.onBody ? 'focus fell to <body>' : 'returned',
  );

  if (profile.mobile) {
    await checkDialog(
      client,
      'mobile More sheet',
      `(() => {
        const menuBtn = document.querySelector('button[aria-label="Open navigation menu"]');
        if (menuBtn && menuBtn.getClientRects().length > 0) {
          menuBtn.focus();
          menuBtn.click();
          return true;
        }
        const nav = document.querySelector('nav[aria-label="Mobile navigation"]');
        const more = nav ? [...nav.querySelectorAll('button')].find((b) => b.textContent.trim() === 'More') : null;
        if (!more) return false;
        more.focus();
        more.click();
        return true;
      })()`,
      check,
    );
  }

  await checkAnalystLevelPicker(client, profile, check);

  // Enable Developer Diagnostics via the real UI switch before auditing Calibration Lab.
  if (profile.mobile) {
    await client.evaluate(`(() => {
      const menuBtn = document.querySelector('button[aria-label="Open navigation menu"]');
      if (menuBtn && menuBtn.getClientRects().length > 0) {
        menuBtn.focus();
        menuBtn.click();
        return true;
      }
      const nav = document.querySelector('nav[aria-label="Mobile navigation"]');
      const more = nav ? [...nav.querySelectorAll('button')].find((b) => b.textContent.trim() === 'More') : null;
      if (!more) return false;
      more.focus();
      more.click();
      return true;
    })()`);
    await sleep(600);

    const storageExpanded = await client.evaluate(`(() => {
      const sheet = document.getElementById('mobile-more-sheet');
      if (!sheet) return false;
      const btn = [...sheet.querySelectorAll('button')].find(
        (b) => b.getClientRects().length > 0 && /Storage & Privacy/i.test(b.textContent || ''),
      );
      if (!btn) return false;
      if (btn.getAttribute('aria-expanded') !== 'true') {
        btn.focus();
        btn.click();
      }
      return true;
    })()`);
    check('mobile More sheet: Storage & Privacy expands', Boolean(storageExpanded));
    await sleep(400);

    const mobileDiagnosticsEnabled = await client.evaluate(`(() => {
      const sheet = document.getElementById('mobile-more-sheet');
      if (!sheet) return false;
      const toggle = [...sheet.querySelectorAll('button[role="switch"]')].find(
        (b) => b.getClientRects().length > 0 && /Developer diagnostics/i.test(b.textContent || ''),
      );
      if (!toggle) return false;
      if (toggle.getAttribute('aria-checked') !== 'true') {
        toggle.focus();
        toggle.click();
      }
      return toggle.getAttribute('aria-checked') === 'true';
    })()`);
    await sleep(300);
    const mobileDiagnosticsChecked = await client.evaluate(`(() => {
      const sheet = document.getElementById('mobile-more-sheet');
      const toggle = sheet
        ? [...sheet.querySelectorAll('button[role="switch"]')].find(
            (b) => b.getClientRects().length > 0 && /Developer diagnostics/i.test(b.textContent || ''),
          )
        : null;
      return Boolean(toggle && toggle.getAttribute('aria-checked') === 'true');
    })()`);
    check(
      'mobile More sheet: Developer diagnostics switch toggles on',
      Boolean(mobileDiagnosticsEnabled || mobileDiagnosticsChecked),
    );

    await checkDialog(
      client,
      'calibration lab',
      `(() => {
        const sheet = document.getElementById('mobile-more-sheet') || document;
        const button = [...sheet.querySelectorAll('button')].find(
          (b) => b.getClientRects().length > 0 && /Binary Calibration Lab/i.test(b.textContent || ''),
        );
        if (!button) return false;
        button.scrollIntoView({ block: 'center' });
        button.focus();
        button.click();
        return true;
      })()`,
      check,
    );
  } else {
    // Desktop: open #desktop-privacy-popover, audit keyboard focus & Escape, then enable Developer diagnostics.
    const openPrivacy = `(() => {
      const btn = document.querySelector('button[aria-label="Privacy & usage signals"]');
      if (!btn || btn.getClientRects().length === 0) return false;
      btn.focus();
      btn.click();
      return true;
    })()`;
    await client.evaluate(openPrivacy);
    const popoverReady = await client
      .waitFor(
        `Boolean(document.querySelector('#desktop-privacy-popover[role="dialog"] button[role="switch"][aria-label="Developer diagnostics"]'))`,
        { timeout: 8000, interval: 150, label: 'desktop Privacy popover diagnostics switch' },
      )
      .catch(() => false);
    const popoverState = await client.evaluate(`(() => {
      const pop = document.getElementById('desktop-privacy-popover');
      if (!pop) return { open: false, name: '', focusInside: false };
      return {
        open: pop.getAttribute('role') === 'dialog' && pop.getClientRects().length > 0,
        name: (pop.getAttribute('aria-label') || '').trim(),
        focusInside: pop.contains(document.activeElement),
      };
    })()`);
    check(
      'desktop Privacy popover: opens and is a named dialog',
      Boolean(popoverReady && popoverState.open && popoverState.name.length > 0),
      popoverState.name || 'no #desktop-privacy-popover dialog',
    );
    check('desktop Privacy popover: focus moves inside', Boolean(popoverState.focusInside));

    if (popoverState.open) {
      let escaped = -1;
      for (let i = 0; i < 20; i += 1) {
        await client.pressTab();
        await sleep(25);
        const inside = await client.evaluate(`(() => {
          const pop = document.getElementById('desktop-privacy-popover');
          return Boolean(pop && pop.contains(document.activeElement));
        })()`);
        if (!inside) {
          escaped = i;
          break;
        }
      }
      check(
        'desktop Privacy popover: Tab stays inside',
        escaped === -1,
        escaped === -1 ? '20 presses' : `left at press ${escaped}`,
      );

      await client.pressEscape();
      await sleep(400);
      const afterPrivacyEsc = await client.evaluate(`(() => {
        const pop = document.getElementById('desktop-privacy-popover');
        const active = document.activeElement;
        return {
          closed: !pop,
          returnedToTrigger: active?.getAttribute?.('aria-label') === 'Privacy & usage signals',
          activeTag: active?.tagName || 'none',
          activeLabel: active?.getAttribute?.('aria-label') || active?.textContent?.trim()?.slice(0, 30) || '',
        };
      })()`);
      check('desktop Privacy popover: Escape closes it', afterPrivacyEsc.closed);
      check(
        'desktop Privacy popover: focus returns to the Privacy button',
        afterPrivacyEsc.returnedToTrigger,
        `${afterPrivacyEsc.activeTag} "${afterPrivacyEsc.activeLabel}"`,
      );
    }

    // Re-open #desktop-privacy-popover and enable Developer diagnostics switch.
    await client.evaluate(openPrivacy);
    await client
      .waitFor(
        `Boolean(document.querySelector('#desktop-privacy-popover button[role="switch"][aria-label="Developer diagnostics"]'))`,
        { timeout: 8000, interval: 150, label: 'Developer diagnostics switch' },
      )
      .catch(() => false);
    await client.evaluate(`(() => {
      const toggle = document.querySelector('#desktop-privacy-popover button[role="switch"][aria-label="Developer diagnostics"]');
      if (!toggle) return false;
      if (toggle.getAttribute('aria-checked') !== 'true') {
        toggle.focus();
        toggle.click();
      }
      return true;
    })()`);
    await sleep(300);
    const desktopDiagnosticsChecked = await client.evaluate(`(() => {
      const toggle = document.querySelector('#desktop-privacy-popover button[role="switch"][aria-label="Developer diagnostics"]');
      return Boolean(toggle && toggle.getAttribute('aria-checked') === 'true');
    })()`);
    check(
      'desktop Privacy popover: Developer diagnostics switch toggles on',
      desktopDiagnosticsChecked,
    );
    await client.pressEscape();
    await sleep(350);

    await client.evaluate(`(() => {
      const nav = document.querySelector('nav[aria-label="Primary sections"]');
      const button = nav ? [...nav.querySelectorAll('button')].find((b) => b.textContent.trim().startsWith('Hub')) : null;
      if (!button) return false;
      button.focus();
      button.click();
      return true;
    })()`);
    await sleep(800);
    await client.evaluate(`(() => {
      const dataBtn = [...document.querySelectorAll('main button')].find(
        (b) => b.getClientRects().length > 0 && /^(Data|Data & Save)$/i.test((b.textContent || '').trim()),
      );
      if (dataBtn) {
        dataBtn.focus();
        dataBtn.click();
        return true;
      }
      return false;
    })()`);
    await sleep(600);

    await checkDialog(
      client,
      'calibration lab',
      `(() => {
        const button = [...document.querySelectorAll('button')].find(
          (b) => b.getClientRects().length > 0 && /Open Binary Calibration Lab/i.test(b.textContent || ''),
        );
        if (!button) return false;
        button.scrollIntoView({ block: 'center' });
        button.focus();
        button.click();
        return true;
      })()`,
      check,
    );
  }

  // Sweep gated Hub Diagnostics (sync/quality) now that Developer diagnostics is enabled
  await client.navigate(new URL('?tab=sync&panel=quality', args.url).toString(), 1500);
  const qualityPointer = await client.evaluate(POINTER_ONLY_PROBE);
  check(
    'Hub Diagnostics (sync/quality): every pointer control is reachable by keyboard',
    qualityPointer.count === 0,
    qualityPointer.count
      ? `${qualityPointer.count} pointer-only, e.g. ${qualityPointer.sample[0]}`
      : '',
  );
  await checkVisibleTablists(client, 'Hub Diagnostics', check);

  // R776: Audit all 7 previously untested interactive overlays (5 modal dialogs + 2 inline disclosure drawers)
  // 1. SquadFilterDrawer (Squad tab)
  await clickTab(client.evaluate, sleep, 'Squad');
  await sleep(700);
  await checkDisclosureDrawer(
    client,
    'SquadFilterDrawer',
    `[...document.querySelectorAll('main button')].find((b) => b.getClientRects().length > 0 && /^Filters\\b/i.test((b.getAttribute('aria-label') || b.textContent || '').replace(/\\s+/g, ' ').trim()))`,
    '[role="group"][aria-label="Position group filter"]',
    check,
  );

  // 2. FormationFitRetrainingDrawer, 3. RoleWeightEditorDrawer, 4. PitchPositionCoverSheet, 5. QuickCompareSheet (Tactics tab)
  await clickTab(client.evaluate, sleep, 'Tactics');
  await sleep(900);
  await checkDisclosureDrawer(
    client,
    'FormationFitRetrainingDrawer',
    `[...document.querySelectorAll('main button')].find((b) => b.getClientRects().length > 0 && /Fit & Retraining/i.test(b.textContent || ''))`,
    'section[aria-label="Formation Fit and Retraining"]',
    check,
  );

  // Ensure mobile PitchInspectStrip is expanded so Role Weights & Cover triggers are visible on 390x844
  await client.evaluate(`(() => {
    const strip = document.querySelector('[data-testid="pitch-inspect-strip"]');
    const toggle = strip?.querySelector('button[aria-expanded="false"]');
    if (toggle && toggle.getClientRects().length > 0) toggle.click();
  })()`);
  await sleep(350);

  await checkDialog(
    client,
    'RoleWeightEditorDrawer',
    `(() => {
      const btn = [...document.querySelectorAll('main button')].find(
        (b) => b.getClientRects().length > 0 && /Role Weights|Weights \\(Custom\\)/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
      );
      if (!btn) return false;
      btn.scrollIntoView({ block: 'center' });
      btn.focus();
      btn.click();
      return true;
    })()`,
    check,
  );

  await checkDialog(
    client,
    'PitchPositionCoverSheet',
    `(() => {
      const btn = [...document.querySelectorAll('main button')].find(
        (b) => b.getClientRects().length > 0 && /Position Cover|Cover/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
      );
      if (!btn) return false;
      btn.scrollIntoView({ block: 'center' });
      btn.focus();
      btn.click();
      return true;
    })()`,
    check,
  );

  // Open PitchPositionCoverSheet again to audit nested QuickCompareSheet
  const coverReopened = await client.evaluate(`(() => {
    const btn = [...document.querySelectorAll('main button')].find(
      (b) => b.getClientRects().length > 0 && /Position Cover|Cover/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
    );
    if (!btn) return false;
    btn.click();
    return true;
  })()`);
  check(
    'PitchPositionCoverSheet reopens for QuickCompareSheet audit',
    Boolean(coverReopened),
    coverReopened ? '' : 'Position Cover trigger not found',
  );
  if (coverReopened) {
    await sleep(900);
    await checkDialog(
      client,
      'QuickCompareSheet',
      `(() => {
        const dialog = document.querySelector('[role="dialog"][aria-modal="true"]');
        if (!dialog) return false;
        const btn = [...dialog.querySelectorAll('button')].find(
          (b) =>
            b.getClientRects().length > 0 &&
            (/^VS Starter\\b|^VS$/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim()) ||
              /compare/i.test(b.getAttribute('aria-label') || '')),
        );
        if (!btn) return false;
        btn.scrollIntoView({ block: 'center' });
        btn.focus();
        btn.click();
        return true;
      })()`,
      check,
      { expectedBaseDialogs: 1 },
    );
    await client.pressEscape();
    await sleep(400);
  }

  // 6. StaffDetailModal (Staff tab)
  await clickTab(client.evaluate, sleep, 'Staff');
  await sleep(900);
  await checkDialog(
    client,
    'StaffDetailModal',
    `(() => {
      const row = [...document.querySelectorAll('main tbody tr[tabindex="0"]')].find(
        (r) => r.getClientRects().length > 0,
      );
      if (row) {
        row.scrollIntoView({ block: 'center' });
        row.focus();
        row.click();
        return true;
      }
      const btn = [...document.querySelectorAll('main button')].find(
        (b) => b.getClientRects().length > 0 && /Albert Stuivenberg|Nicolas Jover|Inaki Cana|Carlos Cuesta/i.test(b.textContent || ''),
      );
      if (!btn) return false;
      btn.scrollIntoView({ block: 'center' });
      btn.focus();
      btn.click();
      return true;
    })()`,
    check,
  );

  // 7. AgentQuoteEditorModal (Transfers -> Shortlist)
  await clickTab(client.evaluate, sleep, 'Transfers');
  await sleep(800);
  await client.evaluate(`(() => {
    const btn = [...document.querySelectorAll('main button, main [role="tab"]')].find(
      (b) => b.getClientRects().length > 0 && /Shortlist/i.test((b.textContent || '').trim()),
    );
    if (btn) btn.click();
  })()`);
  await sleep(700);
  await checkDialog(
    client,
    'AgentQuoteEditorModal',
    `(() => {
      const btn = [...document.querySelectorAll('main button')].find(
        (b) =>
          b.getClientRects().length > 0 &&
          (/Log agent quote for|Edit Quote for/i.test(b.getAttribute('aria-label') || '') ||
            /^(Quote|Edit Quote)$/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim())),
      );
      if (!btn) return false;
      btn.scrollIntoView({ block: 'center' });
      btn.focus();
      btn.click();
      return true;
    })()`,
    check,
  );

  // 8. ScoutTargetDetailModal (Transfers -> Shortlist -> first target dossier) + roving tablist
  const openScoutDossierScript = `(() => {
    const btn = [...document.querySelectorAll('main h3 button')].find(
      (b) => b.getClientRects().length > 0 && (b.textContent || '').trim().length > 0,
    );
    if (!btn) return false;
    btn.scrollIntoView({ block: 'center' });
    btn.focus();
    btn.click();
    return true;
  })()`;
  await checkDialog(client, 'ScoutTargetDetailModal', openScoutDossierScript, check);
  const reopenedDossier = await client.evaluate(openScoutDossierScript);
  await sleep(900);
  const dossierOpenForTabs = reopenedDossier
    ? await client.evaluate(
        `Boolean(document.querySelector('[role="dialog"][aria-modal="true"][aria-label*="Shortlist player profile" i]'))`,
      )
    : false;
  check('ScoutTargetDetailModal: reopens for roving tablist check', Boolean(dossierOpenForTabs));
  if (dossierOpenForTabs) {
    await checkVisibleTablists(client, 'ScoutTargetDetailModal', check);
    await client.pressEscape();
    await sleep(400);
  }

  // 9. OpponentConquestDexPanel disclosure drawer on Matches
  await clickTab(client.evaluate, sleep, 'Matches');
  await sleep(800);
  const hasDesktopConquestToggle = await client.evaluate(
    `(() => { const b = document.querySelector('main [data-purpose="desktop-drawer-toggle-conquest-dex"]'); return Boolean(b && b.getClientRects().length > 0); })()`,
  );
  await checkDisclosureDrawer(
    client,
    'OpponentConquestDexPanel',
    hasDesktopConquestToggle
      ? `document.querySelector('main [data-purpose="desktop-drawer-toggle-conquest-dex"]')`
      : `[...document.querySelectorAll('main section[data-purpose="opponent-conquest-dex"] button[aria-expanded]')].find((b) => b.getClientRects().length > 0 && /Conquest Dex/i.test(b.textContent || ''))`,
    hasDesktopConquestToggle
      ? '#match-conquest-dex-desktop-panel'
      : 'section[data-purpose="opponent-conquest-dex"] > div[id]',
    check,
  );

  // 10. Finances cashflow ledger disclosure on Hub Finances
  await client.navigate(new URL('?tab=sync&panel=finances', args.url).toString(), 1500);
  const financesLedgerExpanded = await client.evaluate(`(() => {
    const scope = document.querySelector('main') || document;
    const toggle = [...scope.querySelectorAll('button[aria-expanded="false"]')].find((b) =>
      b.getClientRects().length > 0 && /Show\\s+\\d+-month ledger/i.test((b.textContent || '').trim()),
    );
    if (!toggle) return false;
    toggle.scrollIntoView({ block: 'center' });
    toggle.focus();
    toggle.click();
    return true;
  })()`);
  check('Finances cashflow ledger expands via keyboard/click', Boolean(financesLedgerExpanded));

  // 11. SeasonRecapAwardsCard roving tablist and non-default tabs (including Turning Points) on Hub Journey
  await client.navigate(new URL('?tab=sync&panel=journey', args.url).toString(), 1500);
  await checkVisibleTablists(client, 'Hub Journey', check);
  for (const recapTab of AUDIT_NESTED_TABLISTS.seasonRecapTabs.filter((t) => t.id !== 'overview')) {
    const switched = await client.evaluate(`(() => {
      const byId = document.getElementById(${JSON.stringify(`season-recap-tab-${recapTab.id}`)});
      const btn =
        (byId && byId.getClientRects().length > 0 ? byId : null) ||
        [...document.querySelectorAll('main [role="tablist"][aria-label="Season recap sections"] [role="tab"]')].find(
          (el) =>
            el.getClientRects().length > 0 &&
            (el.textContent || '').trim().toLowerCase().startsWith(${JSON.stringify(recapTab.label.toLowerCase())}),
        );
      if (!btn) return false;
      btn.scrollIntoView({ block: 'center' });
      btn.click();
      return true;
    })()`);
    check(`SeasonRecapAwardsCard → ${recapTab.label}: tab opens`, Boolean(switched));
    if (switched) {
      await sleep(400);
      const recapPointer = await client.evaluate(POINTER_ONLY_PROBE);
      check(
        `SeasonRecapAwardsCard → ${recapTab.label}: every pointer control is reachable by keyboard`,
        recapPointer.count === 0,
        recapPointer.count
          ? `${recapPointer.count} pointer-only, e.g. ${recapPointer.sample[0]}`
          : '',
      );
    }
  }

  // 12. Nested sync/league views (Player Leaders & Bargain Markets), RivalSquadDrawer, and LeagueReportPanel inline focus handoff
  await client.navigate(new URL('?tab=sync&panel=league', args.url).toString(), 1500);
  for (const mode of AUDIT_NESTED_TABLISTS.leagueViewModes.filter(
    (m) => m.id === 'player_leaders' || m.id === 'bargain_markets',
  )) {
    const modeClicked = await client.evaluate(`(() => {
      const btn = [...document.querySelectorAll('main button')].find(
        (b) =>
          b.getClientRects().length > 0 &&
          (b.textContent || '').replace(/\\s+/g, ' ').trim().toLowerCase() === ${JSON.stringify(mode.label.toLowerCase())},
      );
      if (!btn) return false;
      btn.scrollIntoView({ block: 'center' });
      btn.focus();
      btn.click();
      return true;
    })()`);
    check(`sync/league → ${mode.label}: view mode opens`, Boolean(modeClicked));
    if (modeClicked) {
      await sleep(450);
      const modePointer = await client.evaluate(POINTER_ONLY_PROBE);
      check(
        `sync/league → ${mode.label}: every pointer control is reachable by keyboard`,
        modePointer.count === 0,
        modePointer.count ? `${modePointer.count} pointer-only, e.g. ${modePointer.sample[0]}` : '',
      );
      await checkVisibleTablists(client, `sync/league (${mode.label})`, check);
    }
  }
  // Return to Standings for RivalSquadDrawer and LeagueReportPanel match-evidence inline focus handoff
  await client.evaluate(`(() => {
    const btn = [...document.querySelectorAll('main button')].find(
      (b) => b.getClientRects().length > 0 && /^Standings$/i.test((b.textContent || '').trim()),
    );
    if (btn) btn.click();
  })()`);
  await sleep(450);
  await checkDialog(
    client,
    'RivalSquadDrawer',
    `(() => {
      const btn = [...document.querySelectorAll('main table tbody button, main button')].find(
        (b) =>
          b.getClientRects().length > 0 &&
          /Manchester City|Liverpool|Chelsea|Tottenham|Newcastle/i.test((b.textContent || '').trim()),
      );
      if (!btn) return false;
      btn.scrollIntoView({ block: 'center' });
      btn.focus();
      btn.click();
      return true;
    })()`,
    check,
  );
  const leagueEvidenceOpened = await client.evaluate(`(() => {
    const btn = [...document.querySelectorAll('main table tbody button')].find(
      (b) => b.getClientRects().length > 0 && /Inspect .* matches|Show .* matches|played|won|drawn|lost/i.test(b.getAttribute('aria-label') || ''),
    );
    if (!btn) return false;
    btn.scrollIntoView({ block: 'center' });
    btn.focus();
    btn.click();
    return true;
  })()`);
  if (leagueEvidenceOpened) {
    await sleep(350);
    await client.pressEscape();
    await sleep(250);
    const leagueHandoff = await client.evaluate(
      `(() => ({ onBody: !document.activeElement || document.activeElement === document.body, tag: document.activeElement?.tagName || 'none' }))()`,
    );
    check(
      'useInlineFocusHandoff (LeagueReportPanel): closing match evidence keeps focus off <body>',
      !leagueHandoff.onBody,
      leagueHandoff.tag,
    );
  }

  // 13. SaveLibraryDrawer
  await checkDialog(
    client,
    'SaveLibraryDrawer',
    profile.mobile
      ? openFromMore(
          `/Save Library/i.test((b.textContent || '') + (b.getAttribute('aria-label') || ''))`,
        )
      : `(() => {
          const btn = [...document.querySelectorAll('header button')].find(
            (b) => b.getClientRects().length > 0 && /Save Library/i.test(b.getAttribute('aria-label') || b.textContent || ''),
          );
          if (!btn) return false;
          btn.focus();
          btn.click();
          return true;
        })()`,
    check,
  );

  // 14. ShortlistFilterDrawer + ShortlistSwitcherStrip inline focus handoff (Transfers -> Shortlist)
  await client.navigate(new URL('?tab=recruitment&panel=shortlist', args.url).toString(), 1500);
  if (!profile.mobile) {
    await checkDialog(
      client,
      'ShortlistFilterDrawer',
      `(() => {
        const btn = [...document.querySelectorAll('main button')].find(
          (b) => b.getClientRects().length > 0 && /^Filters\\b/i.test((b.getAttribute('aria-label') || b.textContent || '').replace(/\\s+/g, ' ').trim()),
        );
        if (!btn) return false;
        btn.scrollIntoView({ block: 'center' });
        btn.focus();
        btn.click();
        return true;
      })()`,
      check,
    );
  } else {
    await checkDisclosureDrawer(
      client,
      'ShortlistFilterDrawer',
      `[...document.querySelectorAll('main button')].find((b) => b.getClientRects().length > 0 && /^Filters\\b/i.test((b.getAttribute('aria-label') || b.textContent || '').replace(/\\s+/g, ' ').trim()))`,
      '#shortlist-filter-drawer',
      check,
    );
  }
  const shortlistNewOpened = await client.evaluate(`(() => {
    const btn = [...document.querySelectorAll('main [aria-label="Shortlist switcher"] button, main button')].find(
      (b) => b.getClientRects().length > 0 && /New List/i.test((b.textContent || '').trim()),
    );
    if (!btn) return false;
    btn.scrollIntoView({ block: 'center' });
    btn.focus();
    btn.click();
    return true;
  })()`);
  check(
    'useInlineFocusHandoff (ShortlistSwitcherStrip): New List form opens',
    Boolean(shortlistNewOpened),
  );
  if (shortlistNewOpened) {
    await sleep(250);
    await client.evaluate(`(() => {
      const cancel = [...document.querySelectorAll('main form button[type="button"]')].find(
        (b) => b.getClientRects().length > 0 && /^Cancel$/i.test((b.textContent || '').trim()),
      );
      if (cancel) cancel.click();
    })()`);
    await sleep(250);
    const shortlistHandoff = await client.evaluate(
      `(() => ({ onBody: !document.activeElement || document.activeElement === document.body, tag: document.activeElement?.tagName || 'none' }))()`,
    );
    check(
      'useInlineFocusHandoff (ShortlistSwitcherStrip): cancelling New List keeps focus off <body>',
      !shortlistHandoff.onBody,
      shortlistHandoff.tag,
    );
  }

  // 15. SavedMatchTablesBar keyboard + inline focus handoff (Matches)
  await client.navigate(new URL('?tab=matches&panel=matches', args.url).toString(), 1500);
  const savedTablesOpened = await client.evaluate(`(async () => {
    const desktopToggle = document.querySelector('main [data-purpose="desktop-drawer-toggle-saved-tables"]');
    if (desktopToggle && desktopToggle.getClientRects().length > 0 && desktopToggle.getAttribute('aria-expanded') !== 'true') {
      desktopToggle.scrollIntoView({ block: 'center' });
      desktopToggle.click();
      await new Promise((r) => setTimeout(r, 250));
    }
    const bar = document.querySelector('main [data-purpose="saved-record-tables-bar"]');
    if (!bar) return false;
    const btn = [...bar.querySelectorAll('button')].find(
      (b) => b.getClientRects().length > 0 && /Save Current View/i.test(b.textContent || ''),
    );
    if (!btn) return false;
    btn.scrollIntoView({ block: 'center' });
    btn.focus();
    btn.click();
    return true;
  })()`);
  check(
    'useInlineFocusHandoff (SavedMatchTablesBar): Save Current View form opens',
    Boolean(savedTablesOpened),
  );
  if (savedTablesOpened) {
    await sleep(250);
    await client.evaluate(`(() => {
      const bar = document.querySelector('main [data-purpose="saved-record-tables-bar"]');
      const cancel = bar
        ? [...bar.querySelectorAll('form button[type="button"]')].find(
            (b) => b.getClientRects().length > 0 && /^Cancel$/i.test((b.textContent || '').trim()),
          )
        : null;
      if (cancel) cancel.click();
    })()`);
    await sleep(250);
    const savedTablesHandoff = await client.evaluate(
      `(() => ({ onBody: !document.activeElement || document.activeElement === document.body, tag: document.activeElement?.tagName || 'none' }))()`,
    );
    check(
      'useInlineFocusHandoff (SavedMatchTablesBar): cancelling create keeps focus off <body>',
      !savedTablesHandoff.onBody,
      savedTablesHandoff.tag,
    );
  }

  // 16. MentoringOptimizerCard inline focus handoff (Squad -> Training)
  await client.navigate(new URL('?tab=squad&panel=training', args.url).toString(), 1500);
  const mentoringEditOpened = await client.evaluate(`(() => {
    const btn = [...document.querySelectorAll('main button')].find(
      (b) => b.getClientRects().length > 0 && /Edit Groups|Edit Mentoring/i.test((b.textContent || '').trim()),
    );
    if (!btn) return false;
    btn.scrollIntoView({ block: 'center' });
    btn.focus();
    btn.click();
    return true;
  })()`);
  check(
    'useInlineFocusHandoff (MentoringOptimizerCard): Edit Groups opens',
    Boolean(mentoringEditOpened),
  );
  if (mentoringEditOpened) {
    await sleep(300);
    await client.evaluate(`(() => {
      const doneBtn = [...document.querySelectorAll('main button')].find(
        (b) => b.getClientRects().length > 0 && /^(Done Editing|Cancel|Close Editor)$/i.test((b.textContent || '').trim()),
      );
      if (doneBtn) doneBtn.click();
    })()`);
    await sleep(250);
    const mentoringHandoff = await client.evaluate(
      `(() => ({ onBody: !document.activeElement || document.activeElement === document.body, tag: document.activeElement?.tagName || 'none' }))()`,
    );
    check(
      'useInlineFocusHandoff (MentoringOptimizerCard): exiting edit mode keeps focus off <body>',
      !mentoringHandoff.onBody,
      mentoringHandoff.tag,
    );
  }

  // 17. HireTargetsPanel inline focus handoff (Staff -> Hire Targets)
  await client.navigate(new URL('?tab=staff&panel=targets', args.url).toString(), 1500);
  const hireFilterReset = await client.evaluate(`(async () => {
    const search = document.querySelector('main input[type="search"], main input[placeholder*="Search" i]');
    if (!search || search.getClientRects().length === 0) return { ran: false, onBody: true, tag: 'none' };
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
    search.focus();
    setter?.call(search, 'zzznomatch');
    search.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 300));
    const clearBtn = [...document.querySelectorAll('main button')].find(
      (b) => b.getClientRects().length > 0 && /Reset|Clear/i.test((b.textContent || '').trim()),
    );
    if (!clearBtn) return { ran: false, onBody: true, tag: 'no-clear-btn' };
    clearBtn.focus();
    clearBtn.click();
    await new Promise((r) => setTimeout(r, 250));
    const active = document.activeElement;
    return { ran: true, onBody: !active || active === document.body, tag: active?.tagName || 'none' };
  })()`);
  check(
    'useInlineFocusHandoff (HireTargetsPanel): resetting filters keeps focus off <body>',
    hireFilterReset.ran && !hireFilterReset.onBody,
    hireFilterReset.tag,
  );

  // 18. SelectionCompareDock (Transfers -> Shortlist -> add 2 targets to Compare Tray -> Compare)
  await client.navigate(new URL('?tab=recruitment&panel=shortlist', args.url).toString(), 1500);
  await checkDialog(
    client,
    'SelectionCompareDock',
    `(async () => {
      const trayButtons = [...document.querySelectorAll('main button')].filter(
        (b) => b.getClientRects().length > 0 && /\\+\\s*Tray|^Tray$/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
      );
      if (trayButtons.length < 2) return false;
      trayButtons[0].click();
      await new Promise((r) => setTimeout(r, 200));
      trayButtons[1].click();
      await new Promise((r) => setTimeout(r, 450));
      const openBtn = [...document.querySelectorAll('button')].find(
        (b) => b.getClientRects().length > 0 && /^Compare\\s*\\(\\d+\\)/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
      );
      if (!openBtn) return false;
      openBtn.focus();
      openBtn.click();
      return true;
    })()`,
    check,
  );
  await client.evaluate(`(() => {
    const clearBtn = [...document.querySelectorAll('button')].find(
      (b) => b.getClientRects().length > 0 && /^Clear\\b/i.test((b.textContent || '').trim()),
    );
    if (clearBtn) clearBtn.click();
  })()`);
  await sleep(200);

  // 19. SetPieceImportAuditDrawer (Tactics -> Set Pieces -> attach .fmf file)
  await client.navigate(new URL('?tab=tactics&panel=setpieces', args.url).toString(), 1500);
  const tmpFmfDir = mkdtempSync(join(tmpdir(), 'fm27-kb-fmf-'));
  try {
    const sampleFmfPath = join(tmpFmfDir, 'audit-sample.fmf');
    writeFileSync(sampleFmfPath, 'invalid-fmf-sample-for-keyboard-audit');
    const hasFmfInput = await client.evaluate(
      `Boolean(document.querySelector('main input[type="file"][accept*=".fmf" i]'))`,
    );
    if (hasFmfInput) {
      await client.setFileInput('main input[type="file"][accept*=".fmf" i]', sampleFmfPath);
      await sleep(700);
      const spDialog = await client.evaluate(DIALOG_PROBE);
      check(
        'SetPieceImportAuditDrawer: opens as a named dialog with focus inside',
        spDialog.open && spDialog.focusInside,
        spDialog.name || 'no dialog',
      );
      await client.pressEscape();
      await sleep(350);
      const spClosed = await client.evaluate(
        `!document.querySelector('[role="dialog"][aria-modal="true"]')`,
      );
      check('SetPieceImportAuditDrawer: Escape closes it', Boolean(spClosed));
    } else {
      check('SetPieceImportAuditDrawer: file input exists', false, 'no .fmf input found');
    }
  } finally {
    rmSync(tmpFmfDir, { recursive: true, force: true });
  }

  console.log(`  ${profile.name} finished in ${Math.round((Date.now() - started) / 1000)}s`);
}

async function main() {
  const args = parseArgs(process.argv);
  if (args.help) {
    console.log(
      'Usage: npm run keyboard:audit -- [--save=path] [--seed=builtin|path] [--profile=desktop|mobile|both] [--max-stops=80] [--views=6] [--json]',
    );
    console.log(
      'Start the production build on the target port first: NODE_ENV=production PORT=12000 npm start',
    );
    return;
  }

  const results = [];
  const browser = await startBrowser(args.cdp);
  const client = await connect(args.cdp);
  try {
    for (const name of args.profiles) {
      const profile = VIEWPORTS[name];
      if (!profile) throw new Error(`Unknown profile ${name}`);
      console.log(`\n${name} (${profile.viewport.width}x${profile.viewport.height})`);
      await runProfile(client, client.send, profile, args, args.save, results);
    }
  } finally {
    client.close();
    browser();
  }

  const failed = results.filter((result) => !result.ok);
  const passed = results.length - failed.length;
  console.log(`\n${passed}/${results.length} checks passed`);

  if (args.json) {
    console.log(JSON.stringify({ passed, failed: failed.length, results }, null, 2));
  }
  if (failed.length > 0) {
    console.log('\nFailures:');
    for (const failure of failed) {
      console.log(
        `  [${failure.profile}] ${failure.check}${failure.detail ? ` — ${failure.detail}` : ''}`,
      );
    }
    process.exitCode = 1;
  }
}

await main();
